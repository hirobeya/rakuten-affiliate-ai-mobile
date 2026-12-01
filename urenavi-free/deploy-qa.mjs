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
const previousQa = {
  sha: 'd4211f665d63315af4363efb1e5e744587952a7d',
  versionId: '37516086-2537-4827-9b0e-f02693f92179'
};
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
  const recovery = yahooEnabled ? await observeYahooReservation(authorization) : null;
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
    const rakutenReady = env.URENAVI_FREE_RAKUTEN_ENABLED === 'true' &&
      rakutenKeys.every(key => Boolean(env[key])) &&
      createHash('sha256').update(env.URENAVI_FREE_RAKUTEN_AFFILIATE_ID).digest('hex') === env.URENAVI_FREE_APPROVED_AFFILIATE_HASH;
    if (rakutenReady) for (const key of rakutenKeys) secrets[key] = env[key];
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
  const yahooRecovered = recovery ? await archiveYahooReservation(recovery) : false;
  // The authenticated alias check is the deployment gate. Provider checks are
  // release evidence; a provider failure must not hide an uploaded QA version.
  const scenarios = [
    ['/api/catalog', 'rakuten', ['ranking', 'realtime', 'search', 'detail']],
    ['/api/yahoo', 'yahoo', recovery ? ['search', 'detail'] : ['trend', 'search', 'detail']]
  ];
  if (recovery) console.log('QA_LIVE_SKIPPED yahoo trend prior result unknown');
  let allPassed = !recovery;
  for (const [path, source, modes] of scenarios) {
    if (source === 'yahoo' && recovery && !yahooRecovered) continue;
    try {
      if (!await verifyLive(path, source, modes, authorization)) allPassed = false;
    } catch {
      allPassed = false;
      console.log('QA_LIVE_FAILED ' + source + ' capability or response check');
    }
  }
  console.log(allPassed ? 'QA_LIVE_COMPLETE' : 'QA_LIVE_INCOMPLETE');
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

async function observeYahooReservation(authorization) {
  try {
    const response = await fetch(origin + '/api/qa-version', {
      headers: { Authorization: authorization, 'Cache-Control': 'no-cache' },
      redirect: 'error', signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return null;
    const version = await response.json();
    if (!version.ready || version.sha !== previousQa.sha || version.versionId !== previousQa.versionId) return null;
    const digest = await yahooRedisCommand(['EVAL', `
local value = redis.call('GET', KEYS[1])
if not value or redis.call('EXISTS', KEYS[2]) == 1 then return '' end
return redis.sha1hex(value)
`, 2, yahooPending, yahooArchive]);
    return typeof digest === 'string' && /^[a-f0-9]{40}$/.test(digest) ?
      { digest, observedAt: performance.now() } : null;
  } catch {
    console.log('QA_YAHOO_RECOVERY_OBSERVATION_FAILED');
    return null;
  }
}

async function archiveYahooReservation({ digest, observedAt }) {
  // Allow the previous Worker to finish its bounded provider and Redis calls.
  // Keep the unresolved reservation and its original quota debit for audit.
  await new Promise(resolve => setTimeout(resolve, Math.max(0, 15000 - (performance.now() - observedAt))));
  try {
    const archived = await yahooRedisCommand(['EVAL', `
local value = redis.call('GET', KEYS[1])
if not value or redis.sha1hex(value) ~= ARGV[1] then return 0 end
return redis.call('RENAMENX', KEYS[1], KEYS[2])
`, 2, yahooPending, yahooArchive, digest]);
    if (archived === 1) {
      console.log('QA_YAHOO_PRIOR_RESERVATION_ARCHIVED result=unknown quota=retained');
      return true;
    }
    console.log('QA_YAHOO_RECOVERY_NOT_APPLIED');
  } catch {
    console.log('QA_YAHOO_RECOVERY_UNCONFIRMED');
    // The rename may have succeeded despite a lost response. Do not send in this build.
  }
  return false;
}

async function yahooReservationClear() {
  try {
    // Inspect the same reservation key used by Yahoo without touching its value.
    const response = await fetch(redis, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EXISTS', 'urenavi:free:yahoo:v1:pending']),
      redirect: 'manual', signal: AbortSignal.timeout(2500)
    });
    if (!response.ok) {
      console.log('QA_LIVE_BLOCKED yahoo REDIS_HTTP_' + response.status);
      return false;
    }
    const { result } = await response.json();
    if (result === 0) return true;
    console.log('QA_LIVE_BLOCKED yahoo ' + (result === 1 ? 'PENDING_PRIOR_REQUEST' : 'REDIS_RESULT_INVALID'));
  } catch {
    console.log('QA_LIVE_BLOCKED yahoo REDIS_TRANSPORT_OR_PARSE');
  }
  return false;
}

async function verifyLive(path, source, modes, authorization) {
  const options = { headers: { Authorization: authorization }, redirect: 'error', signal: AbortSignal.timeout(12000) };
  const capability = await fetch(origin + path + '?mode=capabilities', options);
  requireCondition(capability.ok, 'QA_CAPABILITY_HTTP_FAILED');
  if ((await capability.json())[source] !== true) {
    console.log('QA_LIVE_SKIPPED ' + source + ' configuration disabled');
    return false;
  }
  if (source === 'yahoo' && !await yahooReservationClear()) return false;
  let code;
  for (const mode of modes) {
    const query = new URLSearchParams({ mode });
    if (mode === 'search') query.set('keyword', '折りたたみ傘');
    if (mode === 'detail') query.set('code', code);
    let response;
    try { response = await fetch(origin + path + '?' + query, { ...options, signal: AbortSignal.timeout(12000) }); }
    catch { console.log('QA_LIVE_FAILED ' + source + ' ' + mode + ' transport'); return false; }
    if (!response.ok) {
      const stage = response.headers.get('X-QA-Live-Stage') ?? '';
      const diagnostic = /^(DISABLED|CONFIGURATION|CLIENT_IDENTITY|PENDING|REDIS_CLAIM|REDIS_FINISH|YAHOO_RESPONSE|YAHOO_HTTP_[1-5][0-9]{2})$/.test(stage) ? ' ' + stage : '';
      console.log('QA_LIVE_FAILED ' + source + ' ' + mode + ' HTTP_' + response.status + diagnostic);
      return false;
    }
    const data = await response.json();
    const products = data.products;
    const ranked = mode === 'ranking' || mode === 'realtime' || mode === 'trend';
    const key = product => source === 'yahoo' ? product.sourceCode : product.code;
    const valid = Number.isFinite(Date.parse(data.fetchedAt)) && Array.isArray(products) && products.length >= (mode === 'detail' ? 1 : 2) &&
      products.every(product => product.source === source && typeof product.title === 'string' &&
        Number.isFinite(product.price) && typeof product.productUrl === 'string' &&
        (!ranked || Number.isInteger(product.rank))) &&
      (!ranked || products.every((product, index) => index === 0 || products[index - 1].rank <= product.rank)) &&
      (mode !== 'detail' || (products.length === 1 && key(products[0]) === code));
    if (!valid) {
      console.log('QA_LIVE_FAILED ' + source + ' ' + mode + ' invalid products');
      return false;
    }
    if (mode === 'search') {
      code = key(products[0]);
      const hasReviews = products.some(product => product.reviews > 0 && Number.isFinite(product.rating));
      const hasRates = products.some(product => product.rate > 0);
      const hasEstimates = source === 'yahoo' || products.some(product =>
        product.estimatedCommission > 0 && product.affiliateUrl);
      if (!hasReviews || !hasRates || !hasEstimates) {
        console.log('QA_LIVE_FAILED ' + source + ' ' + mode + ' missing review, rate or link evidence');
        return false;
      }
    }
    console.log('QA_LIVE_OK ' + source + ' ' + mode + ' count=' + products.length +
      ' fetchedAt=' + data.fetchedAt + ' reviews=' + products.filter(product => Number.isFinite(product.reviews)).length +
      ' rates=' + products.filter(product => Number.isFinite(product.rate)).length +
      ' estimates=' + products.filter(product => Number.isFinite(product.estimatedCommission)).length +
      ' affiliateLinks=' + products.filter(product => product.affiliateUrl).length);
    if (mode !== modes.at(-1)) await new Promise(resolve => setTimeout(resolve, 2200));
  }
  return true;
}

main().catch(error => {
  const code = error instanceof Error ? error.message : '';
  const allowed = /^(QA_CAPACITY_CONFIG_INVALID|QA_PASSWORD_MISSING|REDIS_TOKEN_MISSING|REDIS_ENDPOINT_INVALID|REDIS_ENDPOINT_MISMATCH|GIT_SHA_INVALID|REDIS_NETWORK_FAILED|REDIS_HTTP_[1-5][0-9]{2}|REDIS_RESPONSE_INVALID|REDIS_PING_FAILED|QA_UPLOAD_FAILED|QA_UPLOAD_VERSION_ID_MISSING|QA_ALIAS_PROPAGATION_TIMEOUT|QA_ALIAS_AUTH_OR_HTTP_FAILURE|QA_RUNTIME_NETWORK_FAILED|QA_RUNTIME_HTTP_[1-5][0-9]{2}|QA_RUNTIME_RESPONSE_INVALID|QA_RUNTIME_PROOF_MISMATCH)$/;
  console.error('QA_DEPLOY_STOPPED: ' + (allowed.test(code) ? code : 'UNEXPECTED_FAILURE'));
  process.exitCode = 1;
});
