'use strict';

const { randomUUID } = require('node:crypto');
const { createYahoo, parseYahooQuery } = require('../lib/yahoo');
const { createState } = require('../lib/state');
const { deploymentEnabled } = require('../lib/deployment');

function allowed(env, preview) {
  return env.URENAVI_FREE_YAHOO_ENABLED === 'true' && deploymentEnabled(env, preview);
}

async function handleYahoo(env, preview, query, deps = {}) {
  const closed = stage => ({ status: 503, stage, data: { message: 'Yahoo!の商品取得は現在停止中です。' } });
  if (!allowed(env, preview)) return closed('DISABLED');
  const parsed = parseYahooQuery(query);
  if (!parsed) return { status: 400, data: { message: '検索条件を確認してください。' } };
  const provider = createYahoo(env, deps.providerFetch);
  const state = createState(env, deps.redisFetch, { provider: 'yahoo', scope: preview.isPublic ? 'public' : 'qa' });
  if (!provider || !state) return closed('CONFIGURATION');
  if (!deps.client) return closed('CLIENT_IDENTITY');
  let stage = 'REDIS_CLAIM';
  const nonce = randomUUID();
  const claimStarted = performance.now();
  try {
    const [action] = await state.claim(parsed, deps.client, nonce);
    if (action === 'busy' || action === 'limited') {
      return { status: 429, data: { message: 'Yahoo!の商品取得が集中しています。時間をおいてお試しください。' } };
    }
    if (action !== 'send') return closed(action === 'stopped' ? 'PENDING' : stage);
    if (performance.now() - claimStarted > 10000) return closed(stage);
    stage = 'YAHOO_RESPONSE';
    const data = await provider.search(parsed);
    stage = 'REDIS_FINISH';
    if (await state.finish(parsed, nonce, data) !== 1) return closed(stage);
    return { status: 200, data };
  } catch (error) {
    if (stage === 'YAHOO_RESPONSE' && error?.message === 'YAHOO_HTTP_429') {
      await state.defer(nonce).catch(() => {});
    }
    return closed(stage === 'YAHOO_RESPONSE' && /^YAHOO_(?:HTTP_[1-5][0-9]{2}|TRANSPORT|DETAIL_(?:BODY|JSON|FIELDS|EMPTY|MARKUP))$/.test(error?.message) ? error.message : stage);
  }
}

module.exports = { handleYahoo, allowed };
