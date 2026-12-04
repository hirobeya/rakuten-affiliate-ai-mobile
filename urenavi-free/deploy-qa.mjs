import { createHmac, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const env = process.env;
const origin = 'https://verify-urenavi-free-qa-191.hirobeya.workers.dev';
const redis = 'https://chief-panda-222800.upstash.io';
const password = env.URENAVI_FREE_PREVIEW_PASSWORD;
const token = env.URENAVI_FREE_REDIS_TOKEN;
const yahooPending = 'urenavi:free:yahoo:v1:pending';
const yahooArchive = 'urenavi:qa:191:yahoo:unresolved:37516086';
function requireCondition(ok, label) { if (!ok) throw new Error(label); }
async function main() {
  requireCondition(typeof password === 'string' && password.length >= 32, 'QA_PASSWORD_MISSING');
  requireCondition(typeof token === 'string' && token.length > 0, 'REDIS_TOKEN_MISSING');
  let endpoint;
  try { endpoint = new URL(env.URENAVI_FREE_REDIS_URL); } catch { throw new Error('REDIS_ENDPOINT_INVALID'); }
  requireCondition(endpoint.href === redis + '/', 'REDIS_ENDPOINT_MISMATCH');
  console.log('QA_CONFIG_OK');
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  const sha = git.stdout?.trim();
  requireCondition(git.status === 0 && /^[a-f0-9]{40}$/.test(sha), 'GIT_SHA_INVALID');
  const authorization = 'Basic ' + Buffer.from('urenavi:' + password).toString('base64');
  const yahooEnabled = env.URENAVI_FREE_YAHOO_TERMS_CONFIRMED === 'true' &&
    env.URENAVI_FREE_YAHOO_ENABLED === 'true' && Boolean(env.URENAVI_FREE_YAHOO_APP_ID);
  let uploadedVersionId;
  const dir = mkdtempSync(join(tmpdir(), 'urenavi-qa-'));
  try {
    const file = join(dir, 'secrets.json');
    const secrets = {
      URENAVI_FREE_PREVIEW_PASSWORD: password,
      URENAVI_FREE_REDIS_TOKEN: token,
      URENAVI_FREE_EVENT_SECRET: env.URENAVI_FREE_EVENT_SECRET ||
        createHmac('sha256', password).update('urenavi-free-qa-191:events').digest('hex')
    };
    const rakutenKeys = ['URENAVI_FREE_RAKUTEN_APP_ID', 'URENAVI_FREE_RAKUTEN_ACCESS_KEY',
      'URENAVI_FREE_RAKUTEN_AFFILIATE_ID', 'URENAVI_FREE_APPROVED_AFFILIATE_HASH'];
    const missing = rakutenKeys.filter(key => !env[key]);
    const rakutenEnabled = env.URENAVI_FREE_RAKUTEN_ENABLED === 'true';
    const affiliateMatches = !missing.length &&
      createHash('sha256').update(env.URENAVI_FREE_RAKUTEN_AFFILIATE_ID).digest('hex') === env.URENAVI_FREE_APPROVED_AFFILIATE_HASH;
    const rakutenReady = rakutenEnabled && affiliateMatches;
    if (rakutenReady) {
      for (const key of rakutenKeys) secrets[key] = env[key];
      console.log('QA_RAKUTEN_CONFIG_READY');
    } else {
      const identity = missing.length ? 'unchecked' : affiliateMatches ? 'matched' : 'hash_mismatch';
      console.log('QA_RAKUTEN_CONFIG_BLOCKED flag=' + (rakutenEnabled ? 'enabled' : 'disabled') +
        ' missing=' + (missing.join(',') || 'none') + ' identity=' + identity);
    }
    const flags = [];
    if (rakutenReady) {
      flags.push('--var', 'URENAVI_FREE_RAKUTEN_ENABLED:true');
      if (env.URENAVI_FREE_CACHE_APPROVED === 'true') flags.push('--var', 'URENAVI_FREE_CACHE_APPROVED:true');
      if (env.URENAVI_FREE_RANK_HISTORY_APPROVED === 'true') flags.push('--var', 'URENAVI_FREE_RANK_HISTORY_APPROVED:true');
    }
    for (const key of ['URENAVI_FREE_DAILY_LIMIT', 'URENAVI_FREE_SEARCHES_PER_IP_MINUTE']) {
      if (env[key]) {
        requireCondition(/^\d+$/.test(env[key]), 'QA_CAPACITY_CONFIG_INVALID');
        flags.push('--var', key + ':' + env[key]);
      }
    }
    if (env.URENAVI_FREE_YAHOO_APP_ID) {
      secrets.URENAVI_FREE_YAHOO_APP_ID = env.URENAVI_FREE_YAHOO_APP_ID;
      console.log('QA_YAHOO_ID_CONFIGURED');
    }
    writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
    const result = spawnSync('npx', ['--yes', 'wrangler@4.168.0', 'versions', 'upload',
      '--preview-alias', 'verify', '--tag', 'feature/urenavi-free-20261127:' + sha,
      '--var', 'URENAVI_FREE_RAKUTEN_ORIGIN:' + origin,
      '--var', 'URENAVI_FREE_REDIS_URL:' + redis,
      '--var', 'URENAVI_FREE_BUILD_REF:feature/urenavi-free-20261127:' + sha,
      ...(yahooEnabled ? ['--var','URENAVI_FREE_YAHOO_TERMS_CONFIRMED:true','--var','URENAVI_FREE_YAHOO_ENABLED:true'] : []),
      ...flags, '--secrets-file', file], { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] });
    requireCondition(result.status === 0, 'QA_UPLOAD_FAILED');
    const ids = [...(result.stdout || '').matchAll(/Worker Version ID:\s*([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/ig)];
    requireCondition(ids.length === 1, 'QA_UPLOAD_VERSION_ID_MISSING');
    uploadedVersionId = ids[0][1].toLowerCase();
    console.log('QA_UPLOADED_VERSION_ID ' + uploadedVersionId);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  console.log('QA_UPLOAD_OK ' + sha);
  // Alias propagation is asynchronous. Poll authenticated metadata only; never retry a Redis or provider operation.
  const deadline = Date.now() + 120000;
  let ready = false;
  for (let attempt = 0; attempt < 24 && Date.now() < deadline; attempt++) {
    try {
      const status = await fetch(origin + '/api/qa-version', {
        headers: { Authorization: authorization, 'Cache-Control': 'no-cache' },
        redirect: 'error', signal: AbortSignal.timeout(4000)
      });
      if (status.ok) {
        const info = await status.json();
        if (info.ready === true && info.sha === sha && info.versionId === uploadedVersionId && info.yahooConfigured === Boolean(env.URENAVI_FREE_YAHOO_APP_ID)) { ready = true; break; }
      } else if (![404, 502, 503, 504].includes(status.status)) { throw new Error('QA_ALIAS_AUTH_OR_HTTP_FAILURE'); }
    } catch (error) {
      if (error?.message === 'QA_ALIAS_AUTH_OR_HTTP_FAILURE') throw error;
    }
    if (Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5000));
  }
  requireCondition(ready, 'QA_ALIAS_PROPAGATION_TIMEOUT');
  console.log('QA_ALIAS_VERSION_OK ' + uploadedVersionId);
  if (yahooEnabled) {
    const delay = await verifyYahoo('detail', { code: 'hmv_17094110' }, authorization, uploadedVersionId);
    if (delay !== null) {
      await new Promise(resolve => setTimeout(resolve, delay ?? 2500));
      await verifyYahoo('trend', {}, authorization, uploadedVersionId);
    }
  }
}

async function yahooRedisCommand(command) {
  const response = await fetch(redis, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    redirect: 'error', signal: AbortSignal.timeout(2500)
  });
  if (!response.ok) throw new Error('REDIS_HTTP_' + response.status);
  const body = await response.json();
  if (body.error || !Object.hasOwn(body, 'result')) throw new Error('REDIS_RESULT_INVALID');
  return body.result;
}

// Only these two isolated QA probes use these markers. The Worker owns the
// provider reservation, spacing, use accounting and settlement.
async function verifyYahoo(mode, params, authorization, versionId) {
  const day = Math.floor(Date.now() / 86400000);
  const usageKey = 'urenavi:free:v1:used:' + day;
  const probeKey = 'urenavi:qa:191:yahoo:20261204:' + mode;
  const prefix = 'QA_LIVE ';
  try {
    const preflight = await yahooRedisCommand(['EVAL', `
local ttl = redis.call('TTL', KEYS[1])
local usage = redis.call('GET', KEYS[2]) or 'missing'
local history = redis.call('EXISTS', KEYS[3], KEYS[4])
if ttl ~= -2 or history ~= 2 then return {'blocked', ttl, usage, history} end
local claimed = redis.call('SET', KEYS[5], 'started', 'NX')
return {claimed and 'ready' or 'already_attempted', ttl, usage, history}
`, 5, yahooPending, usageKey, yahooArchive, 'urenavi:qa:191:yahoo:unresolved:6ede9dec', probeKey]);
    const [action, ttl, usage, archives] = preflight;
    const validUsage = value => value === 'missing' || /^\d{1,3}$/.test(String(value));
    requireCondition(['ready', 'blocked', 'already_attempted'].includes(action) &&
      Number.isInteger(ttl) && validUsage(usage) && [0, 1, 2].includes(archives), 'QA_LIVE_PREFLIGHT_INVALID');
    console.log(prefix + mode + ' preflight=' + action + ' pending_ttl=' + ttl +
      ' shared_daily_reserved=' + usage + ' historical_archives=' + archives);
    if (action !== 'ready') return;
    const query = new URLSearchParams({ mode, ...params });
    const response = await fetch(origin + '/api/yahoo?' + query, {
      headers: { Authorization: authorization, 'X-QA-Expected-Version': versionId },
      redirect: 'error', signal: AbortSignal.timeout(12000)
    });
    const status = response.headers.get('X-QA-Upstream-Status') || 'unknown';
    const type = response.headers.get('X-QA-Upstream-Type') || 'unknown';
    const stage = response.headers.get('X-QA-Live-Stage') || 'none';
    const data = await response.json();
    const products = Array.isArray(data.products) ? data.products : [];
    const valid = response.ok && data.source === 'yahoo' && Number.isFinite(Date.parse(data.fetchedAt)) &&
      (mode === 'detail' ? products.some(product => product.sourceCode === params.code) :
        products.length > 0 && products.every(product => Number.isInteger(product.rank)));
    console.log(prefix + mode + ' result=' + (valid ? 'ok' : 'failed') + ' qa_http=' + response.status +
      ' upstream_http=' + (/^[1-5][0-9]{2}$/.test(status) ? status : 'unknown') +
      ' upstream_type=' + (/^[a-z0-9.+-]{1,32}\/[a-z0-9.+-]{1,64}$/.test(type) ? type : 'unknown') +
      ' stage=' + (/^[A-Z0-9_]{1,40}$/.test(stage) ? stage : 'unknown') +
      ' products=' + products.length + ' purchase_links=' + products.filter(product => product.productUrl).length);
    const [afterTtl, afterUsage] = await yahooRedisCommand(['EVAL_RO', `
return {redis.call('TTL', KEYS[1]), redis.call('GET', KEYS[2]) or 'missing'}
`, 2, yahooPending, usageKey]);
    if (Number.isInteger(afterTtl) && validUsage(afterUsage)) {
      console.log(prefix + mode + ' pending_ttl_after=' + afterTtl + ' shared_daily_reserved_after=' + afterUsage);
      if (status !== '429' && response.status !== 429 && afterTtl > 0 && afterTtl <= 60) {
        return (afterTtl + 2) * 1000;
      }
      if (afterTtl === -2 && response.status !== 429) return undefined;
    }
    return null;
  } catch {
    console.log(prefix + mode + ' stopped result=unconfirmed');
    return null;
  }
}

main().catch(error => {
  const code = error instanceof Error ? error.message : '';
  const allowed = /^(QA_CAPACITY_CONFIG_INVALID|QA_PASSWORD_MISSING|REDIS_TOKEN_MISSING|REDIS_ENDPOINT_INVALID|REDIS_ENDPOINT_MISMATCH|GIT_SHA_INVALID|REDIS_NETWORK_FAILED|REDIS_HTTP_[1-5][0-9]{2}|REDIS_RESPONSE_INVALID|REDIS_PING_FAILED|QA_UPLOAD_FAILED|QA_UPLOAD_VERSION_ID_MISSING|QA_ALIAS_PROPAGATION_TIMEOUT|QA_ALIAS_AUTH_OR_HTTP_FAILURE|QA_RUNTIME_NETWORK_FAILED|QA_RUNTIME_HTTP_[1-5][0-9]{2}|QA_RUNTIME_RESPONSE_INVALID|QA_RUNTIME_PROOF_MISMATCH)$/;
  console.error('QA_DEPLOY_STOPPED: ' + (allowed.test(code) ? code : 'UNEXPECTED_FAILURE'));
  process.exitCode = 1;
});
