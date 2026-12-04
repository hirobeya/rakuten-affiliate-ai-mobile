'use strict';

const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { isIP } = require('node:net');
const { parseQuery, orderProducts, risingProducts } = require('../lib/catalog');
const { createRakuten } = require('../lib/rakuten');
const { createState } = require('../lib/state');

const { deploymentEnabled } = require('../lib/deployment');

function liveAllowed(env, preview) {
  return env.URENAVI_FREE_RAKUTEN_ENABLED === 'true' && deploymentEnabled(env, preview) &&
    (!preview.isPublic || env.URENAVI_FREE_RAKUTEN_ORIGIN === env.URENAVI_FREE_PUBLIC_ORIGIN);
}

function sign(secret, value) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

function makeHandler(env = process.env, deps = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    function send(status, data) {
      return res.status(status).json(data);
    }

    if (req.method !== 'GET' && req.method !== 'POST') return send(405, { message: 'この操作は利用できません。' });
    if (req.method === 'GET' && req.query?.mode === 'capabilities') {
      const rakuten = liveAllowed(env, deps.preview) && Boolean(createRakuten(env));
      return send(200, { rakuten, rising: rakuten && env.URENAVI_FREE_CACHE_APPROVED === 'true' &&
        env.URENAVI_FREE_RANK_HISTORY_APPROVED === 'true' });
    }
    const query = req.method === 'GET' ? parseQuery(req.query ?? {}) : null;
    if (req.method === 'GET' && !query) return send(400, { message: '検索語や価格の入力を確認してください。' });
    const closed = { message: '現在、楽天市場の商品データ取得を停止しています。' };
    function fail(stage, status = 503, data = closed) {
      if (deps.preview?.isIsolatedPreview) res.setHeader('X-QA-Live-Stage', stage);
      return send(status, data);
    }
    if (!liveAllowed(env, deps.preview)) return fail('DISABLED');
    if (query?.mode === 'rising' &&
        (env.URENAVI_FREE_CACHE_APPROVED !== 'true' || env.URENAVI_FREE_RANK_HISTORY_APPROVED !== 'true')) return send(404, closed);

    const provider = (deps.createRakuten ?? createRakuten)(env);
    const state = (deps.createState ?? createState)(env, undefined, { scope: deps.preview?.isPublic ? 'public' : 'qa' });
    const ip = req.clientIp;
    const secret = env.URENAVI_FREE_EVENT_SECRET;
    if (!provider || !state || typeof secret !== 'string' || secret.length < 32 ||
        typeof ip !== 'string' || !isIP(ip)) return fail('CONFIGURATION');
    const client = sign(secret, ip);

    let stage = 'REDIS_RECORD';
    try {
      if (req.method === 'POST') {
        const { code, event, expires, token } = req.body ?? {};
        if (typeof code !== 'string' || !/^[\w-]{1,64}:[\w-]{1,80}$/.test(code) ||
            !['view', 'click'].includes(event) || !Number.isSafeInteger(expires) ||
            expires <= Date.now() || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return send(400, {});
        const valid = timingSafeEqual(Buffer.from(token), Buffer.from(sign(secret, [client, code, expires, event].join('|'))));
        if (!valid) return send(400, {});
        await state.record(code, event, client);
        return send(200, {});
      }

      const nonce = randomUUID();
      const sourceQuery = query.mode === 'rising' ? { ...query, mode: 'realtime' } :
        ['popular', 'commission'].includes(query.mode) ? { ...query, mode: 'search' } : query;
      const claimStarted = performance.now();
      stage = 'REDIS_CLAIM';
      const [action, cached, last, older] = await state.claim(sourceQuery, client, nonce);
      let result;
      if (action === 'cached') {
        stage = 'REDIS_CACHE';
        result = JSON.parse(cached);
      } else if (action === 'send') {
        if (!liveAllowed(env, deps.preview) || performance.now() - claimStarted > 10000) return fail('REDIS_CLAIM');
        stage = 'RAKUTEN_RESPONSE';
        try {
          result = await provider.get(sourceQuery);
        } catch (error) {
          if (error?.message === 'rate-limited') await state.defer?.(nonce)?.catch(() => {});
          throw error;
        }
        stage = 'REDIS_FINISH';
        if (await state.finish(sourceQuery, nonce, result) !== 1) return fail(stage);
      } else {
        if (action === 'daily-limit') return fail('DAILY_LIMIT', 429, { message: '本日分の商品取得枠に達しました。' });
        if (['busy', 'client-limit', 'limited'].includes(action)) {
          return fail(action === 'busy' ? 'BUSY' : 'CLIENT_LIMIT', 429, { message: '検索が集中しています。時間をおいてお試しください。' });
        }
        return fail(action === 'stopped' ? 'PENDING' : stage);
      }

      const expires = Date.now() + 30 * 60 * 1000;
      if (result.inputRejected) return send(400, { message: '楽天市場で検索できるキーワードに変更してください。' });
      const snapshots = query.mode === 'rising' ?
        [last, older].filter(Boolean).map(snapshot => JSON.parse(snapshot)) : [];
      const previous = snapshots.find(snapshot => Date.parse(result.updatedAt) - snapshot.timestamp >= 300000);
      const matched = query.mode === 'rising' ? risingProducts(result, previous) : orderProducts(result.products.filter(product => (!query.minPrice || product.price >= Number(query.minPrice)) && (!query.maxPrice || product.price <= Number(query.maxPrice))), query.mode, query.keyword);
      const products = matched.map(product => {
        const token = event => sign(secret, [client, product.code, expires, event].join('|'));
        return { ...product, expires, viewToken: token('view'), clickToken: product.affiliateUrl ? token('click') : null };
      });
      return send(200, { ...result, products, comparedAt: previous?.updatedAt ?? null });
    } catch (error) {
      if (stage === 'RAKUTEN_RESPONSE') {
        if (error?.message === 'rate-limited') return fail('RAKUTEN_HTTP_429');
        if (/^invalid-upstream(?:-products)?$/.test(error?.message)) return fail('RAKUTEN_INVALID_RESPONSE');
        if (/^RAKUTEN_(?:HTTP_[1-5][0-9]{2}|TRANSPORT)$/.test(error?.message)) return fail(error.message);
      }
      return fail(stage);
    }
  };
}

module.exports = makeHandler();
module.exports.makeHandler = makeHandler;
