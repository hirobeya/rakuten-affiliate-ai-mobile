import { createHash, createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import yahooProvider from './lib/yahoo.js';
import catalog from './api/catalog.js';
import yahoo from './api/yahoo.js';

const branch = 'feature/urenavi-free-20261127';
const qaAliasPattern = /^verify-urenavi-free-qa-191\.[a-z0-9-]+\.workers\.dev$/;
const qaHostPattern = /^(?:[a-z0-9-]+-)?urenavi-free-qa-191\.[a-z0-9-]+\.workers\.dev$/;
const jsonHeaders = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff'
};

function asQuery(url) {
  const query = Object.create(null);
  for (const [name, value] of url.searchParams) {
    query[name] = Object.hasOwn(query, name) ? null : value;
  }
  return query;
}

async function parseBody(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json' || !request.body) {
    throw new Error('invalid-body');
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2048) throw new Error('body-too-large');
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

const publicHostPattern = /^urenavi-free-public\.[a-z0-9-]+\.workers\.dev$/;

function deployment(url, env) {
  const version = env.WORKER_VERSION;
  const qaHost = qaAliasPattern.test(url.hostname);
  const [ref, sha] = (qaHost ? (env.URENAVI_FREE_BUILD_REF ?? '') : (version?.tag ?? '')).split(':');
  const matches = ref === branch && /^[a-f0-9]{40}$/.test(sha || '') && Boolean(version?.id);
  return {
    sha,
    isIsolatedPreview: matches && qaHost && url.origin === env.URENAVI_FREE_RAKUTEN_ORIGIN,
    isPublic: matches && url.origin === env.URENAVI_FREE_PUBLIC_ORIGIN &&
      publicHostPattern.test(url.hostname)
  };
}

function protectPreview(request, env) {
  const password = env.URENAVI_FREE_PREVIEW_PASSWORD;
  if (typeof password !== 'string' || password.length < 32) {
    return new Response(null, { status: 503, headers: jsonHeaders });
  }
  const expected = 'Basic ' + Buffer.from('urenavi:' + password, 'utf8').toString('base64');
  const digest = value => createHash('sha256').update(value).digest();
  if (timingSafeEqual(digest(request.headers.get('Authorization') || ''), digest(expected))) return null;
  return new Response(null, {
    status: 401,
    headers: { ...jsonHeaders, 'WWW-Authenticate': 'Basic realm="Urenavi QA", charset="UTF-8"' }
  });
}

// Authenticated QA only. Never calls Rakuten or touches the live reservation keys.
async function redisDiagnostic(env) {
  const headers = jsonHeaders;
  const reply = (status, ok, stage) => Response.json({ redis: ok, stage, sha: env.URENAVI_FREE_BUILD_REF?.split(':')[1] ?? null, versionId: env.WORKER_VERSION?.id ?? null, yahooConfigured: Boolean(env.URENAVI_FREE_YAHOO_APP_ID) }, { status, headers });
  if (env.URENAVI_FREE_REDIS_URL !== 'https://chief-panda-222800.upstash.io') return reply(503, false, 'URL_BINDING');
  if (!env.URENAVI_FREE_REDIS_TOKEN) return reply(503, false, 'TOKEN_BINDING');
  try {
    const nonce = randomUUID();
    const script = "if not redis.call('SET',KEYS[1],ARGV[1],'NX','EX',30) then return 0 end; local v=redis.call('GET',KEYS[1]); redis.call('DEL',KEYS[1]); if v==ARGV[1] then return 1 end; return 0";
    const response = await fetch(env.URENAVI_FREE_REDIS_URL, {
      method: 'POST', headers: { Authorization: 'Bearer ' + env.URENAVI_FREE_REDIS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EVAL', script, 1, 'urenavi:qa:probe:' + nonce, nonce]),
      redirect: 'manual', signal: AbortSignal.timeout(2500)
    });
    if (!response.ok) return reply(503, false, 'REDIS_HTTP_' + response.status);
    const body = await response.json();
    if (body.error) return reply(503, false, /readonly|read.only|NOPERM/i.test(String(body.error)) ? 'REDIS_WRITE_DENIED' : 'REDIS_COMMAND_ERROR');
    if (body.result !== 1) return reply(503, false, 'REDIS_RESULT_MISMATCH');
    return reply(200, true, 'OK');
  } catch { return reply(503, false, 'REDIS_TRANSPORT_OR_PARSE'); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const preview = deployment(url, env);
    // Per-version URLs share the same authentication as the fixed QA alias.
    if (qaHostPattern.test(url.hostname)) {
      const denied = protectPreview(request, env);
      if (denied) return denied;
    }
    if (publicHostPattern.test(url.hostname) && (!preview.isPublic ||
        env.URENAVI_FREE_PUBLIC_ENABLED !== 'true' || env.URENAVI_FREE_PUBLIC_SHA !== preview.sha)) {
      return new Response(null, { status: 404, headers: jsonHeaders });
    }
    if (url.pathname === '/api/qa-version') {
      if (!qaAliasPattern.test(url.hostname)) return new Response(null, { status: 404, headers: jsonHeaders });
      if (request.method !== 'GET') return new Response(null, { status: 405, headers: jsonHeaders });
      return Response.json({ sha: preview.sha ?? null, versionId: env.WORKER_VERSION?.id ?? null, yahooConfigured: Boolean(env.URENAVI_FREE_YAHOO_APP_ID), ready: preview.isIsolatedPreview }, { headers: jsonHeaders });
    }
    if (url.pathname === '/api/qa-redis') {
      if (!qaAliasPattern.test(url.hostname))
        return new Response(null, { status: 404, headers: jsonHeaders });
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: jsonHeaders });
      if (!preview.isIsolatedPreview || request.headers.get('X-QA-Expected-Version') !== env.WORKER_VERSION?.id || request.headers.get('X-QA-Expected-Sha') !== preview.sha) return Response.json({ stage: 'VERSION_MISMATCH' }, { status: 409, headers: jsonHeaders });
      return redisDiagnostic(env);
    }
    if (url.pathname === '/api/yahoo') {
      if (request.method !== 'GET') return new Response(null, { status: 405, headers: jsonHeaders });
      const query = asQuery(url);
      if (query.mode === 'capabilities') return Response.json({
        yahoo: yahoo.allowed(env, preview) && Boolean(yahooProvider.createYahoo(env))
      }, { headers: jsonHeaders });
      const expectedVersion = request.headers.get('X-QA-Expected-Version');
      if (expectedVersion !== null && (!preview.isIsolatedPreview || expectedVersion !== env.WORKER_VERSION?.id)) {
        return Response.json({ stage: 'VERSION_MISMATCH' }, { status: 409, headers: jsonHeaders });
      }
      const ip = request.headers.get('CF-Connecting-IP');
      const secret = env.URENAVI_FREE_EVENT_SECRET;
      const client = ip && isIP(ip) && typeof secret === 'string' && secret.length >= 32 ?
        createHmac('sha256', secret).update(ip).digest('hex') : null;
      const headers = new Headers(jsonHeaders);
      const providerFetch = preview.isIsolatedPreview ? async (url, options) => {
        const response = await fetch(url, options);
        const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
        headers.set('X-QA-Upstream-Status', String(response.status));
        if (/^[a-z0-9.+-]{1,32}\/[a-z0-9.+-]{1,64}$/.test(mime ?? '')) headers.set('X-QA-Upstream-Type', mime);
        return response;
      } : undefined;
      const result = await yahoo.handleYahoo(env, preview, query, { client, providerFetch });
      if (preview.isIsolatedPreview && result.stage) headers.set('X-QA-Live-Stage', result.stage);
      return Response.json(result.data, { status: result.status, headers });
    }
    if (url.pathname !== '/api/catalog') {
      if (url.pathname.startsWith('/api/')) return new Response(null, { status: 404, headers: jsonHeaders });
      return env.ASSETS.fetch(request);
    }
    let body;
    if (request.method === 'POST') {
      try {
        body = await parseBody(request);
      } catch {
        return Response.json({}, { status: 400, headers: jsonHeaders });
      }
    }
    const headers = new Headers(jsonHeaders);
    const handler = catalog.makeHandler(env, { preview });
    return handler({
      method: request.method,
      query: asQuery(url),
      body,
      clientIp: request.headers.get('CF-Connecting-IP')
    }, {
      setHeader: (name, value) => headers.set(name, value),
      status: status => ({ json: data => Response.json(data, { status, headers }) })
    });
  }
};
