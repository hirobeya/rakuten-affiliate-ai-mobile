import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { authenticate } from '../personal/auth.mjs';
import { personalWorker } from '../personal-worker.mjs';
import { fixtureCatalog } from '../personal/providers.mjs';
import { copyResult } from '../personal/copy.mjs';
import { ledger } from '../personal/ledger.mjs';
import { withReservation } from '../personal/reservation.mjs';

const origin = 'https://urenavi-personal.test-team.workers.dev';
const owner = 'fixture-owner';
const request = (path, init) => new Request(origin + path, init);

test('Access requires a signed and scoped token before any asset or API access', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = { PERSONAL_ACCESS_ISSUER: 'https://test-team.cloudflareaccess.com',
    PERSONAL_ACCESS_AUD: 'audience', PERSONAL_OWNER_SUB: owner };
  const now = 1796600000000;
  const claims = { iss: env.PERSONAL_ACCESS_ISSUER, sub: owner, aud: ['audience'], exp: now / 1000 + 60 };
  const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url');
  function signed(body, kid = 'first') {
    const input = encode({ alg: 'RS256', kid }) + '.' + encode(body);
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
  }
  let count = 0;
  const keys = async url => {
    assert.equal(url, env.PERSONAL_ACCESS_ISSUER + '/cdn-cgi/access/certs');
    count++;
    return Response.json({ keys: ['first', 'second'].slice(0, count).map(kid =>
      ({ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' })) });
  };
  const check = (token, time = now) => authenticate(request('/', {
    headers: { 'Cf-Access-Jwt-Assertion': token }
  }), env, keys, time);
  assert.equal(await check(signed(claims)), owner);
  assert.equal(await check(signed({ ...claims, sub: 'other' })), null);
  assert.equal(await check(signed({ ...claims, aud: ['wrong'] })), null);
  assert.equal(await check(signed({ ...claims, exp: 0 })), null);
  const token = signed(claims);
  assert.equal(await check(token.slice(0, token.lastIndexOf('.') + 1) + 'ZmFrZQ'), null);
  assert.equal(await check(signed(claims, 'second'), now + 16000), owner);
  assert.equal(count, 2);
  const app = personalWorker();
  for (const path of ['/', '/app.js', '/api/catalog', '/api/personal-ledger']) {
    assert.equal((await app.fetch(request(path), { PERSONAL_ORIGIN: origin })).status, 401);
  }
  assert.equal((await app.fetch(new Request('https://other.test-team.workers.dev/app.js'), { PERSONAL_ORIGIN: origin })).status, 404);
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
  assert.match(await page.text(), /personal-section/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
});

test('fixture copy retains A restrictions through edit and includes PR for each medium', () => {
  const body = { input: 'B', confirmed: true, title: '収納ボックス',
    fact: '商品説明 収納ボックスの特徴 1）外寸50cm 2）5面から取り出せるので大きな荷物を取り出しやすい。' };
  for (const channel of ['room', 'threads', 'instagram']) {
    const result = copyResult({ ...body, channel });
    assert.match(result.text, /^PR\n/);
    assert.equal(copyResult({ ...body, channel, edited: '絶対に売れます' }).text, null);
    assert.equal(copyResult({ ...body, channel, input: 'A', edited: result.original }), null);
    assert.equal(copyResult({ ...body, channel, input: 'A', edited: result.original },
      { analysis: true, generation: true }).text, null);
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
  sql.exec(readFileSync(new URL('../personal-migrations/0001_ledger.sql', import.meta.url), 'utf8'));
  return { sql, prepare(text) {
    return { bind(...args) {
      const stmt = sql.prepare(text);
      return {
        async run() { return { meta: stmt.run(...args) }; },
        async first() { return stmt.get(...args); },
        async all() { return { results: stmt.all(...args) }; }
      };
    } };
  } };
}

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
  assert.equal((await save({ ...body, operationId: randomUUID() })).status, 409);
  assert.equal((await save({ ...body, action: 'posted', postId: first.data.postId })).status, 200);
  const next = { ...body, operationId: randomUUID(), reintroOf: first.data.postId, reintroConfirmed: true };
  assert.equal((await save(next, 'another-owner')).status, 409);
  assert.equal((await save({ ...next, channel: 'threads' })).status, 409);
  assert.equal((await save(next)).status, 201);
  env.PERSONAL_DB = fixtureDb();
  env.PERSONAL_LEDGER_EPOCH = randomUUID();
  location.searchParams.set('operation', body.operationId);
  const stale = await ledger({ method: 'GET' }, env, owner, undefined, location);
  assert.equal(stale.data.state, 'unconfirmed');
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
  const exported = await ledger({ method: 'GET' }, env, owner, undefined, url);
  const target = fixtureDb();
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
  await assert.rejects(restoreSnapshot(target, exported.data, owner), /empty/);
});
