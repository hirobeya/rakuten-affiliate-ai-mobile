'use strict';

const { createHash } = require('node:crypto');

const claim = `
local minute = redis.call('INCR', KEYS[1])
if minute == 1 then redis.call('EXPIRE', KEYS[1], 60) end
if minute > tonumber(ARGV[4]) then return {'client-limit'} end
if redis.call('EXISTS', KEYS[2]) == 1 then return {'stopped'} end
local cacheEnabled = tonumber(ARGV[3]) > 0
if cacheEnabled then
  local cached = redis.call('GET', KEYS[3])
  if cached then return {'cached', cached, redis.call('GET', KEYS[6]) or '', redis.call('GET', KEYS[7]) or ''} end
end
if redis.call('EXISTS', KEYS[8]) == 1 then return {'stopped'} end
if redis.call('EXISTS', KEYS[5]) == 1 then return {'busy'} end
local day = math.floor(tonumber(redis.call('TIME')[1]) / 86400)
if day ~= tonumber(ARGV[5]) then return {'busy'} end
local bucket = KEYS[4]
local used = tonumber(redis.call('GET', bucket) or 0)
if used >= tonumber(ARGV[2]) then return {'daily-limit'} end
redis.call('INCR', bucket)
redis.call('EXPIRE', bucket, 172800)
redis.call('SET', KEYS[8], ARGV[1], 'EX', 172800)
redis.call('SET', KEYS[2], ARGV[1], 'EX', 60)
redis.call('SET', KEYS[5], '1', 'EX', 2)
if cacheEnabled then return {'send', '', redis.call('GET', KEYS[6]) or '', redis.call('GET', KEYS[7]) or ''} end
return {'send', '', '', ''}
`;

const finish = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if tonumber(ARGV[2]) > 0 then redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[2]) end
if tonumber(ARGV[2]) > 0 and ARGV[4] ~= '' then
  local snapshot = cjson.decode(ARGV[4])
  local prior = redis.call('GET', KEYS[3])
  if not prior then
    redis.call('SET', KEYS[3], ARGV[4], 'EX', 3600)
  elseif snapshot.timestamp - cjson.decode(prior).timestamp >= 300000 then
    redis.call('SET', KEYS[4], prior, 'EX', 3600)
    redis.call('SET', KEYS[3], ARGV[4], 'EX', 3600)
  end
end
redis.call('DEL', KEYS[1])
redis.call('DEL', KEYS[5])
return 1
`;

const defer = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
local now = tonumber(redis.call('TIME')[1])
local remaining = 86400 - now % 86400
return redis.call('EXPIRE', KEYS[1], math.max(60, remaining))
`;

const record = `
local requests = redis.call('INCR', KEYS[1])
if requests == 1 then redis.call('EXPIRE', KEYS[1], 60) end
if requests > 40 then return 0 end
if not redis.call('SET', KEYS[2], '1', 'EX', 1800, 'NX') then return 0 end
if redis.call('INCR', KEYS[3]) == 1 then redis.call('EXPIRE', KEYS[3], 7776000) end
return 1
`;

const key = value => createHash('sha256').update(value).digest('hex');

// Model 36 commands per successful search and its detail/click events,
// with 25% for rejected requests and operational traffic across a 31-day month.
const maximumFreeDailySearches = Math.floor(500000 * 0.75 / (31 * 36));

function createState(env, send = fetch, { provider = 'rakuten', scope = 'qa' } = {}) {
  let endpoint;
  try {
    endpoint = new URL(env.URENAVI_FREE_REDIS_URL);
    if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.upstash.io') ||
        endpoint.username || endpoint.password || endpoint.port || endpoint.pathname !== '/' ||
        endpoint.search || endpoint.hash) return null;
  } catch {
    return null;
  }
  const token = env.URENAVI_FREE_REDIS_TOKEN;
  const daily = Number(env.URENAVI_FREE_DAILY_LIMIT ?? maximumFreeDailySearches);
  const userLimit = Number(env.URENAVI_FREE_SEARCHES_PER_IP_MINUTE ?? 8);
  if (!token || !Number.isInteger(daily) || daily < 1 || daily > maximumFreeDailySearches ||
      !Number.isInteger(userLimit) || userLimit < 1 || userLimit > 8) return null;

  const namespace = 'urenavi:free:v1:';
  // Keep existing in-flight markers across upgrades, including previous Yahoo deployments.
  const pending = provider === 'yahoo' ? 'urenavi:free:yahoo:v1:pending' : namespace + 'pending';
  const spacing = provider === 'yahoo' ? 'urenavi:free:yahoo:v1:spacing' : namespace + 'spacing';
  const activeKey = scope + ':' + provider + ':';
  const ttl = provider === 'rakuten' && env.URENAVI_FREE_CACHE_APPROVED === 'true' ? 60 : 0;
  const history = env.URENAVI_FREE_RANK_HISTORY_APPROVED === 'true';
  async function command(script, keys, args) {
    const response = await send(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EVAL', script, keys.length, ...keys, ...args]),
      redirect: 'manual',
      signal: AbortSignal.timeout(2500)
    });
    if (!response.ok) throw new Error('state-unavailable');
    const body = await response.json();
    if (body.error || body.result === undefined) throw new Error('state-unavailable');
    return body.result;
  }
  const cacheKey = query => namespace + activeKey + 'cache:' + key(JSON.stringify(query) + env.URENAVI_FREE_APPROVED_AFFILIATE_HASH);
  const unresolvedKey = query => {
    const upstreamQuery = provider === 'yahoo' && ['popular', 'rate'].includes(query.mode) ? { ...query, mode: 'search' } : query;
    return pending + ':unresolved:' + key(JSON.stringify(upstreamQuery));
  };

  return {
    claim(query, client, nonce) {
      const cache = cacheKey(query);
      const day = Math.floor(Date.now() / 86400000);
      return command(claim, [
        namespace + 'search:' + client, pending, cache, namespace + 'used:' + day, spacing,
        cache + ':current', cache + ':previous', unresolvedKey(query)
      ], [nonce, daily, ttl, userLimit, day]);
    },
    finish(query, nonce, result) {
      const cache = cacheKey(query);
      const timestamp = Date.parse(result.updatedAt);
      const snapshot = history && query.mode === 'realtime' && Number.isFinite(timestamp) && result.products.length ?
        JSON.stringify({ timestamp, updatedAt: result.updatedAt, ranks: result.products.map(({ code, rank }) => [code, rank]) }) : '';
      return command(finish, [pending, cache, cache + ':current', cache + ':previous', unresolvedKey(query)],
        [nonce, ttl, JSON.stringify(result), snapshot]);
    },
    defer(nonce) {
      return command(defer, [pending], [nonce]);
    },
    record(code, event, client) {
      const date = new Date().toISOString().slice(0, 10);
      return command(record, [
        namespace + 'event:' + client, namespace + 'seen:' + key(client + ':' + event + ':' + code),
        namespace + 'metric:' + date + ':' + event + ':rakuten:' + key(code)
      ], []);
    }
  };
}

module.exports = { createState };
