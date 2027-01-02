import { createHash } from 'node:crypto';

const reserve = `
local current = tonumber(redis.call('TIME')[1])
if current < tonumber(ARGV[1]) or current >= tonumber(ARGV[2]) then return 'window' end
local previous = redis.call('GET', KEYS[2])
if ARGV[6] == '1' and previous and string.sub(previous,1,7) == 'result:' then return previous end
if ARGV[7] == '1' then return 'stopped' end
if redis.call('EXISTS', KEYS[1]) > 0 then return 'pending' end
if redis.call('EXISTS', KEYS[2]) > 0 then return 'duplicate' end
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

// Read-only diagnosis: never disclose the nonce or erase an unresolved intent.
const inspect = `
if redis.call('EXISTS', KEYS[1]) > 0 then return 'pending' end
return 'idle'
`;
export async function reservationStatus(unit,command) {
  try {
    const result=await command(inspect,['urenavi:personal:v1:'+hash(unit)+':pending'],[]);
    return result==='pending'?'unresolved':result==='idle'?'idle':'unconfirmed';
  } catch {return 'unconfirmed';}
}
const hash = value => createHash('sha256').update(value).digest('hex');

// Diagnostic metadata is read without changing the original reservation.
// Old UUID-only reservations remain locked; their operation/time is unknown.
const inspectDetails = `
local pending = redis.call('GET', KEYS[1])
if not pending then return {'idle'} end
local at, op = string.match(pending, '^v2:(%d+):([a-f0-9]+):')
if not at or not op then return {'legacy_pending'} end
return {'pending', at, op}
`;
export async function reservationDetails(unit,command){
  try{
    const result=await command(inspectDetails,['urenavi:personal:v1:'+hash(unit)+':pending'],[]);
    if(Array.isArray(result)){
      if(result[0]==='idle')return {state:'idle'};
      if(result[0]==='legacy_pending')return {state:'unresolved',record:'legacy',reservedAt:null,operationRef:null};
      if(result[0]==='pending'&&/^\d{10}$/.test(String(result[1]))&&/^[a-f0-9]{64}$/.test(result[2]??''))return {state:'unresolved',record:'v2',reservedAt:new Date(Number(result[1])*1000).toISOString(),operationRef:result[2]};
    }
    return {state:'unconfirmed'};
  }catch{return {state:'unconfirmed'};}
}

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
export async function withReservation({ unit, start, end, remaining, operation, command, send, minimumIntervalSeconds = 0, recover = false, recoverOnly = false, now = Date.now(), intentRetentionSeconds = 0 }) {
  if (!activeGrant({ unit, start, end, remaining }, now) || typeof operation !== 'string' || !operation) {
    return { state: 'closed', reason:'grant_invalid' };
  }
  const scope = 'urenavi:personal:v1:' + hash(unit);
  const pending = scope + ':pending';
  const intent = scope + ':intent:' + hash(operation);
  const count = scope + ':window:' + start;
  const pacing = scope + ':pace';
  const nonce = 'v2:'+Math.floor(now/1000)+':'+hash(operation)+':'+crypto.randomUUID();
  const receiptExpiry=Math.max(end,Math.floor(now/1000)+intentRetentionSeconds);
  try {
    const reserved = await command(reserve, [pending, intent, count, pacing], [start, end, remaining, nonce, minimumIntervalSeconds,...(recover||recoverOnly?[recover?'1':'0',recoverOnly?'1':'0']:[])]);
    if (recover && typeof reserved==='string' && reserved.startsWith('result:')) {
      return {state:'completed',result:JSON.parse(reserved.slice(7)),recovered:true};
    }
    if (reserved !== 'send' || recoverOnly) return { state: 'closed', reason:recoverOnly?'receipt_only':({
      pending:'pending_unresolved',duplicate:'duplicate_operation',paced:'interval',limit:'quota_limit',window:'grant_window',stopped:'reservation_blocked'
    })[reserved]??'reservation_unknown' };
  } catch {
    return { state: 'closed', reason:'reservation_unknown' };
  }
  try {
    const result = await send();
    try {
      if (await command(settle, [pending, intent, pacing], [nonce, receiptExpiry, minimumIntervalSeconds,...(recover?['result:'+JSON.stringify(result)]:[])]) !== 1) return { state: 'unconfirmed', reason:'save_unconfirmed' };
    } catch {return {state:'unconfirmed',reason:'save_unconfirmed'};}
    return { state: 'completed', result };
  } catch (error) {
    // The durable pending state blocks the whole quota unit on a timeout, 429 or unknown result.
    return { state: 'unconfirmed', reason:error?.message==='rate-limited'||/^(?:YAHOO_HTTP_429|provider 429|TAVILY_HTTP_429)$/.test(error?.message??'')?'rate_limit':error?.message==='TAVILY_USAGE_UNKNOWN'?'provider_usage_unknown':'provider_result_unknown' };
  }
}

