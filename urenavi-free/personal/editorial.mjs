import { permittedFeed, permittedGTINs, permittedModels, validGTIN } from './feed.mjs';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import rakuten from '../lib/rakuten.js';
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
    paths, title:'サーモス 真空断熱ケータイマグ JNL-S'+ml, brand:'サーモス', category:'真空断熱ケータイマグ',
    maker:'https://www.thermos.jp/product/series/jnl-s00.html',
    spec:{kind:'bottle', ml, dishwasher:'all', lid:true, gasket:true}
  })),
  {
    paths:['otogizakka/nof627ed7539'], title:'コクヨ ハリナックスプレス 青 SLN-MPH105B', brand:'コクヨ', category:'ハリナックスプレス',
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
const canonical = new Map();
const normalize = value => value.normalize('NFKC').toUpperCase();
// Numeric model identifiers distinguish products; nonnumeric color and series codes do not.
const modelTokens = title => [...new Set(normalize(title).match(/(?<![A-Z0-9-])[A-Z]{1,8}-[A-Z0-9]{2,20}(?:-[A-Z0-9]{1,8})?(?![A-Z0-9-])/gu) ?? [])].filter(token=>/\d/.test(token));
for (const {paths,title,maker,spec,brand,category} of records) {
  const draft = plan(spec,title,brand);
  if (!draft) continue;
  // Index independently verified evidence by identity, not by seller URL.
  // Ambiguous multi-model records remain exact-listing only.
  const models=modelTokens(title);
  if (brand && category && models.length===1) {
    const source=Object.freeze({input:'C',origin:'editorial',provider:'yahoo',title,maker,fact:draft.fact,text:draft.text});
    const key=createHash('sha256').update(JSON.stringify([source,brand,category,models[0]])).digest('hex');
    canonical.set(key,{source,brand:normalize(brand),category:normalize(category),model:models[0],ml:spec.ml});
  }
  for (const path of paths) {
    const target = 'https://store.shopping.yahoo.co.jp/'+path+'.html';
    if (index.has(target)) throw new Error('Duplicate editorial listing');
    index.set(target, Object.freeze({ input:'C', origin:'editorial', provider:'yahoo',
      target, title, maker, fact:draft.fact, text:draft.text }));
  }
}
const listing = /^https:\/\/store\.shopping\.yahoo\.co\.jp\/[\w-]+\/[\w.-]+\.html$/;
const rakutenListing = /^https:\/\/item\.rakuten\.co\.jp\/[\w-]+\/[\w.-]+\/$/;
const providerOf = target => typeof target==='string' && (listing.test(target)?'yahoo':rakutenListing.test(target)?'rakuten':null);
const bridgeOwner='github:53428262';
function matchSignature(secret, owner, target, source) {
  return createHmac('sha256',secret).update(JSON.stringify(['independent-gtin-v1',owner,target,source.gtin,source.grantHash])).digest('hex');
}
function modelSignature(secret,owner,target,key) {
  return createHmac('sha256',secret).update(JSON.stringify(['independent-model-v1',owner,target,key])).digest('hex');
}
function matchModel(p,env,owner,licensed) {
  const title=normalize(p.title);
  const models=modelTokens(title);
  const ambiguous=/交換用|互換|対応機種|専用ケース|中古|ジャンク|部品|セット|いずれか|選べる|別売|オプション|カバー|レフィル|詰め替え|非対応|対応品|類似品/u.test(title);
  const capacities=[...title.matchAll(/(\d+(?:\.\d+)?)\s*(ML|L|リットル)(?![A-Z])/gu)].map(m=>Number(m[1])*(m[2]==='ML'?1:1000));
  const matches=[...canonical].filter(([,r])=>!ambiguous&&models.length===1&&r.model===models[0]&&title.includes(r.brand)&&title.includes(r.category)&&
    (r.ml===undefined||capacities.every(v=>v===r.ml)));
  // For arbitrary licensed categories, require the complete normalized
  // identity, not merely a partial model token. A different known JAN is
  // never overridden by a name match.
  const compact=value=>normalize(value).replace(/\s+/gu,'');
  for(const [key,source] of licensed){
    if(!source || (p.lookupJAN && p.lookupJAN!==source.gtin))continue;
    const same=compact(title)===compact(source.title);
    const model=normalize(source.model);
    // Exact full identity supports numeric-only models. For a longer seller
    // title, require a unique alphanumeric model and exact brand/category,
    // never a partial token or a different branded/accessory variant.
    const tokens=title.match(/[A-Z0-9-]+/g)??[];
    const brand=normalize(source.brand);
    const brandMatch=/^[A-Z0-9-]+$/.test(brand)?tokens.includes(brand):title.includes(brand);
    const namedModel=/[A-Z]/.test(model)&&/\d/.test(model)&&tokens.includes(model)&&
      tokens.filter(t=>/[A-Z]/.test(t)&&/\d/.test(t)).every(t=>t===model);
    const corroborated=!ambiguous&&brandMatch&&title.includes(normalize(source.category))&&namedModel;
    if(!same&&!corroborated)continue;
    matches.push([key,{source}]);
  }
  if(matches.length!==1)return null;
  const [key,r]=matches[0];
  return {independent:true,title:r.source.title,modelKey:key,match:{modelEvidence:key,signature:modelSignature(env.PERSONAL_GITHUB_CLIENT_SECRET,owner,p.productUrl,key)}};
}
export function supplierCoverage(env) {
  return {models:[...permittedModels(env,index).values()].filter(Boolean).length,gtins:permittedGTINs(env,index).size};
}
export function independentMatcher(env, owner) {
  if (!owner || !env.PERSONAL_GITHUB_CLIENT_SECRET || env.PERSONAL_FIXTURES !== 'false') return () => null;
  const available = permittedGTINs(env,index);
  const licensed = permittedModels(env,index);
  return (p,bridged=false) => {
  if (!p || providerOf(p.productUrl)!==p.source || typeof p.title!=='string' || !p.title.trim() ||
      p.title.length>300 || index.has(p.productUrl) ||
      /中古|ジャンク|展示品|アウトレット|レンタル|未使用品/u.test(p.title)) return null;
  if (p.source==='yahoo' ? p.lookupCondition!=='new' :
      p.source!=='rakuten' || !(rakuten.rakutenLiveConfigured(env)||bridged===true&&owner===bridgeOwner) ||
      (p.lookupCondition!==undefined&&p.lookupCondition!=='new')) return null;
  const source = validGTIN(p.lookupJAN) ? available.get(p.lookupJAN) : null;
  if (!source) return matchModel(p,env,owner,licensed);
  // Corroborate identity, never copy merchant specifications or seller claims.
  const title = p.title.normalize('NFKC').toUpperCase();
  const model = source.model.toUpperCase();
  const tokens = title.match(/[A-Z0-9-]+/g) ?? [];
  const brand = source.brand.normalize('NFKC').toUpperCase();
  const brandMatch = /^[A-Z0-9-]+$/.test(brand) ? tokens.includes(brand) : title.includes(brand);
  const conflicting = /^\d{4,12}$/.test(model) ? tokens.some(t=>/^\d{4,12}$/.test(t)&&t!==model&&t!==p.lookupJAN) :
    tokens.some(t=>/[A-Z]/.test(t)&&/\d/.test(t)&&t!==model&&t!==brand);
  if (conflicting || !brandMatch || !title.includes(source.category.normalize('NFKC').toUpperCase()) || !tokens.includes(model) ||
      /交換用|互換|対応機種|専用ケース|中古|ジャンク|部品|セット|いずれか|選べる/.test(title)) return null;
  return {independent:true,title:source.title,match:{gtin:source.gtin,signature:matchSignature(env.PERSONAL_GITHUB_CLIENT_SECRET,owner,p.productUrl,source)}};
  };
}
export const independentMatch = (p,env,owner,bridged=false) => independentMatcher(env,owner)(p,bridged);
export function editorialSource(body, env, owner) {
  if (env.PERSONAL_FIXTURES !== 'false' || providerOf(body.target)!==body.provider ||
      !['yahoo','rakuten'].includes(body.provider) || (body.provider==='rakuten' && (!body.match || owner!==bridgeOwner&&!rakuten.rakutenLiveConfigured(env))) ||
      !['threads','instagram'].includes(body.channel) ||
      Object.keys(body).some(k => !['input','provider','target','channel','edited','action','reviewKey','match'].includes(k))) return null;
  let source;
  if (body.match !== undefined) {
    const m = body.match;
    if (!owner || !env.PERSONAL_GITHUB_CLIENT_SECRET || !providerOf(body.target) ||
        !m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).length !== 2 || typeof m.signature !== 'string' || !/^[a-f0-9]{64}$/.test(m.signature)) return null;
    if (typeof m.modelEvidence==='string' && /^[a-f0-9]{64}$/.test(m.modelEvidence)) {
      const record=canonical.get(m.modelEvidence);
      const approved=record?.source ?? permittedModels(env,index).get(m.modelEvidence);
      if (!approved || !timingSafeEqual(Buffer.from(m.signature,'hex'),Buffer.from(modelSignature(env.PERSONAL_GITHUB_CLIENT_SECRET,owner,body.target,m.modelEvidence),'hex'))) return null;
      source=Object.freeze({...approved,provider:body.provider,target:body.target});
    } else {
      if (!validGTIN(m.gtin)) return null;
      const record = permittedGTINs(env,index).get(m.gtin);
      if (!record || !timingSafeEqual(Buffer.from(m.signature,'hex'),Buffer.from(matchSignature(env.PERSONAL_GITHUB_CLIENT_SECRET,owner,body.target,record),'hex'))) return null;
      source = Object.freeze({...record,provider:body.provider,target:body.target});
    }
  } else source = index.get(body.target) ?? permittedFeed(env,index).get(body.target);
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


