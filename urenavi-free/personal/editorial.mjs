import { permittedFeed } from './feed.mjs';
const verifiedSources = new WeakSet();
import { plan } from './scenes.mjs';
// Checked manufacturer specs, 2026-12-16. Marketplace data is never a prompt.
const bottles = [
  [350, ['apworld/jnl-s350','w-w-m/jnl-s350','kaden-sakura/jnl-s350-sn-wh']],
  [500, ['irodorikukan/jnl504','joylight/m7269614','takuhaibin/m7257332','s-martceleble/thm-jnls500','inskagu-y/p7269614']],
  [600, ['joylight/m7269620','n-chacha/jnl-s600-mlgy']],
  [750, ['w-w-m/jnl-s750','s-martceleble/thm-jnls750','jerico/thm-jnls750']],
  [1000, ['livingut/481144','interior-palette/481144']],
];
const records = [
  ...bottles.map(([ml,paths]) => ({
    paths, title:'サーモス 真空断熱ケータイマグ JNL-S'+ml, brand:'サーモス',
    maker:'https://www.thermos.jp/product/series/jnl-s00.html',
    spec:{kind:'bottle', ml, dishwasher:'all', lid:true, gasket:true}
  })),
  {
    paths:['otogizakka/nof627ed7539'], title:'コクヨ ハリナックスプレス 青 SLN-MPH105B',
    maker:'https://www.kokuyo.com/stationery/category/stapler-punch/stapler/8158/',
    spec:{kind:'binder', binding:'pressure', staples:false, release:'rub', sheets:5}
  },
  {
    paths:['yamayuu/yj-3398'], title:'山崎実業 ストッパー付マグネットキッチンペーパーホルダー タワー (3398/3399)',
    maker:'https://www.yamajitsu.co.jp/products/241219',
    spec:{kind:'paperRoll', stopper:true, oneHand:true, magnet:true, diameterCm:12, heightCm:24}
  }
];
const index = new Map();
for (const {paths,title,maker,spec,brand} of records) {
  const draft = plan(spec,title,brand);
  if (!draft) continue;
  for (const path of paths) {
    const target = 'https://store.shopping.yahoo.co.jp/'+path+'.html';
    if (index.has(target)) throw new Error('Duplicate editorial listing');
    index.set(target, Object.freeze({ input:'C', origin:'editorial', provider:'yahoo',
      target, title, maker, fact:draft.fact, text:draft.text }));
  }
}
export function editorialSource(body, env) {
  if (env.PERSONAL_FIXTURES !== 'false' || body.provider !== 'yahoo' ||
      !['threads','instagram'].includes(body.channel) ||
      Object.keys(body).some(k => !['input','provider','target','channel','edited','action','reviewKey'].includes(k))) return null;
  const source = index.get(body.target) ?? permittedFeed(env,index).get(body.target);
  if (source) verifiedSources.add(source);
  return source ?? null;
}
export function editorialDraft(source) {
  if (!verifiedSources.has(source)) return null;
  return source.text;
}
export function editorialProducts(env) {
  return Array.from([...index.values(), ...permittedFeed(env,index).values()], ({title,target}) => ({title,target}));
}
