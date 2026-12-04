'use strict';

const { createHash } = require('node:crypto');
const { parseQuery, orderProducts } = require('./catalog');
const origin = 'https://shopping.yahooapis.jp';
const detailCallback = 'urenaviItem';
const detailWrapper = /^urenaviItem\s*\(([\s\S]*)\)\s*;?$/;
const paths = {
  search: '/ShoppingWebService/V3/itemSearch',
  trend: '/ShoppingWebService/V1/highRatingTrendRanking',
  detail: '/ShoppingWebService/V1/json/itemLookup'
};

function parseYahooQuery(input) {
  if (Object.keys(input).some(key => !['keyword', 'mode', 'maxPrice', 'code'].includes(key))) return null;
  if (input.mode === 'trend' && Object.keys(input).length === 1) return { mode: 'trend' };
  if (input.mode === 'detail' && Object.keys(input).length === 2 &&
      typeof input.code === 'string' && /^[\w-]{1,160}$/.test(input.code)) return { mode: 'detail', code: input.code };
  const parsed = parseQuery(input);
  return parsed && ['search', 'budget', 'popular', 'rate'].includes(parsed.mode) ? parsed : null;
}

function normalize(hit) {
  if (!hit || typeof hit.code !== 'string' || !hit.code || typeof hit.name !== 'string' || !hit.name.trim() ||
      !Number.isSafeInteger(hit.price) || hit.price < 0) return null;
  let url;
  try { url = new URL(hit.url); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['store.shopping.yahoo.co.jp', 'shopping.yahoo.co.jp', 'lohaco.yahoo.co.jp'].includes(url.hostname)) return null;
  const rating = hit.review?.rate;
  const reviews = hit.review?.count;
  const rate = hit.affiliateRate;
  return {
    source: 'yahoo', code: 'yahoo:' + createHash('sha256').update(hit.code).digest('hex'),
    sourceCode: hit.code, title: hit.name, price: hit.price, shop: typeof hit.seller?.name === 'string' ? hit.seller.name : '',
    description: typeof hit.description === 'string' ? hit.description : '',
    rating: typeof rating === 'number' && rating >= 0 && rating <= 5 ? rating : null,
    reviews: Number.isSafeInteger(reviews) && reviews >= 0 ? reviews : null,
    rate: typeof rate === 'number' && rate >= 0 && rate <= 100 ? rate : null,
    productUrl: url.href, affiliateUrl: null, estimatedCommission: null, rank: null
  };
}

function normalizeTrend(entry) {
  const item = entry?.item_information;
  if (!item || !Number.isSafeInteger(entry.rank) || entry.rank < 1) return null;
  // The trend API can return the shop-local SRID; itemLookup expects the full store_item code.
  const shopId = entry.seller?.id;
  const code = typeof shopId === 'string' && typeof item.code === 'string' && !item.code.startsWith(shopId + '_') ?
    shopId + '_' + item.code : item.code;
  const product = normalize({ ...item, code, price: item.regular_price, review: entry.review, seller: entry.seller });
  return product && { ...product, rank: entry.rank };
}

function normalizeDetail(data, code) {
  const results = data.ResultSet?.Result ?? data.ResultSet?.[0]?.Result;
  const hit = results?.Hit ?? results?.[0]?.Hit ?? results?.[0];
  if (!hit || hit.Code !== code) return [];
  const price = hit.Price?._value ?? hit.Price;
  const product = normalize({
    code, name: hit.Name, url: hit.Url,
    price: typeof price === 'string' && /^\d+$/.test(price) ? Number(price) : price,
    description: hit.Description,
    review: { rate: Number(hit.Review?.Rate ?? NaN), count: Number(hit.Review?.Count ?? NaN) },
    seller: { name: hit.Store?.Name }
  });
  if (!product) throw new Error('YAHOO_DETAIL_FIELDS');
  return [product];
}

function createYahoo(env, send = fetch) {
  if (env.URENAVI_FREE_YAHOO_TERMS_CONFIRMED !== 'true' || !env.URENAVI_FREE_YAHOO_APP_ID) return null;
  return {
    async search(query) {
      const path = paths[query.mode] ?? paths.search;
      const url = new URL(path, origin);
      url.searchParams.set('appid', env.URENAVI_FREE_YAHOO_APP_ID);
      if (query.mode === 'detail') {
        url.searchParams.set('itemcode', query.code);
        url.searchParams.set('responsegroup', 'medium');
        url.searchParams.set('callback', detailCallback);
      } else if (query.mode === 'trend') {
        url.searchParams.set('limit', '20');
      } else {
        url.searchParams.set('query', query.keyword);
        url.searchParams.set('results', '20');
        if (query.maxPrice) url.searchParams.set('price_to', query.maxPrice);
        if (query.mode === 'budget') url.searchParams.set('sort', '+price');
        if (query.mode === 'popular') url.searchParams.set('sort', '-review_count');
      }
      let response;
      try {
        response = await send(url, {
          ...(query.mode === 'detail' ? { headers: { Accept: 'application/javascript, application/json' } } : {}),
          redirect: 'manual', signal: AbortSignal.timeout(5000)
        });
      } catch {
        throw new Error('YAHOO_TRANSPORT');
      }
      if (!response.ok) throw new Error('YAHOO_HTTP_' + response.status);
      const fetchedAt = new Date().toISOString();
      if (query.mode === 'detail') {
        let body;
        try {
          body = (await response.text()).trim();
        } catch {
          throw new Error('YAHOO_DETAIL_BODY');
        }
        if (!body) throw new Error('YAHOO_DETAIL_EMPTY');
        if (body.startsWith('<')) throw new Error('YAHOO_DETAIL_MARKUP');
        let data;
        try {
          data = JSON.parse(detailWrapper.exec(body)?.[1] ?? body);
        } catch {
          throw new Error('YAHOO_DETAIL_JSON');
        }
        if (!data || typeof data !== 'object' || !data.ResultSet) throw new Error('YAHOO_DETAIL_FIELDS');
        return { source: 'yahoo', fetchedAt, products: normalizeDetail(data, query.code) };
      }
      const data = await response.json();
      const trend = data.high_rating_trend_ranking;
      const entries = query.mode === 'trend' ? trend?.ranking_data : data.hits;
      if (!Array.isArray(entries)) throw new Error('yahoo-invalid-response');
      const products = entries.slice(0, 20).map(query.mode === 'trend' ? normalizeTrend : normalize).filter(Boolean);
      if (entries.length && !products.length) throw new Error('yahoo-invalid-products');
      const unique = new Map(products.map(product => [product.code, product]));
      const filtered = [...unique.values()].filter(product => !query.maxPrice || product.price <= Number(query.maxPrice));
      const updatedOn = trend?.meta?.last_modified;
      return {
        source: 'yahoo', fetchedAt,
        updatedOn: typeof updatedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(updatedOn) ? updatedOn : null,
        products: orderProducts(filtered, query.mode)
      };
    }
  };
}

module.exports = { createYahoo, normalize, parseYahooQuery };
