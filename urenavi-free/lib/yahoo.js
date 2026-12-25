'use strict';

const { SaxesParser } = require('saxes');
const { createHash } = require('node:crypto');
const { parseQuery, orderProducts, matchesProductIntent } = require('./catalog');
const origin = 'https://shopping.yahooapis.jp';
const paths = {
  search: '/ShoppingWebService/V3/itemSearch',
  trend: '/ShoppingWebService/V1/highRatingTrendRanking',
  detail: '/ShoppingWebService/V1/itemLookup'
};

function parseYahooQuery(input) {
  if (Object.keys(input).some(key => !['keyword', 'mode', 'maxPrice', 'minPrice', 'code'].includes(key))) return null;
  if (input.mode === 'trend' && Object.keys(input).length === 1) return { mode: 'trend' };
  if (input.mode === 'detail' && Object.keys(input).length === 2 &&
      typeof input.code === 'string' && /^[\w-]{1,160}$/.test(input.code)) return { mode: 'detail', code: input.code };
  const parsed = parseQuery(input);
  return parsed && ['search', 'budget', 'popular', 'rate'].includes(parsed.mode) ? parsed : null;
}

function matchesYahooProduct(hit, keyword) {
  return matchesProductIntent(keyword, {
    title: hit?.name,
    category: hit?.genreCategory?.name,
    parents: Array.isArray(hit?.parentGenreCategories) ? hit.parentGenreCategories.map(category => category?.name) : []
  });
}

function normalizeImage(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://item-shopping.c.yimg.jp' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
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
    imageUrl: normalizeImage(hit.image?.medium ?? hit.image?.small),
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
  const product = normalize({ ...item, code, price: item.regular_price, review: entry.review, seller: entry.seller, image: entry.image });
  return product && { ...product, rank: entry.rank };
}

function normalizeDetail(body, code) {
  const fields = new Set(['Code', 'Name', 'Url', 'Price', 'Description', 'Store/Name',
    'Review/Rate', 'Review/Count', 'Image/Medium', 'Image/Small']);
  const path = [];
  const root = 'ResultSet/Result/Hit';
  const parser = new SaxesParser({ xmlns: true });
  let isResultSet = false;
  let hit;
  let product;
  let field;
  parser.on('doctype', () => { throw new Error('YAHOO_DETAIL_XML'); });
  parser.on('opentag', tag => {
    path.push(tag.local);
    const current = path.join('/');
    if (path.length === 1) isResultSet = current === 'ResultSet';
    if (current === root) hit = Object.create(null);
    const relative = current.slice(root.length + 1);
    field = hit && current.startsWith(root + '/') && fields.has(relative) ? relative : null;
  });
  const readText = value => {
    if (field) hit[field] = (hit[field] ?? '') + value;
  };
  parser.on('text', readText);
  parser.on('cdata', readText);
  parser.on('closetag', () => {
    if (path.join('/') === root && hit.Code?.trim() === code) {
      if (product) throw new Error('YAHOO_DETAIL_XML');
      product = hit;
    }
    if (path.join('/') === root) hit = null;
    path.pop();
    field = null;
  });
  try {
    parser.write(body).close();
    if (!isResultSet) throw new Error('YAHOO_DETAIL_XML');
  } catch {
    throw new Error('YAHOO_DETAIL_XML');
  }
  if (!product) return [];
  const number = value => value?.trim() ? Number(value) : NaN;
  const item = normalize({
    code, name: product.Name?.trim(), url: product.Url?.trim(),
    price: number(product.Price), description: product.Description,
    review: { rate: number(product['Review/Rate']), count: number(product['Review/Count']) },
    image: { medium: product['Image/Medium']?.trim(), small: product['Image/Small']?.trim() },
    seller: { name: product['Store/Name']?.trim() }
  });
  if (!item) throw new Error('YAHOO_DETAIL_FIELDS');
  return [item];
}

function normalizeSearchHit(hit, referrals) {
  const referral = referrals?.resolve(hit?.url);
  if (!referral) return normalize(hit);
  const product = normalize({ ...hit, url: referral.target });
  return product && { ...product, affiliateUrl: referral.link };
}

function createYahoo(env, send = fetch, referrals = null, { includeIdentity = false } = {}) {
  if (env.URENAVI_FREE_YAHOO_TERMS_CONFIRMED !== 'true' || !env.URENAVI_FREE_YAHOO_APP_ID) return null;
  return {
    async search(query) {
      const path = paths[query.mode] ?? paths.search;
      const url = new URL(path, origin);
      url.searchParams.set('appid', env.URENAVI_FREE_YAHOO_APP_ID);
      if (query.mode === 'detail') {
        url.searchParams.set('itemcode', query.code);
        url.searchParams.set('responsegroup', 'large');
      } else if (query.mode === 'trend') {
        url.searchParams.set('limit', '20');
      } else {
        if (referrals) {
          url.searchParams.set('affiliate_type', 'vc');
          url.searchParams.set('affiliate_id', referrals.id);
        }
        url.searchParams.set('query', query.keyword);
        url.searchParams.set('results', '20');
        if (query.minPrice) url.searchParams.set('price_from', query.minPrice);
        if (query.maxPrice) url.searchParams.set('price_to', query.maxPrice);
        // Retrieve relevance-ranked candidates first; order only matching products by price locally.
      }
      let response;
      try {
        response = await send(url, {
          ...(query.mode === 'detail' ? { headers: { Accept: 'application/xml, text/xml' } } : {}),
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
        return { source: 'yahoo', fetchedAt, products: normalizeDetail(body, query.code) };
      }
      const data = await response.json().catch(() => null);
      const trend = data?.high_rating_trend_ranking;
      const entries = query.mode === 'trend' ? trend?.ranking_data : data?.hits;
      if (!Array.isArray(entries)) throw new Error('YAHOO_INVALID_RESPONSE');
      const valid = entries.slice(0, 20).map(entry => ({
        entry, product: query.mode === 'trend' ? normalizeTrend(entry) : normalizeSearchHit(entry, referrals)
      })).filter(item => item.product);
      if (entries.length && !valid.length) throw new Error('YAHOO_INVALID_RESPONSE');
      const products = valid.filter(({ entry }) => query.mode === 'trend' || matchesYahooProduct(entry, query.keyword)).map(({ product,entry }) =>
        includeIdentity && query.mode !== 'trend' ? {...product, lookupJAN:typeof entry.janCode === 'string' ? entry.janCode : null, lookupCondition:entry.condition} : product);
      const unique = new Map(products.map(product => [product.code, product]));
      const filtered = [...unique.values()].filter(product => (!query.minPrice || product.price >= Number(query.minPrice)) && (!query.maxPrice || product.price <= Number(query.maxPrice)));
      const updatedOn = trend?.meta?.last_modified;
      return {
        source: 'yahoo', fetchedAt,
        updatedOn: typeof updatedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(updatedOn) ? updatedOn : null,
        products: orderProducts(filtered, query.mode)
      };
    }
  };
}

module.exports = { createYahoo, normalize, parseYahooQuery, matchesProductIntent: matchesYahooProduct };

