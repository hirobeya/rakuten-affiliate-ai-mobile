import { createHash } from 'node:crypto';
import rakuten from '../lib/rakuten.js';

const opFormat = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const providers = new Set(['rakuten', 'yahoo']);
const channels = new Set(['room', 'threads', 'instagram']);
const op = value => typeof value === 'string' && opFormat.test(value);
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
export function officialLink(source, item, supplied) {
  const product = secureUrl(item);
  const provided = secureUrl(supplied);
  if (!product || !provided) return null;
  if (source === 'rakuten' && product.hostname === 'item.rakuten.co.jp' && /^\/[^/]+\/[^/]+\/?$/.test(product.pathname)) {
    return rakuten.affiliateLink(provided.href, product);
  }
  return null;
}

const operationRow = (db, owner, id) =>
  query(db, 'SELECT post_id, fingerprint, state FROM posts WHERE owner_id = ? AND operation_id = ?', owner, id).first();

async function savePost(db, owner, body, allowItemKey) {
  const { operationId, source, channel } = body;
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const itemKey = allowItemKey ? body.itemKey ?? null : null;
  if (!allowItemKey && (body.itemKey || body.reintroOf)) return reply(400);
  const reintro = body.reintroOf ?? null;
  const link = body.target || body.affiliate ? officialLink(source, body.target, body.affiliate) : null;
  if (!op(operationId) || !providers.has(source) || !channels.has(channel) || !title || title.length > 120 ||
      (itemKey !== null && (typeof itemKey !== 'string' || !/^[\w:/-]{1,170}$/.test(itemKey))) ||
      (reintro !== null && (!op(reintro) || !itemKey || body.reintroConfirmed !== true)) ||
      ((body.target || body.affiliate) && !link)) return reply(400);
  const fingerprint = createHash('sha256').update(JSON.stringify([source, itemKey, title, channel, reintro, link])).digest('hex');
  const postId = crypto.randomUUID();
  await query(db, `INSERT INTO posts
    (post_id,owner_id,operation_id,fingerprint,source,item_key,title,channel,reintro_of,target_url)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE ? IS NULL OR EXISTS (
      SELECT 1 FROM posts WHERE post_id = ? AND owner_id = ? AND source = ?
      AND item_key = ? AND channel = ? AND state = 'posted'
    ) ON CONFLICT DO NOTHING`,
  postId, owner, operationId, fingerprint, source, itemKey, title, channel, reintro, link,
  reintro, reintro, owner, source, itemKey, channel).run();
  const row = await operationRow(db, owner, operationId);
  if (!row || row.fingerprint !== fingerprint) return reply(409);
  return reply(row.post_id === postId ? 201 : 200, { postId: row.post_id, state: row.state });
}

export async function ledger(request, env, owner, body, url, { fixtureKeys = false } = {}) {
  const db = env.PERSONAL_DB;
  const epoch = env.PERSONAL_LEDGER_EPOCH;
  if (!db || !op(epoch)) return reply(503);
  if (request.method === 'GET') {
    const id = url.searchParams.get('operation');
    if (id !== null) {
      if (!op(id)) return reply(400);
      const row = await operationRow(db, owner, id);
      return row ? reply(200, { postId: row.post_id, state: row.state, epoch }) :
        reply(404, { epoch, state: 'unconfirmed' });
    }
    const posts = await query(db, `SELECT post_id,source,item_key,title,channel,state,reintro_of,fingerprint,
      operation_id,target_url,post_url,created_at,submitted_at FROM posts WHERE owner_id = ?
      ORDER BY created_at DESC, post_id`, owner).all();
    const results = await query(db, `SELECT provider,report_period,confirmed_count,confirmed_amount,observed_at
      FROM results WHERE owner_id = ? ORDER BY report_period DESC`, owner).all();
    return reply(200, { version: 1, owner, epoch, posts: posts.results, results: results.results });
  }
  if (request.method !== 'POST') return reply(405);
  if (!body || body.epoch !== epoch || env.PERSONAL_LEDGER_WRITES !== 'true') return reply(409);
  if (body.action === 'prepare') return savePost(db, owner, body, fixtureKeys && /^(?:fixture:[a-z]+|yahoo\/fixture_[a-z]+)$/.test(body.itemKey || ''));
  if (body.action === 'posted' && op(body.postId)) {
    const url = secureUrl(body.postUrl);
    if (body.postUrl && !url) return reply(400);
    const result = await query(db, `UPDATE posts SET state = 'posted', submitted_at = CURRENT_TIMESTAMP, post_url = ?
      WHERE owner_id = ? AND post_id = ? AND state = 'prepared'`, url?.href ?? null, owner, body.postId).run();
    if (result.meta?.changes === 1) return reply(200, { state: 'posted' });
    const saved = await query(db, 'SELECT state, post_url FROM posts WHERE owner_id = ? AND post_id = ?', owner, body.postId).first();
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
