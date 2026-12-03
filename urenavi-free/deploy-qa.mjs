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
const detailArchive = 'urenavi:qa:191:yahoo:unresolved:6ede9dec';
const diagnosticVersion = 'ba6c30eb-6c8f-4d65-9eef-70daeebc2530';
const detailCode = 'hmv_17213717';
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
  const reservation = await inspectYahooReservation();
  const previous = reservation && yahooEnabled ? await fetch(origin + '/api/qa-version', {
    headers: { Authorization: authorization }, redirect: 'error', signal: AbortSignal.timeout(4000)
  }).then(response => response.ok ? response.json() : null).catch(() => null) : null;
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
  if (previous?.ready !== true || previous.versionId !== diagnosticVersion || !reservation) {
    console.log('QA_LIVE_DEFERRED yahoo_detail_precondition');
    return;
  }
  await verifyNewYahooDetail(reservation, authorization);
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

async function inspectYahooReservation() {
  try {
    const day = Math.floor(Date.now() / 86400000);
    const incidentDay = Math.floor(Date.parse('2026-12-01T11:26:55Z') / 86400000);
    const result = await yahooRedisCommand(['EVAL_RO', `
local reservation = redis.call('GET', KEYS[1])
return {redis.call('TTL', KEYS[1]), redis.call('EXISTS', KEYS[2]),
  redis.call('GET', KEYS[3]) or 'missing', redis.call('GET', KEYS[4]) or 'missing',
  reservation and redis.sha1hex(reservation) or ''}
`, 4, yahooPending, yahooArchive, 'urenavi:free:v1:used:' + day, 'urenavi:free:v1:used:' + incidentDay]);
    const validCount = value => value === 'missing' || /^\d{1,3}$/.test(String(value));
    if (!Array.isArray(result) || result.length !== 5 || !Number.isSafeInteger(result[0]) ||
        ![0, 1].includes(result[1]) || !validCount(result[2]) || !validCount(result[3])) {
      throw new Error('invalid-state');
    }
    const [ttl, archived, today, incident] = result;
    const pending = ttl === -2 ? 'absent' : ttl === -1 ? 'legacy' : 'leased';
    console.log('QA_YAHOO_REDIS_STATE pending=' + pending + ' prior_archive=' + archived +
      ' reserved_current_utc_day=' + today + ' reserved_incident_utc_day=' + incident);
    if (ttl === -1 && archived === 1 && /^[a-f0-9]{40}$/.test(result[4])) return result[4];
  } catch {
    console.log('QA_YAHOO_REDIS_STATE_UNAVAILABLE');
  }
}

async function verifyNewYahooDetail(reservation, authorization) {
  try {
    // Rename only the observed legacy reservation. The archive also prevents repeating this check.
    const archived = await yahooRedisCommand(['EVAL', `
local value = redis.call('GET', KEYS[1])
if not value or redis.call('TTL', KEYS[1]) ~= -1 or redis.sha1hex(value) ~= ARGV[1] then return 0 end
return redis.call('RENAMENX', KEYS[1], KEYS[2])
`, 2, yahooPending, detailArchive, reservation]);
    if (archived !== 1) {
      console.log('QA_LIVE_DEFERRED yahoo_detail_reservation_changed');
      return;
    }
  } catch {
    console.log('QA_LIVE_DEFERRED yahoo_detail_archive_unconfirmed');
    return;
  }
  console.log('QA_YAHOO_DETAIL_RESERVATION_ARCHIVED result=unknown usage_unchanged=true');
  try {
    const query = new URLSearchParams({ mode: 'detail', code: detailCode });
    const response = await fetch(origin + '/api/yahoo?' + query, {
      headers: { Authorization: authorization }, redirect: 'error', signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) {
      const stage = response.headers.get('X-QA-Live-Stage') ?? '';
      const safeStage = /^(DISABLED|CONFIGURATION|CLIENT_IDENTITY|PENDING|REDIS_CLAIM|REDIS_FINISH|YAHOO_(?:RESPONSE|HTTP_[1-5][0-9]{2}|TRANSPORT|DETAIL_(?:BODY|JSON|FIELDS)))$/.test(stage);
      console.log('QA_LIVE_FAILED yahoo detail HTTP_' + response.status + (safeStage ? ' ' + stage : ''));
      return;
    }
    const { products, fetchedAt } = await response.json();
    const product = Array.isArray(products) && products.length === 1 ? products[0] : null;
    if (!product || product.source !== 'yahoo' || product.sourceCode !== detailCode ||
        !product.title || !Number.isFinite(product.price) || !product.productUrl || !Number.isFinite(Date.parse(fetchedAt))) {
      console.log('QA_LIVE_FAILED yahoo detail invalid_or_empty_result');
      return;
    }
    console.log('QA_LIVE_OK yahoo detail count=1 fetchedAt=' + fetchedAt);
  } catch {
    console.log('QA_LIVE_FAILED yahoo detail qa_transport_or_response');
  }
}

main().catch(error => {
  const code = error instanceof Error ? error.message : '';
  const allowed = /^(QA_CAPACITY_CONFIG_INVALID|QA_PASSWORD_MISSING|REDIS_TOKEN_MISSING|REDIS_ENDPOINT_INVALID|REDIS_ENDPOINT_MISMATCH|GIT_SHA_INVALID|REDIS_NETWORK_FAILED|REDIS_HTTP_[1-5][0-9]{2}|REDIS_RESPONSE_INVALID|REDIS_PING_FAILED|QA_UPLOAD_FAILED|QA_UPLOAD_VERSION_ID_MISSING|QA_ALIAS_PROPAGATION_TIMEOUT|QA_ALIAS_AUTH_OR_HTTP_FAILURE|QA_RUNTIME_NETWORK_FAILED|QA_RUNTIME_HTTP_[1-5][0-9]{2}|QA_RUNTIME_RESPONSE_INVALID|QA_RUNTIME_PROOF_MISMATCH)$/;
  console.error('QA_DEPLOY_STOPPED: ' + (allowed.test(code) ? code : 'UNEXPECTED_FAILURE'));
  process.exitCode = 1;
});
