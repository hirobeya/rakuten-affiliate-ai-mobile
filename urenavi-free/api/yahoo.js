'use strict';

const { randomUUID } = require('node:crypto');
const { createYahoo, parseYahooQuery } = require('../lib/yahoo');
const { createState } = require('../lib/state');
const { deploymentEnabled } = require('../lib/deployment');

function allowed(env, preview) {
  return env.URENAVI_FREE_YAHOO_ENABLED === 'true' && deploymentEnabled(env, preview);
}

async function handleYahoo(env, preview, query, deps = {}) {
  const closed = { status: 503, data: { message: 'Yahoo!の商品取得は現在停止中です。' } };
  if (!allowed(env, preview)) return closed;
  const parsed = parseYahooQuery(query);
  if (!parsed) return { status: 400, data: { message: '検索条件を確認してください。' } };
  const provider = createYahoo(env, deps.providerFetch);
  const state = createState(env, deps.redisFetch, { provider: 'yahoo', scope: preview.isPublic ? 'public' : 'qa' });
  if (!provider || !state || !deps.client) return closed;
  try {
    const nonce = randomUUID();
    const [action] = await state.claim(parsed, deps.client, nonce);
    if (action === 'busy' || action === 'limited') {
      return { status: 429, data: { message: 'Yahoo!の商品取得が集中しています。時間をおいてお試しください。' } };
    }
    if (action !== 'send') return closed;
    const data = await provider.search(parsed);
    if (await state.finish(parsed, nonce, data) !== 1) return closed;
    return { status: 200, data };
  } catch {
    return closed;
  }
}

module.exports = { handleYahoo, allowed };
