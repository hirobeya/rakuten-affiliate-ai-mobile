import { apiCopySource } from './api-copy.mjs';
import { editorialSource } from './editorial.mjs';
import { createHash } from 'node:crypto';
import rakuten from '../lib/rakuten.js';
import yahoo from '../lib/yahoo.js';
import catalog from '../lib/catalog.js';
import { withReservation } from './reservation.mjs';
import { yahooReferrals } from './ledger.mjs';

// G6 requires a separate release decision. No runtime flag opens real product traffic.
export const release = Object.freeze({
  rakuten: Object.freeze({ status: '不成立', live: false }),
  yahoo: Object.freeze({ status: '条件付き成立', live: false })
});

const operations = (analysis = false, generation = false, social = false) => Object.freeze({
  analysis, generation, cache: false, storage: false, externalAi: false, social
});
const copyPermissions = Object.freeze({
  affiliate_post: Object.freeze({
    api: Object.freeze({ rakuten: operations(), yahoo: operations() }),
    fixture: Object.freeze({ rakuten: operations(true, true, true), yahoo: operations(true, true) })
  })
});
const copyFixtureKeys = { rakuten: 'fixture:organizer', yahoo: 'fixture_organizer' };

const copyFixture = Object.freeze({
  title: '収納ボックス',
  fact: '商品名: 収納ボックス\n商品説明\n5面から取り出せるので大きな荷物を取り出しやすい。'
});

export function resolveCopySource(body, env, owner) {
  const { provider, input, fixtureRef } = body;
  if (input === 'C') return editorialSource(body, env, owner);
  if (input === 'A' && body.sourceProof !== undefined) return apiCopySource(body,env,owner);
  const policy = copyPermissions.affiliate_post;
  if (!Object.hasOwn(policy.api, provider)) return null;
  if (input === 'B') {
    const ownerFields = ['input', 'provider', 'title', 'fact', 'confirmed', 'channel', 'edited', 'action', 'reviewKey'];
    if (Object.keys(body).some(key => !ownerFields.includes(key)) || body.confirmed !== true) return null;
    return { input, provider, origin: 'owner', title: body.title, fact: body.fact };
  }
  if (input !== 'A' || body.title !== undefined || body.fact !== undefined || body.confirmed !== undefined) return null;
  // The copy route accepts a server-owned fixture reference only. Real originals have no lookup path here.
  if (env.PERSONAL_FIXTURES !== 'true' || fixtureRef !== provider + ':copy-organizer') return null;
  return { input, provider, origin: 'fixture', ...copyFixture,
    permissions: policy.fixture[provider] };
}

const items = [
  { key: 'umbrella', title: '折りたたみ傘', price: 2400 },
  { key: 'organizer', title: '収納ボックス', price: 3200 },
  { key: 'gloves', title: '防寒 手袋', price: 1800 }
];

async function rakutenFixture() {
  return Response.json({ Items: items.map((item, index) => ({
    itemCode: 'fixture:' + item.key, itemName: item.title, itemPrice: item.price,
    itemUrl: 'https://item.rakuten.co.jp/fixture/' + item.key + '/',
    shopName: '検証用', reviewCount: 130 - index, reviewAverage: 4.5, affiliateRate: 2,
    rank: index + 1
  })) });
}

function yahooFixture(url) {
  const hits = items.map((item, index) => ({
    code: 'fixture_' + item.key, name: item.title, price: item.price,
    url: 'https://store.shopping.yahoo.co.jp/fixture/' + item.key + '.html',
    review: { rate: 4.5, count: 130 - index }, seller: { name: '検証用' }
  }));
  if (url.searchParams.has('limit')) return Response.json({
    high_rating_trend_ranking: { ranking_data: hits.map((hit, index) => ({
      rank: index + 1, item_information: { ...hit, regular_price: hit.price }, review: hit.review, seller: hit.seller
    })) }
  });
  if (url.searchParams.has('itemcode')) {
    const item = hits.find(hit => hit.code === url.searchParams.get('itemcode'));
    return new Response(item ? '<ResultSet><Result><Hit>'
      + '<Name>' + item.name + '</Name><Code>' + item.code + '</Code><Price>' + item.price
      + '</Price><Url>' + item.url + '</Url><Store><Name>検証用</Name></Store></Hit></Result></ResultSet>' : '', { status: item ? 200 : 404 });
  }
  return Response.json({ hits });
}

export async function fixtureCatalog(provider, params) {
  const query = (provider === 'rakuten' ? catalog.parseQuery : yahoo.parseYahooQuery)(params);
  if (!query) return null;
  const id = 'fixture';
  const api = provider === 'rakuten' ? rakuten.createRakuten({
    URENAVI_FREE_RAKUTEN_APP_ID: id, URENAVI_FREE_RAKUTEN_ACCESS_KEY: id,
    URENAVI_FREE_RAKUTEN_AFFILIATE_ID: id, URENAVI_FREE_RAKUTEN_ORIGIN: 'https://fixture.invalid',
    URENAVI_FREE_APPROVED_AFFILIATE_HASH: createHash('sha256').update(id).digest('hex')
  }, rakutenFixture) : yahoo.createYahoo({
    URENAVI_FREE_YAHOO_TERMS_CONFIRMED: 'true', URENAVI_FREE_YAHOO_APP_ID: id
  }, yahooFixture);
  const data = provider === 'rakuten' ? await api.get(query) : await api.search(query);
  const products = data.products.filter(p => (!query.minPrice || p.price >= Number(query.minPrice)) &&
    (!query.maxPrice || p.price <= Number(query.maxPrice)));
  return {
    ...data, fixture: true,
    products: catalog.orderProducts(products, query.mode).map(item => ({
      ...item, productUrl: null, affiliateUrl: null,
      ...((provider === 'rakuten' ? item.code : item.sourceCode) === copyFixtureKeys[provider] ?
        { copyFixtureRef: provider + ':copy-organizer' } : {})
    }))
  };
}

// Shared adapter path. The production release is controlled by trusted server configuration.
// The grant and command are supplied only by a trusted server-side caller, never HTTP input.
export async function reservedCatalog(provider, params, env, grant, command, providerFetch, approved = release, operationId = null) {
  if (!Object.hasOwn(release, provider) || approved[provider]?.live !== true || !grant || typeof command !== 'function') return { state: 'closed' };
  const query = (provider === 'rakuten' ? catalog.parseQuery : yahoo.parseYahooQuery)(params);
  if (!query || query.mode === 'rising') return { state: 'invalid' };
  if (provider === 'rakuten' && env.URENAVI_FREE_RAKUTEN_ORIGIN !== env.PERSONAL_ORIGIN) return { state: 'closed' };
  const api = provider === 'rakuten' ? rakuten.createRakuten(env, providerFetch) : yahoo.createYahoo(env, providerFetch, yahooReferrals(env), {includeIdentity:true});
  if (!api) return { state: 'closed' };
  const upstream = provider === 'rakuten' && ['popular', 'commission'].includes(query.mode) ? { ...query, mode: 'search' } : query;
  // Yahoo! item search v3 allows 30 requests per minute per app ID.
  const minimumIntervalSeconds = provider === 'yahoo' ? 2 : 1;
  return withReservation({ ...grant, minimumIntervalSeconds,...(operationId?{intentRetentionSeconds:86400}:{}),
    operation: JSON.stringify(operationId?[provider,operationId]:[provider,upstream]), command, send: async () => {
    const data = provider === 'rakuten' ? await api.get(upstream) : await api.search(upstream);
    const products = data.products.filter(p => (!query.minPrice || p.price >= Number(query.minPrice)) &&
      (!query.maxPrice || p.price <= Number(query.maxPrice)));
    return { ...data, products: catalog.orderProducts(products, query.mode) };
  } });
}

