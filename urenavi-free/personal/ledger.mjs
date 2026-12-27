import { createHash } from 'node:crypto';
import rakuten from '../lib/rakuten.js';
import { verifiedRakutenLink } from './rakuten-link.mjs';
import { editorialProducts } from './editorial.mjs';

const opFormat = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const providers = new Set(['rakuten', 'yahoo']);
const channels = new Set(['room', 'threads', 'instagram']);
const op = value => typeof value === 'string' && opFormat.test(value);
// Verified legacy smoke-test receipt from the shared ledger before fixture isolation.
const legacyFixturePost = 'b1637a59-427e-4763-8f65-457b863a3368';
const livePosts = `post_id != '${legacyFixturePost}' AND
  coalesce(item_key, '') NOT GLOB 'fixture:*' AND coalesce(item_key, '') NOT GLOB 'yahoo/fixture_*'`;

const query = (db, sql, ...params) => db.prepare(sql).bind(...params);
const reply = (status, data = {}) => ({ status, data });

function secureUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) return null;
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
  } catch {
    return null;
  }
}

// An unresolvable short URL may be noted outside the ledger, but never accepted as a matched link.
function yahooProductPath(url) {
  return url.hostname === 'store.shopping.yahoo.co.jp' &&
    /^\/[\w-]+\/[\w.-]+\.html$/.test(url.pathname) ? url.origin + url.pathname : null;
}

function independentTargets(env) {
  const result = new Map();
  for (const {target,title} of editorialProducts(env)) {
    const path = yahooProductPath(new URL(target));
    if (path) result.set('yahoo-link:'+createHash('sha256').update(path).digest('hex'),{target,title});
  }
  return result;
}

export function officialLink(source, item, supplied, env = {}, owner, proof) {
  const product = secureUrl(item);
  const provided = secureUrl(supplied);
  if (!product || !provided) return null;
  if (source === 'rakuten' && product.hostname === 'item.rakuten.co.jp' && /^\/[^/]+\/[^/]+\/?$/.test(product.pathname)) {
    return proof ? verifiedRakutenLink(item, supplied, proof, env, owner) : rakuten.affiliateLink(provided.href, product);
  }
  if (source !== 'yahoo' || provided.origin !== 'https://ck.jp.ap.valuecommerce.com' ||
      provided.pathname !== '/servlet/referral' || provided.hash) return null;
  const settings = yahooReferralSettings(env);
  if (!settings) return null;
  const { sid, pid } = settings;
  const keys = ['sid', 'pid', 'vc_url'];
  if (provided.searchParams.size !== keys.length ||
      !keys.every(key => provided.searchParams.getAll(key).length === 1) ||
      provided.searchParams.get('sid') !== sid || provided.searchParams.get('pid') !== pid) return null;
  const destination = secureUrl(provided.searchParams.get('vc_url'));
  const path = yahooProductPath(product);
  return path && destination && !destination.search && !destination.hash &&
    yahooProductPath(destination) === path ? provided.href : null;
}

export function yahooReferralSettings(env) {
  if (env.PERSONAL_YAHOO_VALUECOMMERCE_APPROVED !== 'true' ||
      env.PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL !== 'instagram') return null;
  const sid = env.PERSONAL_YAHOO_VALUECOMMERCE_SID;
  const pid = env.PERSONAL_YAHOO_VALUECOMMERCE_PID;
  return typeof sid === 'string' && /^\d+$/.test(sid) &&
    typeof pid === 'string' && /^\d+$/.test(pid) ? { sid, pid } : null;
}

export function yahooReferrals(env) {
  const settings = yahooReferralSettings(env);
  if (env.PERSONAL_YAHOO_VALUECOMMERCE_APPROVED !== 'true' || !settings) return null;
  const id = new URL('https://ck.jp.ap.valuecommerce.com/servlet/referral');
  for (const [key, value] of Object.entries({ ...settings, vc_url: '' })) id.searchParams.set(key, value);
  return {
    id: id.href,
    resolve(value) {
      const target = secureUrl(value)?.searchParams.get('vc_url');
      const link = officialLink('yahoo', target, value, env);
      return link ? { target, link } : null;
    }
  };
}

const operationRow = (db, owner, id) =>
  query(db, 'SELECT post_id, fingerprint, state, operation_epoch, item_key FROM posts WHERE owner_id = ? AND operation_id = ?', owner, id).first();

const rejectionRow = (db, owner, id) =>
  query(db, 'SELECT epoch, reason FROM operation_rejections WHERE owner_id = ? AND operation_id = ?', owner, id).first();

const saved = (row, id, epoch, status = 200) =>
  reply(status, { outcome: 'saved', operationId: id, postId: row.post_id, state: row.state, epoch });

const rejected = (id, epoch, reason, status = 409) =>
  reply(status, { outcome: 'rejected', operationId: id, epoch, reason });

function recordRejection(db, owner, id, epoch, reason) {
  return query(db, `INSERT INTO operation_rejections(owner_id, operation_id, epoch, reason)
    SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM posts WHERE owner_id = ? AND operation_id = ?)
    ON CONFLICT DO NOTHING`, owner, id, epoch, reason, owner, id);
}

async function savePost(db, owner, body, fixtureKey, env) {
  const { operationId, source, channel, epoch } = body;
  if (!op(operationId)) return reply(400);
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const reintro = body.reintroOf ?? null;
  const link = body.affiliate ? officialLink(source, body.target, body.affiliate, env, owner, body.rakutenLinkProof) : null;
  const target = secureUrl(body.target);
  const yahooPath = source === 'yahoo' && target ? yahooProductPath(target) : null;
  const itemKey = fixtureKey ? body.itemKey : yahooPath ?
    'yahoo-link:' + createHash('sha256').update(yahooPath).digest('hex') :
    source === 'rakuten' && link && body.rakutenLinkProof ? 'rakuten-link:' + createHash('sha256').update(target.origin + target.pathname.replace(/\/$/, '')).digest('hex') : null;
  const invalid = (!fixtureKey && body.itemKey) || !providers.has(source) ||
    !channels.has(channel) || !title || title.length > 120 ||
    (itemKey !== null && (typeof itemKey !== 'string' || !/^[\w:/-]{1,170}$/.test(itemKey))) ||
    (reintro !== null && (!op(reintro) || !itemKey || body.reintroConfirmed !== true)) ||
    (body.affiliate && (!link || (source === 'yahoo' && channel !== env.PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL))) || (body.target && !link && !yahooPath);
  const postId = crypto.randomUUID();
  const fingerprint = invalid ? null : createHash('sha256').update(JSON.stringify([source, itemKey, title, channel, reintro, link])).digest('hex');
  const reason = invalid ? 'invalid_input' : reintro ? 'invalid_reintro' : 'duplicate_initial';
  const failure = recordRejection(db, owner, operationId, epoch, reason);
  if (invalid) {
    await failure.run();
  } else {
    const insert = query(db, `INSERT INTO posts
      (post_id,owner_id,operation_id,fingerprint,source,item_key,title,channel,reintro_of,target_url,operation_epoch)
      SELECT ?,?,?,?,?,?,?,?,?,?,?
      WHERE NOT EXISTS (SELECT 1 FROM operation_rejections WHERE owner_id = ? AND operation_id = ?)
      AND (? IS NULL OR EXISTS (
        SELECT 1 FROM posts WHERE post_id = ? AND owner_id = ? AND source = ?
        AND item_key = ? AND channel = ? AND state = 'posted'
      )) ON CONFLICT DO NOTHING`,
    postId, owner, operationId, fingerprint, source, itemKey, title, channel, reintro, link, epoch,
    owner, operationId, reintro, reintro, owner, source, itemKey, channel);
    await db.batch([insert, failure]);
  }
  const row = await operationRow(db, owner, operationId);
  if (row) return row.fingerprint === fingerprint && (!row.operation_epoch || row.operation_epoch === epoch) ? saved(row, operationId, epoch, row.post_id === postId ? 201 : 200) :
    reply(409, { outcome: 'unknown', reason: 'operation_conflict' });
  const refusal = await rejectionRow(db, owner, operationId);
  if (refusal?.epoch === epoch) return rejected(operationId, epoch, refusal.reason, refusal.reason === 'invalid_input' ? 400 : 409);
  return reply(409, { outcome: 'unknown', reason: 'ledger_epoch_changed' });
}

export async function ledger(request, env, owner, body, url, { fixtureKeys = false } = {}) {
  const binding = env.PERSONAL_DB;
  const epoch = env.PERSONAL_LEDGER_EPOCH;
  if (!binding || !op(epoch)) return reply(503);
  const db = binding.withSession?.('first-primary') ?? binding;
  if (request.method === 'GET') {
    const id = url.searchParams.get('operation');
    if (id !== null) {
      if (!op(id)) return reply(400);
      const submittedEpoch = url.searchParams.get('epoch');
      if (submittedEpoch !== null && !op(submittedEpoch)) return reply(400);
      const row = await operationRow(db, owner, id);
      if (row && !fixtureKeys && (row.post_id === legacyFixturePost ||
        /^(?:fixture:|yahoo\/fixture_)/.test(row.item_key ?? ''))) {
        return rejected(id, submittedEpoch ?? row.operation_epoch ?? epoch, 'fixture_archived', 200);
      }
      if (row && (!submittedEpoch || !row.operation_epoch || row.operation_epoch === submittedEpoch)) {
        return saved(row, id, row.operation_epoch ?? submittedEpoch ?? epoch);
      }
      const refusal = await rejectionRow(db, owner, id);
      if (refusal && refusal.epoch === submittedEpoch) return rejected(id, submittedEpoch, refusal.reason, 200);
      return reply(404, { epoch, outcome: 'unknown', state: 'unconfirmed',
        reason: submittedEpoch && submittedEpoch !== epoch ? 'ledger_epoch_changed' : 'no_receipt' });
    }
    const posts = await query(db, `SELECT post_id,source,item_key,title,channel,state,reintro_of,fingerprint,
      operation_id,operation_epoch,target_url,post_url,created_at,submitted_at FROM posts WHERE owner_id = ? AND ${fixtureKeys ? '1' : livePosts}
      ORDER BY created_at DESC, post_id`, owner).all();
    const results = await query(db, `SELECT provider,report_period,confirmed_count,confirmed_amount,observed_at
      FROM results WHERE owner_id = ? ORDER BY report_period DESC`, owner).all();
    const rejections = await query(db, 'SELECT operation_id,epoch,reason FROM operation_rejections WHERE owner_id = ?', owner).all();
    const known = fixtureKeys ? new Map() : independentTargets(env);
    const enriched = posts.results.map(post => {
      const verified = post.source === 'yahoo' && known.get(post.item_key);
      return verified ? {...post, independent_target:verified.target, independent_title:verified.title} : post;
    });
    return reply(200, { version: 2, owner, epoch, writes: env.PERSONAL_LEDGER_WRITES === 'true', posts: enriched, results: results.results, rejections: rejections.results });
  }
  if (request.method !== 'POST') return reply(405);
  if (!body || body.epoch !== epoch || env.PERSONAL_LEDGER_WRITES !== 'true') {
    return reply(409, { outcome: 'unknown', reason: body?.epoch !== epoch ? 'ledger_epoch_changed' : 'writes_paused' });
  }
  if (body.action === 'prepare') return savePost(db, owner, body, fixtureKeys && /^(?:fixture:[a-z]+|yahoo\/fixture_[a-z]+)$/.test(body.itemKey || ''), env);
  if (body.action === 'posted' && op(body.postId)) {
    const url = secureUrl(body.postUrl);
    if (body.postUrl && !url) return reply(400);
    const result = await query(db, `UPDATE posts SET state = 'posted', submitted_at = CURRENT_TIMESTAMP, post_url = ?
      WHERE owner_id = ? AND post_id = ? AND state = 'prepared' AND ${fixtureKeys ? '1' : livePosts}`, url?.href ?? null, owner, body.postId).run();
    if (result.meta?.changes === 1) return reply(200, { state: 'posted' });
    const saved = await query(db, `SELECT state, post_url FROM posts WHERE owner_id = ? AND post_id = ? AND ${fixtureKeys ? '1' : livePosts}`, owner, body.postId).first();
    return saved?.state === 'posted' && saved.post_url === (url?.href ?? null) ? reply(200, { state: 'posted' }) : reply(409);
  }
  if (body.action === 'results' && providers.has(body.provider) && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(body.period ?? '') &&
      [body.count, body.amount].every(n => Number.isSafeInteger(n) && n >= 0)) {
    await query(db, `INSERT INTO results(owner_id,provider,report_period,confirmed_count,confirmed_amount)
      VALUES(?,?,?,?,?) ON CONFLICT(owner_id,provider,report_period) DO UPDATE SET
      confirmed_count=excluded.confirmed_count, confirmed_amount=excluded.confirmed_amount, observed_at=CURRENT_TIMESTAMP`,
    owner, body.provider, body.period, body.count, body.amount).run();
    return reply(200);
  }
  return reply(400);
}

