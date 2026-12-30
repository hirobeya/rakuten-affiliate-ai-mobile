import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.mjs';

test('Cloudflare serves assets and does not expose unapproved catalog data', async () => {
  const origin = 'https://verify-urenavi-free-qa-191.fixture.workers.dev';
  const env = {
    ASSETS: { fetch: () => new Response('static') },
    WORKER_VERSION: { id: 'abcdef12-3456-7890-1234-567890123456' },
    URENAVI_FREE_RAKUTEN_ORIGIN: origin
  };
  assert.equal((await worker.fetch(new Request(origin), env)).status, 503);
  env.URENAVI_FREE_PREVIEW_PASSWORD = 'test-fixture-password'.repeat(2);
  const options = { headers: { Authorization: 'Basic ' + Buffer.from('urenavi:' + env.URENAVI_FREE_PREVIEW_PASSWORD).toString('base64') } };
  assert.equal((await worker.fetch(new Request(origin), env)).status, 401);
  assert.equal(await (await worker.fetch(new Request(origin, options), env)).text(), 'static');
  const result = await worker.fetch(new Request(origin + '/api/catalog?keyword=傘', options), env);
  assert.equal(result.status, 503);
  assert.equal(result.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  assert.equal((await worker.fetch(new Request(origin + '/api/other', options), env)).status, 404);
  assert.equal((await worker.fetch(new Request(origin + '/api/catalog?keyword=傘&keyword=靴', options), env)).status, 400);
});

test('Cloudflare rejects oversized analytics bodies and an unapproved live hostname', async () => {
  const env = {
    WORKER_VERSION: {
      id: 'abcdef12-3456-7890-1234-567890123456',
      tag: 'feature/urenavi-free-20261127:' + 'a'.repeat(40)
    },
    URENAVI_FREE_APPROVED_SHA: 'a'.repeat(40),
    URENAVI_FREE_APPROVED_UNTIL: new Date(Date.now() + 60000).toISOString(),
    URENAVI_FREE_RAKUTEN_ORIGIN: 'https://verify-urenavi-free-qa-191.fixture.workers.dev'
  };
  const wrongOrigin = 'https://wrong-host.fixture.workers.dev/api/catalog';
  assert.equal((await worker.fetch(new Request(wrongOrigin + '?keyword=傘'), env)).status, 503);
  const oversized = new Request(wrongOrigin, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: 'x'.repeat(4096) })
  });
  assert.equal((await worker.fetch(oversized, env)).status, 400);
});

test('Cloudflare verification URL requires authentication before static files or APIs', async () => {
  const origin = 'https://verify-urenavi-free-qa-191.fixture.workers.dev';
  const env = {
    ASSETS: { fetch: () => new Response('static') },
    WORKER_VERSION: { id: 'fixture', tag: 'feature/urenavi-free-20261127:' + 'a'.repeat(40) },
    URENAVI_FREE_RAKUTEN_ORIGIN: origin,
    URENAVI_FREE_PREVIEW_PASSWORD: 'test-fixture-password'.repeat(2)
  };
  for (const qaUrl of [origin, 'https://59df6bbb-urenavi-free-qa-191.fixture.workers.dev',
    'https://urenavi-free-qa-191.fixture.workers.dev']) {
    assert.equal((await worker.fetch(new Request(qaUrl), env)).status, 401);
    assert.equal((await worker.fetch(new Request(qaUrl + '/api/catalog?mode=ranking'), env)).status, 401);
  }
  const authorized = { headers: { Authorization: 'Basic ' +
    Buffer.from('urenavi:' + env.URENAVI_FREE_PREVIEW_PASSWORD).toString('base64') } };
  assert.equal((await worker.fetch(new Request(origin, authorized), env)).status, 200);
  assert.equal((await worker.fetch(new Request(origin + '/api/catalog?mode=ranking', authorized), env)).status, 503);
});

test('QA alias is protected even without origin or version bindings', async () => {
  const origin = 'https://verify-urenavi-free-qa-191.fixture.workers.dev';
  const env = { ASSETS: { fetch: () => { throw new Error('must not serve assets'); } } };
  assert.equal((await worker.fetch(new Request(origin), env)).status, 503);
  env.URENAVI_FREE_PREVIEW_PASSWORD = 'test-fixture-password'.repeat(2);
  assert.equal((await worker.fetch(new Request(origin), env)).status, 401);
  assert.equal((await worker.fetch(new Request(origin + '/api/catalog'), env)).status, 401);
});

test('QA Redis probe is POST-only, requires authorization, and is not a public route', async () => {
  const origin = 'https://verify-urenavi-free-qa-191.fixture.workers.dev';
  const env = { URENAVI_FREE_PREVIEW_PASSWORD: 'test-fixture-password'.repeat(2) };
  const headers = { Authorization: 'Basic ' + Buffer.from('urenavi:' + env.URENAVI_FREE_PREVIEW_PASSWORD).toString('base64') };
  assert.equal((await worker.fetch(new Request(origin + '/api/qa-redis', { method: 'POST' }), env)).status, 401);
  assert.equal((await worker.fetch(new Request(origin + '/api/qa-redis', { headers }), env)).status, 405);
  assert.equal((await worker.fetch(new Request(origin + '/api/qa-redis', { method: 'POST', headers }), env)).status, 409);
  const sha = 'a'.repeat(40);
  const versionId = 'abcdef12-3456-7890-1234-567890123456';
  Object.assign(env, { WORKER_VERSION: { id: versionId }, URENAVI_FREE_BUILD_REF: 'feature/urenavi-free-20261127:' + sha, URENAVI_FREE_RAKUTEN_ORIGIN: origin });
  assert.equal((await worker.fetch(new Request(origin + '/api/qa-version'), env)).status, 401);
  assert.deepEqual(await (await worker.fetch(new Request(origin + '/api/qa-version', { headers }), env)).json(), { sha, versionId, yahooConfigured: false, ready: true });
  assert.equal((await worker.fetch(new Request(origin + '/api/qa-redis', { method: 'POST', headers: { ...headers, 'X-QA-Expected-Version': 'old-version', 'X-QA-Expected-Sha': sha } }), env)).status, 409);
  assert.equal((await worker.fetch(new Request(origin + '/api/qa-redis', { method: 'POST', headers: { ...headers, 'X-QA-Expected-Version': versionId, 'X-QA-Expected-Sha': sha } }), env)).status, 503);
  assert.equal((await worker.fetch(new Request('https://urenavi-free-public.fixture.workers.dev/api/qa-redis', { method: 'POST', headers }), env)).status, 404);
});

test('dedicated public Worker serves Yahoo without QA credentials only after release gates match', async () => {
  const origin = 'https://urenavi-free-public.fixture.workers.dev';
  const sha = 'a'.repeat(40);
  const env = {
    ASSETS: { fetch: () => new Response('static') },
    WORKER_VERSION: { id: 'fixture', tag: 'feature/urenavi-free-20261127:' + sha },
    URENAVI_FREE_PUBLIC_ORIGIN: origin,
    URENAVI_FREE_PUBLIC_SHA: sha,
    URENAVI_FREE_YAHOO_ENABLED: 'true',
    URENAVI_FREE_YAHOO_TERMS_CONFIRMED: 'true',
    URENAVI_FREE_YAHOO_APP_ID: 'fixture'
  };
  const get = (path, bindings = env) => worker.fetch(new Request(origin + path), bindings);
  assert.equal((await get('/')).status, 404);
  env.URENAVI_FREE_PUBLIC_ENABLED = 'true';
  assert.equal((await get('/', { ...env, URENAVI_FREE_PUBLIC_SHA: 'b'.repeat(40) })).status, 404);
  const home = await get('/');
  assert.equal(await home.text(), 'static');
  assert.equal(home.headers.get('WWW-Authenticate'), null);
  assert.deepEqual(await (await get('/api/yahoo?mode=capabilities')).json(), { yahoo: true });
  assert.deepEqual(await (await get('/api/catalog?mode=capabilities')).json(), { rakuten: false, rising: false });
  assert.equal((await get('/api/qa-version')).status, 404);
});
