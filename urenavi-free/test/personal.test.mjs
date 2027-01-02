import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { authenticate } from '../personal/auth.mjs';
import { personalWorker, personalUsage } from '../personal-worker.mjs';
import { fixtureCatalog, resolveCopySource, reservedCatalog } from '../personal/providers.mjs';
import { copyResult } from '../personal/copy.mjs';
import { ledger, yahooReferrals } from '../personal/ledger.mjs';
import { withReservation } from '../personal/reservation.mjs';
import { personalStorage, threadsIntent } from '../public/personal-state.mjs';

const origin = 'https://urenavi-personal.test-team.workers.dev';
const owner = 'fixture-owner';
const request = (path, init) => new Request(origin + path, init);

test('GitHub OAuth proves the one owner before serving assets or API and binds sessions to the Worker', async () => {
  const env = { PERSONAL_ORIGIN: origin, PERSONAL_GITHUB_CLIENT_ID: 'Ov23literalfixture',
    PERSONAL_GITHUB_CLIENT_SECRET: 'fake-session-key-for-local-test-only' };
  let exchangeError, exchangeStatus = 200, exchangeOverride, transportFailure, upstreamRedirect;
  let requests = 0, githubId = 53428262, githubScope = '', challenge;
  const oauthFetch = async (url, init) => {
    requests++;
    assert.equal(init.redirect, 'manual');
    if (upstreamRedirect === url) return new Response(null, { status: 302, headers: { Location: 'https://example.invalid/' } });
    if (url === 'https://github.com/login/oauth/access_token') {
      assert.equal(init.body.get('redirect_uri'), origin + '/auth/github/callback');
      assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'), challenge);
      if (transportFailure === 'exchange') throw new Error('fixture failure');
      if (exchangeOverride) return exchangeOverride();
      if (exchangeError) return Response.json({ error: exchangeError, error_description: 'private fixture detail' }, {status: exchangeStatus});
      return Response.json({ token_type: 'bearer', scope: githubScope, access_token: 'gho_fixture_not_a_real_token' });
    }
    assert.equal(url, 'https://api.github.com/user');
    assert.equal(init.headers.Authorization, 'Bearer gho_fixture_not_a_real_token');
    if (transportFailure === 'identity') throw new Error('fixture failure');
    return Response.json({ id: githubId });
  };
  const app = personalWorker({ oauthFetch });
  for (const path of ['/', '/app.js', '/personal-state.mjs', '/api/catalog', '/api/personal-ledger']) {
    assert.equal((await app.fetch(request(path, { headers: { 'Cf-Access-Jwt-Assertion': 'fake' } }), env)).status, 401);
  }
  assert.equal((await app.fetch(new Request('https://other.test-team.workers.dev/app.js'), env)).status, 404);
  assert.equal((await app.fetch(request('/auth/github'), { PERSONAL_ORIGIN: origin })).status, 503);
  const start = await app.fetch(request('/auth/github'), env);
  const authorize = new URL(start.headers.get('Location'));
  assert.equal(authorize.origin, 'https://github.com');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorize.searchParams.get('scope'), '');
  challenge = authorize.searchParams.get('code_challenge');
  const flow = start.headers.getSetCookie()[0].split(';')[0];
  const query = '/auth/github/callback?code=simulated_123&state=';
  const rightState = authorize.searchParams.get('state');
  const finish = (state, cookies = flow) => app.fetch(request(query + state, { headers: { Cookie: cookies } }), env);
  assert.equal((await finish('wrong')).status, 400);
  assert.equal((await finish(rightState, flow + 'A')).status, 400);
  assert.equal(requests, 0);
  githubId = 1234;
  assert.equal((await finish(rightState)).status, 403);
  githubId = 53428262;
  githubScope = 'repo';
  assert.equal((await finish(rightState)).status, 403);
  assert.equal(requests, 3);
  githubScope = '';
  const done = await finish(rightState);
  assert.equal(done.status, 303);
  const header = done.headers.getSetCookie().find(value => value.startsWith('__Host-urenavi-session='));
  assert.match(header, /Secure; HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(header, /gho_fixture/);
  const session = header.split(';')[0];
  const access = (cookies, options = env) => app.fetch(request('/api/personal-status', { headers: { Cookie: cookies } }), options);
  assert.equal((await (await access(session)).json()).owner, 'github:53428262');
  for (const [error, httpStatus, status, message] of [
    ['incorrect_client_credentials', 200, 503, /Client IDとClient Secret/],
    ['incorrect_client_credentials', 401, 503, /Client IDとClient Secret/],
    ['bad_verification_code', 200, 400, /認証コードが無効/],
    ['bad_verification_code', 400, 400, /認証コードが無効/],
    ['redirect_uri_mismatch', 400, 503, /コールバックURL/],
    ['unknown_error', 403, 502, /HTTP 403/],
    ['incorrect_client_credentials', 429, 503, /HTTP 429/]
  ]) {
    exchangeError = error;
    exchangeStatus = httpStatus;
    const before = requests;
    const failed = await finish(rightState);
    assert.equal(requests - before, 1);
    assert.equal(failed.status, status);
    assert.equal(failed.headers.get('Content-Type'), 'application/json; charset=utf-8');
    const errorMessage = (await failed.json()).message;
    assert.match(errorMessage, message);
    assert.doesNotMatch(errorMessage, /private fixture detail/);
    assert.ok(!failed.headers.getSetCookie().some(value => value.startsWith('__Host-urenavi-session=')));
  }
  exchangeError = undefined;
  exchangeStatus = 200;
  for (const [httpStatus, body, contentType] of [
    [403, 'private fixture detail', 'text/html'],
    [400, '{malformed JSON', 'application/json'],
    [500, '{"access_token":"gho_fixture_not_a_real_token","token_type":"bearer","scope":""}', 'application/json']
  ]) {
    exchangeOverride = () => new Response(body, {status:httpStatus, headers:{'Content-Type':contentType}});
    const before = requests;
    const failed = await finish(rightState);
    assert.equal(failed.status, 502);
    assert.equal(requests - before, 1);
    const errorMessage = (await failed.json()).message;
    assert.match(errorMessage, new RegExp('HTTP ' + httpStatus));
    assert.doesNotMatch(errorMessage, /private fixture detail|gho_fixture|malformed JSON/);
    assert.ok(!failed.headers.getSetCookie().some(value => value.startsWith('__Host-urenavi-session=')));
  }
  exchangeOverride = undefined;
  for (const [stage, message] of [['exchange', /トークン交換/], ['identity', /本人情報取得/]]) {
    transportFailure = stage;
    const failed = await finish(rightState);
    assert.equal(failed.status, 503);
    assert.match((await failed.json()).message, message);
    assert.ok(!failed.headers.getSetCookie().some(value => value.startsWith('__Host-urenavi-session=')));
  }
  transportFailure = undefined;
  for (const endpoint of ['https://github.com/login/oauth/access_token', 'https://api.github.com/user']) {
    upstreamRedirect = endpoint;
    const before = requests;
    const failed = await finish(rightState);
    assert.equal(failed.status, 502);
    assert.equal(requests - before, endpoint.includes('access_token') ? 1 : 2);
    assert.ok(!failed.headers.getSetCookie().some(value => value.startsWith('__Host-urenavi-session=')));
  }
  assert.equal((await access(session + 'A')).status, 401);
  assert.equal((await access(session + '; ' + session)).status, 401);
  assert.equal((await access(session, { ...env, PERSONAL_GITHUB_CLIENT_SECRET: env.PERSONAL_GITHUB_CLIENT_SECRET + '-rotated' })).status, 401);
  assert.equal(await authenticate(request('/', { headers: { Cookie: session } }), env, Math.floor(Date.now() / 1000) + 3601), null);
  assert.equal((await app.fetch(request('/auth/logout', { method: 'POST', headers: { Origin: 'https://example.com' } }), env)).status, 403);
  const logout = await app.fetch(request('/auth/logout', { method: 'POST', headers: { Origin: origin, Cookie: session } }), env);
  assert.equal(logout.status, 303);
  assert.match(logout.headers.getSetCookie()[0], /^__Host-urenavi-session=;.*Max-Age=0/);
});

test('owner-only Rakuten readiness reports configuration and closed release without secrets or upstream calls', async () => {
  let outbound = 0;
  const forbidden = async () => { outbound++; throw Error('no outbound calls'); };
  const app = personalWorker({ auth: async () => owner, providerFetch: forbidden, redisFetch: forbidden, usageFetch: forbidden });
  const read = async env => (await app.fetch(request('/api/personal-status'), { PERSONAL_ORIGIN: origin, ...env })).json();
  const empty = await read({});
  assert.deepEqual(empty.rakutenReadiness, {
    applicationIdConfigured:false, accessKeyConfigured:false, affiliateIdConfigured:false,
    affiliateOwnerMatched:false, originMatched:false, releaseApproved:false, reservationConfigured:false
  });
  const id = 'fixture-private-affiliate-id';
  const env = {
    URENAVI_FREE_RAKUTEN_APP_ID:'fixture-private-app-id',
    URENAVI_FREE_RAKUTEN_ACCESS_KEY:'fixture-private-access-key',
    URENAVI_FREE_RAKUTEN_AFFILIATE_ID:id,
    URENAVI_FREE_APPROVED_AFFILIATE_HASH:createHash('sha256').update(id).digest('hex'),
    URENAVI_FREE_RAKUTEN_ORIGIN:origin,
    URENAVI_FREE_REDIS_URL:'https://fixture.upstash.io', URENAVI_FREE_REDIS_TOKEN:'fixture-private-redis-token'
  };
  const configured = await read(env);
  assert.deepEqual(configured.rakutenReadiness, {
    applicationIdConfigured:true, accessKeyConfigured:true, affiliateIdConfigured:true,
    affiliateOwnerMatched:true, originMatched:true, releaseApproved:false, reservationConfigured:true
  });
  assert.equal((await read({...env, URENAVI_FREE_APPROVED_AFFILIATE_HASH:'wrong'})).rakutenReadiness.affiliateOwnerMatched,false);
  assert.equal((await read({...env, URENAVI_FREE_RAKUTEN_ORIGIN:'https://other.example'})).rakutenReadiness.originMatched,false);
  assert.doesNotMatch(JSON.stringify(configured), /fixture-private|upstash|[a-f0-9]{64}/);
  const anonymous = personalWorker({auth:async()=>null,providerFetch:forbidden});
  assert.equal((await anonymous.fetch(request('/api/personal-status'),{PERSONAL_ORIGIN:origin,...env})).status,401);
  assert.equal(outbound,0);
});

test('personal search uses the reserved adapter and isolates closed providers', async () => {
  const now = Math.floor(Date.now() / 1000);
  const grant = { unit: 'fixture-yahoo', start: now - 1, end: now + 120, remaining: 5 };
  const env = { PERSONAL_ORIGIN: origin, URENAVI_FREE_YAHOO_TERMS_CONFIRMED: 'true',
    URENAVI_FREE_YAHOO_APP_ID: 'fixture', URENAVI_FREE_REDIS_URL: 'https://fixture.upstash.io',
    URENAVI_FREE_REDIS_TOKEN: 'fixture', PERSONAL_UPSTASH_EMAIL: 'fixture@example.invalid', PERSONAL_UPSTASH_API_KEY: 'fixture-key' };
  const events = [];
  const reservationUnits = new Set();
  let usageCount = 601;
  let usageUnavailable = false;
  let reserveResult = 'send';
  let upstreamStatus = 200;
  const app = personalWorker({
    auth: async () => owner,
    catalogPolicy: { rakuten: { live: false }, yahoo: { live: true, grant } },
    usageFetch: async url => usageUnavailable ? new Response('', { status: 403 }) : Response.json(url.endsWith('/databases') ? [{ database_id: '96ad0856-03b1-4ee7-9666-e81abd0349e1', endpoint: 'fixture', type: 'free', state: 'active', auto_upgrade: false, db_request_limit: 500000 }] : { total_monthly_requests: usageCount }),
    redisFetch: async (_, options) => {
      assert.equal(options.redirect, 'manual');
      const args = JSON.parse(options.body);
      const label = args[1].includes('EXPIREAT') ? 'reserve' : 'settle';
      reservationUnits.add(args[3]);
      assert.equal(args.at(-1), 2);
      events.push(label);
      return Response.json({ result: label === 'reserve' ? reserveResult : 1 });
    },
    providerFetch: async (_, options) => {
      assert.equal(options.redirect, 'manual');
      events.push('provider');
      return Response.json({ hits: [{ code: 'shop_umbrella', name: '傘', price: 900,
        url: 'https://store.shopping.yahoo.co.jp/shop/umbrella.html' }] }, { status: upstreamStatus });
    }
  });
  const get = (path, site = 'same-origin', bindings = env) =>
    app.fetch(request(path, { headers: { 'Sec-Fetch-Site': site } }), bindings);
  const path = '/api/yahoo?mode=search&keyword=傘';
  assert.deepEqual(await (await get('/api/catalog?mode=capabilities')).json(), { rakuten: false, yahoo: true, rising: false });
  assert.equal((await get('/api/catalog?keyword=傘')).status, 503);
  assert.equal((await get(path, 'cross-site')).status, 403);
  assert.equal((await get(path, 'same-origin', { ...env, URENAVI_FREE_REDIS_TOKEN: '' })).status, 503);
  assert.equal((await get(path + '&keyword=靴')).status, 400);
  assert.deepEqual(events, []);
  usageUnavailable = true;
  assert.equal((await get(path)).status, 503);
  usageUnavailable = false;
  usageCount = 500000;
  assert.equal((await get(path)).status, 503);
  assert.deepEqual(events, []);
  usageCount = 601;
  assert.equal((await (await get(path)).json()).products.length, 1);
  assert.deepEqual(events.splice(0), ['reserve', 'provider', 'settle']);
  reserveResult = 'paced';
  assert.equal((await get(path)).status, 503);
  assert.deepEqual(events.splice(0), ['reserve']);
  reserveResult = 'send';
  upstreamStatus = 429;
  assert.equal((await get(path)).status, 503);
  assert.deepEqual(events.splice(0), ['reserve', 'provider']);
  reserveResult = 'stopped';
  for (const operation of [path, '/api/yahoo?mode=trend', '/api/yahoo?mode=detail&code=shop_umbrella']) {
    assert.equal((await get(operation)).status, 503);
  }
  assert.deepEqual(events, ['reserve', 'reserve', 'reserve']);
  assert.equal(reservationUnits.size, 1);
  assert.equal((await get('/api/personal-yahoo-probe')).status, 404);
});

test('owner Redis diagnostics use isolated reservation keys and never call Yahoo', async () => {
  const env = { PERSONAL_ORIGIN: origin, URENAVI_FREE_YAHOO_APP_ID: 'fixture',
    URENAVI_FREE_REDIS_URL: 'https://fixture.upstash.io', URENAVI_FREE_REDIS_TOKEN: 'fixture' };
  let authorized = false;
  let calls = 0;
  let scope;
  const app = personalWorker({
    auth: async () => authorized ? owner : null,
    providerFetch: () => assert.fail('Diagnostic must never call a provider'),
    redisFetch: async (_, options) => {
      const args = JSON.parse(options.body);
      assert.equal(args[0], 'EVAL');
      scope ??= args[3];
      assert.equal(args[3], scope);
      calls++;
      return Response.json({ result: calls === 1 ? 'send' : calls === 2 ? 1 : 'stopped' });
    }
  });
  const run = options => app.fetch(request('/api/personal-redis-check', options), env);
  const form = { method: 'POST', headers: { Origin: origin } };
  assert.equal((await run(form)).status, 401);
  authorized = true;
  const page = await run();
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('Referrer-Policy'), 'same-origin');
  assert.equal((await run({ method: 'POST', headers: { Origin: 'https://example.com' } })).status, 403);
  assert.equal(calls, 0);
  assert.deepEqual(await (await run(form)).json(), { yahooConfigured: true, reservation: 'completed', redisStatus: 200 });
  assert.deepEqual(await (await run(form)).json(), { yahooConfigured: true, reservation: 'closed', redisStatus: 200 });
  assert.equal(calls, 3);
});

test('fixture uses both existing provider adapters and disabled runtime never calls a product API', async () => {
  assert.equal((await fixtureCatalog('rakuten', { mode: 'ranking' })).products.length, 3);
  assert.equal((await fixtureCatalog('yahoo', { mode: 'trend' })).products.length, 3);
  assert.equal((await fixtureCatalog('yahoo', { mode: 'detail', code: 'fixture_umbrella' })).products.length, 1);
  assert.equal((await fixtureCatalog('rakuten', { mode: 'search', keyword: '傘', maxPrice: '2000' })).products.length, 0);
  const app = personalWorker({ auth: async () => owner });
  for (const path of ['/api/catalog?keyword=傘', '/api/yahoo?keyword=傘']) {
    assert.equal((await app.fetch(request(path), { PERSONAL_ORIGIN: origin, PERSONAL_LIVE: 'true' })).status, 503);
    assert.equal((await app.fetch(request(path), { PERSONAL_ORIGIN: origin, PERSONAL_FIXTURES: 'true' })).status, 200);
  }
  const target = 'https://item.rakuten.co.jp/fixture/umbrella/';
  const affiliate = 'https://hb.afl.rakuten.co.jp/hgc/demo/?pc=' + encodeURIComponent(target);
  function verify(body, caller = origin) {
    return app.fetch(request('/api/personal-link', { method: 'POST',
      headers: { Origin: caller, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    { PERSONAL_ORIGIN: origin });
  }
  const linkInput = { source: 'rakuten', target, affiliate };
  assert.deepEqual(await (await verify(linkInput)).json(), { link: affiliate });
  assert.equal((await verify({ ...linkInput, target: target.replace('umbrella', 'other') })).status, 400);
  assert.equal((await verify({ ...linkInput, affiliate: affiliate + '&m=https://example.com' })).status, 400);
  assert.equal((await verify({ ...linkInput, source: 'yahoo' })).status, 400);
  assert.equal((await verify(linkInput, 'https://example.com')).status, 403);
  const page = await app.fetch(request('/'), { PERSONAL_ORIGIN: origin, ASSETS: {
    fetch: async () => new Response(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'))
  } });
  const html = await page.text();
  assert.match(html, /personal-section/);
  assert.doesNotMatch(html, /id="personal-provider"/);
  assert.match(html, /id="keyword"/);
  assert.match(html, /利用できる通販サイトを自動検索します/);
  assert.match(html, /id="personal-today"/);
  assert.match(html, /data-mode="ranking" data-provider="rakuten" disabled/);
  assert.doesNotMatch(html, /data-mode="(?:trend|realtime|rising)"/);
  for (const id of ['popular-ranking','commission-ranking','favorites','themes']) {
    assert.ok(html.includes('id="'+id+'"'),id);
  }
  assert.match(html, /https:\/\/ranking\.rakuten\.co\.jp\//);
  assert.equal(page.headers.get('cache-control'), 'no-store');
});

test('server resolves fixture provenance, grants generation separately from copy and leaves real originals closed', async () => {
  let signedIn = true;
  const app = personalWorker({ auth: async () => signedIn ? owner : null });
  function execute(body, fixtures = 'true') {
    return app.fetch(request('/api/personal-copy', { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    { PERSONAL_ORIGIN: origin, PERSONAL_FIXTURES: fixtures });
  }
  const a = { input: 'A', provider: 'rakuten', fixtureRef: 'rakuten:copy-organizer', channel: 'room' };
  const allowed = await (await execute(a)).json();
  assert.match(allowed.text, /^PR\n/);
  const other = await (await execute({ ...a, provider: 'yahoo', fixtureRef: 'yahoo:copy-organizer' })).json();
  assert.ok(other.original);
  assert.equal(other.text, null);
  const source = resolveCopySource(a, { PERSONAL_FIXTURES: 'true' });
  assert.deepEqual(source.permissions, {
    analysis: true, generation: true, cache: false, storage: false, externalAi: false, social: true
  });
  for (const key of ['analysis', 'generation']) {
    assert.equal(copyResult(a, { ...source, permissions: { ...source.permissions, [key]: false } }), null);
  }
  assert.equal((await execute(a, 'false')).status, 400);
  assert.equal((await execute({ ...a, provider: 'yahoo' })).status, 400);
  assert.equal((await execute({ ...a, title: '任意の原文' })).status, 400);
  assert.equal((await execute({ ...a, input: 'B', confirmed: true, title: '収納ボックス', fact: '任意の原文' })).status, 400);

  const b = { input: 'B', provider: 'rakuten', confirmed: true, title: '収納ボックス',
    fact: '商品説明 収納ボックスの特徴 1）外寸50cm 2）5面から取り出せるので大きな荷物を取り出しやすい。' };
  for (const channel of ['room', 'threads', 'instagram']) {
    const input = { ...b, channel };
    const draft = await (await execute(input)).json();
    const edited = draft.original.replace('ので、', 'ので').replace('やすい。', 'やすいです。');
    const approved = await (await execute({ ...input, edited })).json();
    assert.match(approved.text, /^PR\n/);
    const copy = { ...input, edited, action: 'copy', reviewKey: approved.reviewKey };
    assert.equal((await execute(copy)).status, 200);
    assert.equal((await execute({ ...copy, reviewKey: null })).status, 409);
    assert.equal((await execute({ ...copy, channel: channel === 'room' ? 'instagram' : 'room' })).status, 409);
    assert.equal((await execute({ ...copy, edited: edited.replace('5面', '6面') })).status, 409);
    assert.equal((await execute({ ...copy, edited: edited.replace('取り出せる', '取り出せない') })).status, 409);
    assert.equal((await execute({ ...copy, edited: edited.replace('やすいです。', 'やすい。') })).status, 409);
    assert.equal((await execute({ ...copy, edited: '絶対に売れます' })).status, 409);
    assert.equal((await execute({ ...copy, channel: 'invalid' })).status, 409);
    signedIn = false;
    assert.equal((await execute(copy)).status, 401);
    signedIn = true;
  }
});

test('reservation missing or unknown never sends or retries and holds the quota unit', async () => {
  const now = 1796600000000;
  const grant = { start: now / 1000 - 1, end: now / 1000 + 60, now,
    remaining: 4, unit: 'fixture', operation: 'search normalized' };
  let sent = 0;
  const send = async () => { sent++; throw new Error('provider 429'); };
  assert.equal((await withReservation({ ...grant, command: async () => { throw new Error(); }, send })).state, 'closed');
  assert.equal(sent, 0);
  let locked = false;
  const command = async () => {
    if (locked) return 'stopped';
    locked = true;
    return 'send';
  };
  assert.equal((await withReservation({ ...grant, command, send })).state, 'unconfirmed');
  assert.equal((await withReservation({ ...grant, operation: 'second', command, send })).state, 'closed');
  assert.equal(sent, 1);
});

function fixtureDb() {
  const sql = new DatabaseSync(':memory:');
  for (const name of ['0001_ledger.sql', '0002_operation_rejections.sql']) {
    sql.exec(readFileSync(new URL('../personal-migrations/' + name, import.meta.url), 'utf8'));
  }
  return { sql, async batch(statements) {
    sql.exec('BEGIN');
    try {
      for (const statement of statements) statement.run();
      sql.exec('COMMIT');
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  }, prepare(text) {
    return { bind(...args) {
      const stmt = sql.prepare(text);
      return {
        run() { return { meta: stmt.run(...args) }; },
        async first() { return stmt.get(...args); },
        async all() { return { results: stmt.all(...args) }; }
      };
    } };
  } };
}

test('selected fixture passes only the server reference for that provider to input A', async () => {
  const env = { PERSONAL_ORIGIN: origin, PERSONAL_FIXTURES: 'true' };
  const app = personalWorker({ auth: async () => owner });
  function review(body, bindings = env) {
    return app.fetch(request('/api/personal-copy', { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), bindings);
  }
  for (const [provider, route] of [['rakuten', 'catalog'], ['yahoo', 'yahoo']]) {
    const data = await (await app.fetch(request('/api/' + route + '?keyword=収納ボックス'), env)).json();
    const source = data.products.find(product => product.title === '収納ボックス');
    assert.equal(source.copyFixtureRef, provider + ':copy-organizer');
    const body = { provider, fixtureRef: source.copyFixtureRef, input: 'A', channel: 'threads' };
    const result = await (await review(body)).json();
    assert.equal(result.input, 'A');
    assert.equal(result.draftState, 'generated');
    assert.equal(Boolean(result.text), provider === 'rakuten');
    assert.equal((await review(body, { ...env, PERSONAL_FIXTURES: 'false' })).status, 400);
    const different = provider === 'rakuten' ? 'yahoo' : 'rakuten';
    assert.equal((await review({ ...body, provider: different })).status, 400);
  }
});

test('Yahoo link verification is shared with the ledger and keys duplicates to the product', async () => {
  const epoch = randomUUID();
  const env = { PERSONAL_ORIGIN: origin, PERSONAL_DB: fixtureDb(), PERSONAL_LEDGER_EPOCH: epoch,
    PERSONAL_LEDGER_WRITES: 'true', PERSONAL_YAHOO_VALUECOMMERCE_APPROVED:'true', PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL:'instagram', PERSONAL_YAHOO_VALUECOMMERCE_SID: '12345', PERSONAL_YAHOO_VALUECOMMERCE_PID: '98765' };
  const app = personalWorker({ auth: async () => owner });
  const target = 'https://store.shopping.yahoo.co.jp/test/test-item.html';
  const affiliate = 'https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=12345&pid=98765&vc_url=' +
    encodeURIComponent(target);
  const body = { source: 'yahoo', channel:'instagram', target, affiliate };
  async function post(route, payload, bindings = env) {
    return app.fetch(request(route, { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }), bindings);
  }
  const match = '/api/personal-link';
  const endpoint = '/api/personal-ledger';
  assert.equal((await post(match, body)).status, 200);
  assert.equal((await post(match, body, { ...env, PERSONAL_YAHOO_VALUECOMMERCE_SID: '' })).status, 400);
  for (const invalid of [affiliate.replace('pid=98765', 'pid=98766'), affiliate + '&sid=12345',
    affiliate + '%3Fredirect%3Dhttps%3A%2F%2Fexample.com',
    affiliate.replace('test-item', 'other-item'), 'https://example.com/short', target]) {
    assert.equal((await post(match, { ...body, affiliate: invalid })).status, 400);
  }
  const prepare = { ...body, action: 'prepare', epoch, title: '模擬商品',
    channel: 'instagram', operationId: randomUUID() };
  assert.equal((await post(match, {...body, channel:'threads'})).status,400);
  assert.equal((await post(match, body, {...env, PERSONAL_YAHOO_VALUECOMMERCE_APPROVED:'false'})).status,400);
  const short = { ...prepare, channel:'threads', affiliate:'https://yahoo.jp/AbCd12?openExternalBrowser=1', operationId:randomUUID() };
  assert.equal((await post(match, { ...body, channel:'threads', affiliate:short.affiliate })).status,400);
  assert.notEqual((await post(endpoint, short)).status,201);
  const first = await post(endpoint, prepare);
  assert.equal(first.status, 201);
  const saved = await first.json();
  const receipt = await app.fetch(request(endpoint + '?' + new URLSearchParams({ operation: prepare.operationId, epoch })), env);
  assert.equal((await receipt.json()).postId, saved.postId);
  const repeated = await post(endpoint, { ...prepare, operationId: randomUUID(), target: target + '?sc_i=demo' });
  assert.equal((await repeated.json()).reason, 'duplicate_initial');
  assert.equal((await post(endpoint, { action: 'posted', epoch, postId: saved.postId })).status, 200);
  const reintro = { ...prepare, reintroOf: saved.postId, reintroConfirmed: true };
  assert.equal((await post(endpoint, { ...reintro, operationId: randomUUID() })).status, 201);
  const otherTarget = target.replace('test-item', 'other-item');
  const otherLink = affiliate.replace('test-item', 'other-item');
  assert.equal((await post(endpoint, { ...reintro, target: otherTarget, affiliate: otherLink,
    operationId: randomUUID() })).status, 409);
  assert.equal((await post(endpoint, { action: 'results', epoch, provider: 'yahoo', period: '2026-12', count: 1, amount: 250 })).status, 200);
  const history = await (await app.fetch(request(endpoint), env)).json();
  assert.equal(history.posts.length, 2);
  assert.equal(history.results[0].confirmed_amount, 250);
});

test('Yahoo search requests and accepts ValueCommerce referrals only for approved credentials', async () => {
  const env = { URENAVI_FREE_YAHOO_TERMS_CONFIRMED: 'true', URENAVI_FREE_YAHOO_APP_ID: 'fixture',
    PERSONAL_YAHOO_VALUECOMMERCE_SID: '12345', PERSONAL_YAHOO_VALUECOMMERCE_PID: '98765' };
  const target = 'https://store.shopping.yahoo.co.jp/shop/umbrella.html';
  const url = 'https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=12345&pid=98765&vc_url=' + encodeURIComponent(target);
  const now = Math.floor(Date.now() / 1000);
  const grant = { unit: 'fixture-yahoo', start: now - 1, end: now + 120, remaining: 5 };
  const policy = { yahoo: { live: true } };
  let sent;
  const run = (bindings, returnedUrl) => reservedCatalog('yahoo', { keyword: '折りたたみ傘' }, bindings, grant,
    async script => script.includes('EXPIREAT') ? 'send' : 1, async requestUrl => {
      sent = requestUrl;
      return Response.json({ hits: [{ code: 'shop_umbrella', name: '折りたたみ傘', price: 900, url: returnedUrl }] });
    }, policy);
  assert.equal((await run(env, target)).result.products[0].affiliateUrl, null);
  assert.equal(sent.searchParams.has('affiliate_id'), false);
  const approved = { ...env, PERSONAL_YAHOO_VALUECOMMERCE_APPROVED: 'true', PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL:'instagram' };
  assert.equal(yahooReferrals({...approved, PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL:"threads"}), null);
  assert.equal((await run(approved, url)).result.products[0].affiliateUrl, url);
  assert.equal(sent.searchParams.get('affiliate_type'), 'vc');
  assert.equal(sent.searchParams.get('affiliate_id'), yahooReferrals(approved).id);
  assert.notEqual(yahooReferrals(approved).resolve(url)?.target, undefined);
  assert.equal(yahooReferrals(approved).resolve(url.replace('pid=98765', 'pid=98766')), null);
});

test('personal ledger separates fixture writes and preserves the identified legacy test row', async () => {
  const epoch = randomUUID();
  const env = { PERSONAL_ORIGIN: origin, PERSONAL_DB: fixtureDb(), PERSONAL_LEDGER_EPOCH: epoch, PERSONAL_LEDGER_WRITES: 'true' };
  const legacyId = 'b1637a59-427e-4763-8f65-457b863a3368';
  const legacyOperation = randomUUID();
  const insert = env.PERSONAL_DB.sql.prepare(`INSERT INTO posts
    (post_id,owner_id,operation_id,fingerprint,source,title,channel,operation_epoch)
    VALUES (?,?,?,?,?,?,?,?)`);
  insert.run(legacyId, owner, legacyOperation, 'a'.repeat(64), 'rakuten', '動作確認テスト', 'room', epoch);
  insert.run(randomUUID(), owner, randomUUID(), 'a'.repeat(64), 'rakuten', '動作確認テスト', 'room', epoch);
  const app = personalWorker({ auth: async () => owner });
  const get = async (bindings, query = '') => (await app.fetch(request('/api/personal-ledger' + query), bindings)).json();
  const send = (bindings, body) => app.fetch(request('/api/personal-ledger', { method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ epoch, ...body }) }), bindings);
  const fixture = { ...env, PERSONAL_FIXTURES: 'true' };
  const normal = await get(env);
  assert.equal(normal.posts.length, 1);
  assert.notEqual(normal.posts[0].post_id, legacyId);
  assert.equal((await get(env, '?' + new URLSearchParams({ operation: legacyOperation, epoch }))).reason, 'fixture_archived');
  assert.equal((await send(env, { action: 'posted', postId: legacyId })).status, 409);
  assert.equal(env.PERSONAL_DB.sql.prepare('SELECT state FROM posts WHERE post_id = ?').get(legacyId).state, 'prepared');
  assert.equal((await get(fixture)).posts.length, 0);
  const body = { action: 'prepare', source: 'yahoo', channel: 'threads', title: '収納用品', operationId: randomUUID() };
  assert.equal((await send(fixture, { ...body, itemKey: 'yahoo/fixture_organizer' })).status, 201);
  assert.equal((await get(fixture)).posts.length, 1);
  const target = 'https://store.shopping.yahoo.co.jp/test/item.html';
  assert.equal((await send(env, { ...body, target })).status, 201);
  const duplicate = await send(env, { ...body, target: target + '?tracking=demo', operationId: randomUUID() });
  assert.equal((await duplicate.json()).reason, 'duplicate_initial');
  assert.equal((await get(env)).posts.length, 2);
});

test('SQLite replays only the same operation, prevents initial duplicates and safely rejects a stale restored ID', async () => {
  const db = fixtureDb();
  const originalEpoch = randomUUID();
  const env = { PERSONAL_DB: db, PERSONAL_LEDGER_EPOCH: originalEpoch, PERSONAL_LEDGER_WRITES: 'true' };
  const location = new URL(origin + '/api/personal-ledger');
  const save = (body, who = owner) => ledger({ method: 'POST' }, env, who, body, location, { fixtureKeys: true });
  const body = { action: 'prepare', source: 'rakuten', channel: 'room', title: '収納ボックス',
    itemKey: 'fixture:organizer', operationId: randomUUID(), epoch: originalEpoch };
  const first = await save(body);
  assert.equal(first.status, 201);
  assert.equal((await save(body)).data.postId, first.data.postId);
  assert.equal((await save({ ...body, title: '違う' })).status, 409);
  const duplicateId = randomUUID();
  assert.equal((await save({ ...body, operationId: duplicateId })).data.reason, 'duplicate_initial');
  const invalidId = randomUUID();
  assert.equal((await save({ ...body, operationId: invalidId, title: '' })).data.reason, 'invalid_input');
  async function lookup(id, who = owner) {
    location.search = new URLSearchParams({ operation: id, epoch: originalEpoch });
    return ledger({ method: 'GET' }, env, who, undefined, location, { fixtureKeys: true });
  }
  assert.equal((await lookup(duplicateId)).data.outcome, 'rejected');
  assert.equal((await lookup(duplicateId, 'another-owner')).status, 404);
  assert.equal((await lookup(invalidId)).data.reason, 'invalid_input');
  assert.equal((await save({ ...body, operationId: invalidId, channel: 'instagram' })).data.outcome, 'rejected');
  assert.equal((await lookup(body.operationId)).data.outcome, 'saved');
  assert.equal((await lookup(randomUUID())).data.outcome, 'unknown');
  location.search = new URLSearchParams({ operation: body.operationId, epoch: randomUUID() });
  assert.equal((await ledger({ method: 'GET' }, env, owner, undefined, location, { fixtureKeys: true })).data.outcome, 'unknown');
  location.search = '';
  assert.equal((await save({ ...body, action: 'posted', postId: first.data.postId })).status, 200);
  const next = { ...body, operationId: randomUUID(), reintroOf: first.data.postId, reintroConfirmed: true };
  assert.equal((await save(next, 'another-owner')).status, 409);
  assert.equal((await save({ ...next, channel: 'threads' })).status, 409);
  assert.equal((await save(next)).status, 409);
  assert.equal((await save({ ...next, operationId: randomUUID() })).status, 201);
  env.PERSONAL_DB = fixtureDb();
  env.PERSONAL_LEDGER_EPOCH = randomUUID();
  location.search = new URLSearchParams({ operation: body.operationId, epoch: originalEpoch });
  const stale = await ledger({ method: 'GET' }, env, owner, undefined, location, { fixtureKeys: true });
  assert.equal(stale.data.state, 'unconfirmed');
  assert.equal(stale.data.reason, 'ledger_epoch_changed');
  assert.equal((await save(body)).status, 409);
  assert.equal(env.PERSONAL_DB.sql.prepare('SELECT COUNT(*) AS n FROM posts').get().n, 0);
});

test('isolated backup round-trip retains idempotency and confirmed amounts', async () => {
  const { restoreSnapshot } = await import('../personal/restore.mjs');
  const source = fixtureDb();
  const epoch = randomUUID();
  const env = { PERSONAL_DB: source, PERSONAL_LEDGER_EPOCH: epoch, PERSONAL_LEDGER_WRITES: 'true' };
  const url = new URL(origin + '/api/personal-ledger');
  const operationId = randomUUID();
  const body = { action: 'prepare', source: 'rakuten', title: '本人確認済み', operationId, channel: 'room', epoch };
  const saved = await ledger({ method: 'POST' }, env, owner, body, url);
  await ledger({ method: 'POST' }, env, owner, { action: 'results', provider: 'rakuten',
    period: '2026-12', amount: 150, count: 1, epoch }, url);
  const invalidId = randomUUID();
  await ledger({ method: 'POST' }, env, owner, { ...body, operationId: invalidId, title: '' }, url);
  const exported = await ledger({ method: 'GET' }, env, owner, undefined, url);
  const target = fixtureDb();
  const normalPrepare = target.prepare;
  target.prepare = text => {
    if (text.startsWith('SELECT (SELECT')) return { first: async () => target.sql.prepare(text).get() };
    return { bind: (...args) => ({ text, args }) };
  };
  target.batch = async statements => {
    target.sql.exec('BEGIN');
    try {
      for (const { text, args } of statements) target.sql.prepare(text).run(...args);
      target.sql.exec('COMMIT');
    } catch (error) {
      target.sql.exec('ROLLBACK');
      throw error;
    }
  };
  await assert.rejects(restoreSnapshot(target, exported.data, 'wrong-owner'), /Invalid/);
  assert.deepEqual(await restoreSnapshot(target, exported.data, owner), { posts: 1, results: 1 });
  assert.equal(target.sql.prepare('SELECT post_id FROM posts').get().post_id, saved.data.postId);
  assert.equal(target.sql.prepare('SELECT confirmed_amount FROM results').get().confirmed_amount, 150);
  assert.equal(target.sql.prepare('SELECT operation_epoch FROM posts').get().operation_epoch, epoch);
  assert.equal(target.sql.prepare('SELECT operation_id FROM operation_rejections').get().operation_id, invalidId);
  await assert.rejects(restoreSnapshot(target, exported.data, owner), /empty/);
  target.prepare = normalPrepare;
  const restored = { ...env, PERSONAL_DB: target, PERSONAL_LEDGER_EPOCH: randomUUID() };
  async function lookup(generation, operation) {
    url.search = new URLSearchParams({ operation, epoch: generation });
    return ledger({ method: 'GET' }, restored, owner, undefined, url);
  }
  assert.equal((await lookup(epoch, operationId)).data.postId, saved.data.postId);
  assert.equal((await lookup(epoch, invalidId)).data.outcome, 'rejected');
  assert.equal((await lookup(restored.PERSONAL_LEDGER_EPOCH, operationId)).data.outcome, 'unknown');
  assert.equal((await ledger({ method: 'POST' }, restored, owner, body, url)).data.reason, 'ledger_epoch_changed');
});

test('pending operation outlives a draft and cannot move to a new epoch or another owner', () => {
  const data = new Map();
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key) };
  let now = 10;
  const operationId = randomUUID(), epoch = randomUUID(), reintroOf = randomUUID();
  let current = personalStorage(storage, owner, () => now);
  current.saveDraft({ title: '収納ボックス', reintroOf });
  assert.equal(current.begin(operationId, epoch), true);
  current = personalStorage(storage, owner, () => now);
  assert.equal(current.loadDraft().reintroOf, reintroOf);
  now += 86400001;
  assert.deepEqual(current.loadDraft(), {});
  assert.deepEqual(current.pending(), { operationId, epoch });
  assert.equal(personalStorage(storage, 'another-owner', () => now).pending(), null);
  assert.equal(current.finish(current.pending(), { outcome: 'unknown' }), false);
  assert.equal(current.finish(current.pending(), { operationId, epoch: randomUUID(), outcome: 'saved' }), false);
  assert.equal(current.begin(randomUUID(), randomUUID()), false);
  assert.equal(current.finish(current.pending(), { operationId, epoch, outcome: 'rejected' }), true);
  assert.equal(current.pending(), null);
  const legacy = randomUUID();
  storage.setItem('urenavi-personal-draft:' + owner, JSON.stringify({ operationId: legacy, expires: now - 1 }));
  assert.deepEqual(current.loadDraft(), {});
  assert.deepEqual(current.pending(), { operationId: legacy, epoch: null });
});


test('reserved product adapter stays closed in production and requires successful reservation before simulated upstream', async () => {
  const now = Date.now();
  const grant = { unit: 'test-yahoo', start: Math.floor(now / 1000) - 1, end: Math.floor(now / 1000) + 60, remaining: 2, now };
  const env = { URENAVI_FREE_YAHOO_TERMS_CONFIRMED: 'true', URENAVI_FREE_YAHOO_APP_ID: 'fixture' };
  const params = { mode: 'search', keyword: '収納' };
  let sends = 0;
  const upstream = async () => { sends++; return Response.json({ hits: [] }); };
  const policy = { yahoo: { live: true } };
  assert.equal((await reservedCatalog('yahoo', params, env, grant, async () => 'send', upstream)).state, 'closed');
  assert.equal((await reservedCatalog('yahoo', params, env, grant, async () => { throw new Error('unavailable'); }, upstream, policy)).state, 'closed');
  assert.equal(sends, 0);
  let calls = 0;
  const result = await reservedCatalog('yahoo', params, env, grant, async () => ++calls === 1 ? 'send' : 1, upstream, policy);
  assert.equal(result.state, 'completed');
  assert.equal(sends, 1);
  assert.equal(calls, 2);
});


test('owner usage observation matches Redis endpoint and rejects uncertain or paid plans', async () => {
  const env = { PERSONAL_ORIGIN: origin, PERSONAL_UPSTASH_EMAIL: 'fixture@example.invalid', PERSONAL_UPSTASH_API_KEY: 'fixture-key', URENAVI_FREE_REDIS_URL: 'https://fixture.upstash.io' };
  const id = '96ad0856-03b1-4ee7-9666-e81abd0349e1';
  const db = { database_id: id, endpoint: 'fixture', type: 'free', database_type: 'free', state: 'active', auto_upgrade: false, db_request_limit: 500000 };
  let calls = 0;
  const send = async (url, options) => {
    calls++;
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, 'Basic ' + btoa('fixture@example.invalid:fixture-key'));
    assert.ok(url.startsWith('https://api.upstash.com/v2/redis/'));
    return Response.json(url.endsWith('/databases') ? [db] : { total_monthly_requests: 123 });
  };
  const observed = await personalUsage(env, send);
  assert.equal(observed.state, 'observed');
  assert.equal(observed.monthlyRequests, 123);
  assert.equal(observed.reportedLimit, 500000);
  assert.equal(calls, 2);
  assert.equal((await personalUsage({ ...env, PERSONAL_UPSTASH_EMAIL: undefined }, send)).state, 'configuration_required');
  assert.equal(calls, 2);
  assert.equal((await personalUsage(env, async () => Response.json([{ ...db, type: 'payg' }]))).state, 'plan_unconfirmed');
  assert.equal((await personalUsage(env, async () => Response.json([{ ...db, endpoint: 'other' }]))).state, 'unconfirmed');
  assert.equal((await personalUsage(env, async () => new Response('', { status: 403 }))).state, 'unconfirmed');
  const app = personalWorker({ auth: async () => null, usageFetch: send });
  assert.equal((await app.fetch(request('/api/personal-usage'), env)).status, 401);
  assert.equal(calls, 2);
});

test('Independent product notes bind copy to exact listing, channel and reviewed words', async () => {
  const app = personalWorker({auth: async () => owner});
  const post = async (body, fixture = 'false') => app.fetch(request('/api/personal-copy', {
    method:'POST', headers:{Origin:origin,'Content-Type':'application/json'}, body:JSON.stringify(body)
  }), {PERSONAL_ORIGIN:origin, PERSONAL_FIXTURES:fixture});
  for (const [path, ml] of [['apworld/jnl-s350',350],['irodorikukan/jnl504',500],['joylight/m7269614',500],['joylight/m7269620',600],
    ['w-w-m/jnl-s750',750],['livingut/481144',1000]]) {
    const body = {input:'C', provider:'yahoo', channel:'instagram', target:'https://store.shopping.yahoo.co.jp/'+path+'.html'};
    const draft = await (await post(body)).json();
    assert.ok(draft.text, path);
    const direct = {...body, channel:'threads'};
    const pr = await (await post(direct)).json();
    assert.equal(pr.text,'PR\n\n'+draft.original+'\n\n▼Yahoo!ショッピングで見る');
    assert.match(pr.text, /本体もフタもパッキンも、全部食洗機OK。/);
    assert.doesNotMatch(pr.text, /うれしい仕様です|商品ページはYahoo/);
    assert.equal(new URL(threadsIntent(pr.text, 'threads', false)).searchParams.get('text'), pr.text);
    if (ml === 500) assert.match(pr.text, /お弁当箱.*\n水筒だけ手洗い[\s\S]*ボトル用のスポンジ/);
    assert.equal((await post({...direct,action:'copy',edited:pr.original,reviewKey:pr.reviewKey})).status,200);
    assert.equal((await post({...direct,action:'copy',edited:pr.original,reviewKey:draft.reviewKey})).status,409);
    assert.ok(draft.text.includes('JNL-S'+ml+'（'+ml+'mL）'));
    const copy = {...body, action:'copy', edited:draft.original, reviewKey:draft.reviewKey};
    assert.equal((await post(copy)).status,200);
    for (const invalid of [{target:body.target+'?x'}, {provider:'rakuten'}, {fact:'unknown'}, {title:'fake'},
      {target:'https://store.shopping.yahoo.co.jp/takuhaibin/m7257332.html'},
      {channel:'threads'}, {channel:'room'}, {edited:draft.original+'安い'}]) {
      assert.equal((await post({...copy,...invalid})).status,409);
    }
    assert.equal((await post(body,'true')).status,400);
  }
});

test('Threads intent passes only reviewed text as one parameter and excludes links and fixtures', () => {
  const text = 'PR\n水筒 & お弁当 #便利 + 100%\n商品ページはYahoo!ショッピングへ';
  const url = new URL(threadsIntent(text, 'threads', false));
  assert.equal(url.origin + url.pathname, 'https://www.threads.com/intent/post');
  assert.deepEqual([...url.searchParams], [['text', text]]);
  assert.equal(url.hash, '');
  for (const invalid of [null, '', '未審査', text+'https://example.com', text+'yahoo.jp/example', 'PR\n'+'あ'.repeat(498)]) {
    assert.equal(threadsIntent(invalid, 'threads', false), null);
  }
  for (const medium of ['room','instagram']) assert.equal(threadsIntent(text,medium,false),null);
  for (const fixture of [true, undefined]) assert.equal(threadsIntent(text,'threads',fixture),null);
});


test('direct Yahoo Threads posts can be reintroduced from independent verified targets without storing a short link',async()=>{
  const epoch=randomUUID();
  const env={PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',PERSONAL_DB:fixtureDb(),PERSONAL_LEDGER_EPOCH:epoch,PERSONAL_LEDGER_WRITES:'true'};
  const app=personalWorker({auth:async()=>owner});
  const endpoint='/api/personal-ledger';
  const send=(data)=>app.fetch(request(endpoint,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)}),env);
  const prepare={action:'prepare',epoch,operationId:randomUUID(),source:'yahoo',channel:'threads',
    title:'サーモス 真空断熱ケータイマグ JNL-S500',target:'https://store.shopping.yahoo.co.jp/irodorikukan/jnl504.html'};
  const first=await send(prepare);
  assert.equal(first.status,201);
  const saved=await first.json();
  assert.equal((await send({action:'posted',epoch,postId:saved.postId})).status,200);
  const history=await (await app.fetch(request(endpoint),env)).json();
  assert.equal(history.posts[0].target_url,null);
  assert.equal(history.posts[0].independent_target,prepare.target);
  assert.equal(history.posts[0].independent_title,prepare.title);
  assert.equal((await send({...prepare,operationId:randomUUID(),reintroOf:saved.postId,reintroConfirmed:true})).status,201);
  assert.equal((await send({...prepare,operationId:randomUUID(),reintroOf:saved.postId,reintroConfirmed:true,target:'https://store.shopping.yahoo.co.jp/irodorikukan/other.html'})).status,409);
  assert.equal((await send({...prepare,operationId:randomUUID()})).status,409);
});

test('Rakuten API-signed links stay bound to owner and exact item in posting ledger', async () => {
  const {rakutenLinkProof}=await import('../personal/rakuten-link.mjs');
  const epoch=randomUUID();
  const env={PERSONAL_ORIGIN:origin,PERSONAL_DB:fixtureDb(),PERSONAL_LEDGER_EPOCH:epoch,
    PERSONAL_LEDGER_WRITES:'true',PERSONAL_FIXTURES:'false',PERSONAL_GITHUB_CLIENT_SECRET:'test-secret'};
  const app=personalWorker({auth:async()=>owner});
  const target='https://item.rakuten.co.jp/test/slug/';
  const affiliate='https://hb.afl.rakuten.co.jp/hgc/fixture/?pc='+encodeURIComponent(target)+'&m='+encodeURIComponent('http://m.rakuten.co.jp/test/i/12345678/');
  const proof=rakutenLinkProof({source:'rakuten',productUrl:target,affiliateUrl:affiliate,code:'test:12345678'},env,owner);
  assert.ok(proof);
  const body={source:'rakuten',channel:'threads',target,affiliate,rakutenLinkProof:proof};
  async function post(route,payload) {
    return app.fetch(request(route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);
  }
  assert.equal((await post('/api/personal-link',body)).status,200);
  assert.equal((await post('/api/personal-link',{...body,rakutenLinkProof:{...proof,code:'test:12345679'}})).status,400);
  const prepare={...body,action:'prepare',epoch,title:'確認済み水筒',operationId:randomUUID()};
  assert.equal((await post('/api/personal-ledger',prepare)).status,201);
  assert.equal((await (await post('/api/personal-ledger',{...prepare,operationId:randomUUID()})).json()).reason,'duplicate_initial');
  const failed=await post('/api/personal-ledger',{...prepare,operationId:randomUUID(),rakutenLinkProof:null});
  assert.notEqual(failed.status,201);
  const history=await (await app.fetch(request('/api/personal-ledger'),env)).json();
  assert.equal(history.posts.length,1);
  assert.equal(history.posts[0].target_url,affiliate);
  assert.match(history.posts[0].item_key,/^rakuten-link:/);
});

test('personal Rakuten release is enabled only by complete owner configuration and uses one reserved, paced request', async () => {
  const id='fixture-affiliate';
  const env={PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',PERSONAL_RAKUTEN_SEARCH_ENABLED:'true',
    URENAVI_FREE_RAKUTEN_APP_ID:'fixture-app',URENAVI_FREE_RAKUTEN_ACCESS_KEY:'fixture-access',
    URENAVI_FREE_RAKUTEN_AFFILIATE_ID:id,URENAVI_FREE_APPROVED_AFFILIATE_HASH:createHash('sha256').update(id).digest('hex'),
    URENAVI_FREE_RAKUTEN_ORIGIN:origin,URENAVI_FREE_REDIS_URL:'https://fixture.upstash.io',
    URENAVI_FREE_REDIS_TOKEN:'fixture',PERSONAL_UPSTASH_EMAIL:'fixture@example.invalid',PERSONAL_UPSTASH_API_KEY:'fixture-key'};
  const events=[]; let reserved=false;
  const app=personalWorker({auth:async()=>owner,usageFetch:async url=>Response.json(url.endsWith('/databases')?
    [{database_id:'96ad0856-03b1-4ee7-9666-e81abd0349e1',endpoint:'fixture',type:'free',state:'active',auto_upgrade:false,db_request_limit:500000}]:
    {total_monthly_requests:100}),redisFetch:async(_,options)=>{
      const args=JSON.parse(options.body);
      assert.equal(args.at(-1),1);
      if(args[1].includes('EXPIREAT')) {
        events.push('reserve'); if(reserved)return Response.json({result:'stopped'});
        reserved=true;return Response.json({result:'send'});
      }
      events.push('settle');return Response.json({result:1});
    },providerFetch:async(url,init)=>{
      events.push('rakuten');assert.equal(url.hostname,'openapi.rakuten.co.jp');
      assert.equal(init.headers.Origin,origin);assert.equal(init.headers.accessKey,'fixture-access');
      return Response.json({Items:[{itemCode:'shop:123',itemName:'水筒 AB-123',itemPrice:3000,itemUrl:'https://item.rakuten.co.jp/shop/product/',reviewAverage:4.5,reviewCount:120}]});
    }});
  const capabilities=async bindings=>(await (await app.fetch(request('/api/catalog?mode=capabilities'),bindings)).json()).rakuten;
  assert.equal(await capabilities(env),true);
  for(const mismatch of [{PERSONAL_RAKUTEN_SEARCH_ENABLED:'false'},{URENAVI_FREE_RAKUTEN_ACCESS_KEY:''},{URENAVI_FREE_APPROVED_AFFILIATE_HASH:'invalid'},{URENAVI_FREE_RAKUTEN_ORIGIN:'https://other.example'}]){
    assert.equal(await capabilities({...env,...mismatch}),false);
    assert.equal((await app.fetch(request('/api/catalog?keyword=水筒',{headers:{'Sec-Fetch-Site':'same-origin'}}),{...env,...mismatch})).status,503);
  }
  assert.deepEqual(events,[]);
  const search=()=>app.fetch(request('/api/catalog?keyword=水筒',{headers:{'Sec-Fetch-Site':'same-origin'}}),env);
  const response=await search();assert.equal(response.status,200);
  assert.equal((await response.json()).products[0].code,'shop:123');
  assert.deepEqual(events,['reserve','rakuten','settle']);
  assert.equal((await search()).status,503);
  assert.deepEqual(events,['reserve','rakuten','settle','reserve']);
});



test('disabled web search allows owner-only read-only quota reconciliation but cannot send searches',async()=>{
 const calls=[];
 const app=personalWorker({auth:async()=>owner,redisFetch:async(url,init)=>{calls.push('reservation');return Response.json({result:['legacy_pending']});},providerFetch:async(url,init)=>{
  calls.push([url,init.method]);return Response.json({account:{current_plan:'free',plan_limit:1000,paygo_limit:0,paygo_usage:0,plan_usage:23},key:{usage:23,limit:1000}});
 }});
 const env={PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',PERSONAL_TAVILY_SEARCH_ENABLED:'false',PERSONAL_TAVILY_FREE_CONFIRMED:'true',PERSONAL_TAVILY_KEY:'fixture-test-key',URENAVI_FREE_REDIS_URL:'https://fixture.upstash.io',URENAVI_FREE_REDIS_TOKEN:'fixture-token'};
 const r=await app.fetch(request('/api/personal-communication-status'),env);
 assert.equal(r.status,200);const data=await r.json();
 assert.equal(data.enabled,false);assert.equal(data.canSend,false);assert.equal(data.reservation,'unresolved');assert.equal(data.usage.remaining,977);
 assert.deepEqual(calls,['reservation',['https://api.tavily.com/usage','GET']]);
 assert.doesNotMatch(JSON.stringify(data),/fixture-test-key|fixture-token/);
 const failed=await app.fetch(request('/api/personal-web-search',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'},body:JSON.stringify({lookup:'never-send',target:'https://example.test'})}),env);
 assert.equal(failed.status,503);assert.equal(calls.length,2);
});
