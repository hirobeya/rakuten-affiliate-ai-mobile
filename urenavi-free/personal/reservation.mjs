import { createHash } from 'node:crypto';

const reserve = `
local current = tonumber(redis.call('TIME')[1])
if current < tonumber(ARGV[1]) or current >= tonumber(ARGV[2]) then return 'window' end
local previous = redis.call('GET', KEYS[2])
if ARGV[6] == '1' and previous and string.sub(previous,1,7) == 'result:' then return previous end
if ARGV[7] == '1' then return 'stopped' end
if redis.call('EXISTS', KEYS[1], KEYS[2]) > 0 then return 'stopped' end
if tonumber(ARGV[5]) > 0 and redis.call('EXISTS', KEYS[4]) > 0 then return 'paced' end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[3]) then return 'limit' end
redis.call('INCR', KEYS[3])
redis.call('EXPIREAT', KEYS[3], ARGV[2])
redis.call('SET', KEYS[2], ARGV[4])
redis.call('SET', KEYS[1], ARGV[4])
return 'send'
`;

const settle = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[4] or 'settled', 'EXAT', ARGV[2])
if tonumber(ARGV[3]) > 0 then redis.call('SET', KEYS[3], '1', 'EX', ARGV[3]) end
redis.call('DEL', KEYS[1])
return 1
`;

const hash = value => createHash('sha256').update(value).digest('hex');

export function redisCommand(rawUrl, token, send = fetch) {
  const endpoint = new URL(rawUrl);
  if (endpoint.protocol !== 'https:' || !/^[a-z0-9-]+\.upstash\.io$/.test(endpoint.hostname) ||
      endpoint.pathname !== '/' || endpoint.username || endpoint.password || endpoint.search ||
      endpoint.hash || endpoint.port || !token) throw new Error('Invalid isolated Redis configuration');
  return async (script, keys, args) => {
    const response = await send(endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(2500),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EVAL', script, keys.length, ...keys, ...args])
    });
    if (!response.ok) throw new Error('Redis unavailable');
    const data = await response.json();
    if (data.error || data.result === undefined) throw new Error('Redis result unknown');
    return data.result;
  };
}

export function activeGrant({ unit, start, end, remaining } = {}, now = Date.now()) {
  const time = Math.floor(now / 1000);
  return typeof unit === 'string' && Boolean(unit) &&
    [start, end, remaining].every(Number.isSafeInteger) && start <= time && end > time && remaining > 0;
}

// Each grant is scoped to the measured quota unit and remaining allowance for the current window.
export async function withReservation({ unit, start, end, remaining, operation, command, send, minimumIntervalSeconds = 0, recover = false, recoverOnly = false, now = Date.now() }) {
  if (!activeGrant({ unit, start, end, remaining }, now) || typeof operation !== 'string' || !operation) {
    return { state: 'closed' };
  }
  const scope = 'urenavi:personal:v1:' + hash(unit);
  const pending = scope + ':pending';
  const intent = scope + ':intent:' + hash(operation);
  const count = scope + ':window:' + start;
  const pacing = scope + ':pace';
  const nonce = crypto.randomUUID();
  try {
    const reserved = await command(reserve, [pending, intent, count, pacing], [start, end, remaining, nonce, minimumIntervalSeconds,...(recover||recoverOnly?[recover?'1':'0',recoverOnly?'1':'0']:[])]);
    if (recover && typeof reserved==='string' && reserved.startsWith('result:')) {
      return {state:'completed',result:JSON.parse(reserved.slice(7)),recovered:true};
    }
    if (reserved !== 'send' || recoverOnly) return { state: 'closed' };
  } catch {
    return { state: 'closed' };
  }
  try {
    const result = await send();
    if (await command(settle, [pending, intent, pacing], [nonce, end, minimumIntervalSeconds,...(recover?['result:'+JSON.stringify(result)]:[])]) !== 1) return { state: 'unconfirmed' };
    return { state: 'completed', result };
  } catch {
    // The durable pending state blocks the whole quota unit on a timeout, 429 or unknown result.
    return { state: 'unconfirmed' };
  }
}

