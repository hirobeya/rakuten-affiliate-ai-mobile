// Independent supplier export only. Never accept data, permissions or source URLs
// from the browser. A separate operator grant pins the exact reviewed bytes.
import { createHash } from 'node:crypto';
import { plan } from './scenes.mjs';
import { validateGeneric } from '../public/personal-state.mjs';

const categories = new Map([
  ['水筒','bottle'], ['針なしステープラー','binder'], ['キッチンペーパーホルダー','paperRoll'],
  ['折りたたみ傘','umbrella'], ['収納ボックス','box']
]);
const properties = new Map([
  ['容量',['ml','mL']], ['食洗機対応',['dishwasher',new Map([['全パーツ','all']])]],
  ['フタ',['lid']], ['パッキン',['gasket']], ['とじ方式',['binding',new Map([['圧着','pressure']])]],
  ['針使用',['staples']], ['外し方',['release',new Map([['硬い物でこする','rub']])]],
  ['コピー用紙とじ枚数',['sheets','枚']], ['ストッパー',['stopper']], ['片手カット',['oneHand']],
  ['マグネット',['magnet']], ['対応ロール直径',['diameterCm','cm']], ['対応ロール高さ',['rollHeightCm','cm']],
  ['収納時全長',['lengthCm','cm']], ['重量',['grams','g']], ['親骨の長さ',['ribCm','cm']],
  ['積み重ね',['stack']], ['積み重ね時の前開き',['front']], ['外寸幅',['widthCm','cm']],
  ['外寸奥行',['depthCm','cm']], ['外寸高さ',['heightCm','cm']]
]);
function structure(row) {
  if (row['@type'] !== 'Product' || !categories.has(row.category) || !Array.isArray(row.additionalProperty)) return null;
  const spec = {kind:categories.get(row.category)};
  for (const entry of row.additionalProperty) {
    const field = properties.get(entry.name);
    if (!field || entry['@type'] !== 'PropertyValue') return null;
    let [key,unit] = field;
    if (key === 'rollHeightCm' && spec.kind !== 'paperRoll' || key === 'heightCm' && spec.kind !== 'box') return null;
    if (key === 'rollHeightCm') key = 'heightCm';
    if (Object.hasOwn(spec,key)) return null;
    if (typeof unit === 'string') {
      if (entry.unitText !== unit || !Number.isSafeInteger(entry.value) || entry.value <= 0) return null;
      spec[key] = entry.value;
    } else {
      if (entry.unitText !== undefined) return null;
      spec[key] = unit ? unit.get(entry.value) : entry.value;
    }
  }
  return spec;
}

const listing = /^https:\/\/store\.shopping\.yahoo\.co\.jp\/[\w-]+\/[\w-]+\.html$/;
// For an independent licensed export, arbitrary categories can use verified
// measurements, without adding a category or SKU to the code.
function genericSpec(row,title) {
  if (row['@type'] !== 'Product' || typeof row.category !== 'string' ||
      !/^[\p{L}\p{N}・ー ]{1,40}$/u.test(row.category) || !Array.isArray(row.additionalProperty)) return null;
  const fields = new Map();
  const units = {重量:['g','kg'],容量:['mL','L'],外寸幅:['mm','cm'],外寸奥行:['mm','cm'],外寸高さ:['mm','cm']};
  for (const entry of row.additionalProperty) {
    if (entry?.name==='機能') {
      if (entry['@type']!=='PropertyValue' || fields.has('機能') || entry.unitText!==undefined || typeof entry.value!=='string') return null;
      fields.set('機能',entry);
      continue;
    }
    if (!entry || entry['@type'] !== 'PropertyValue' || !Object.hasOwn(units,entry.name) ||
        fields.has(entry.name) || !units[entry.name].includes(entry.unitText) ||
        typeof entry.value !== 'number' || !Number.isFinite(entry.value) || entry.value <= 0) return null;
    fields.set(entry.name,entry);
  }
  const dims = ['外寸幅','外寸奥行','外寸高さ'].map(k=>fields.get(k));
  if (dims.some(Boolean) && (!dims.every(Boolean) || !dims.every(d=>d.unitText===dims[0].unitText))) return null;
  const measures = [];
  if (fields.has('機能')) measures.push({label:'機能',value:fields.get('機能').value});
  if (dims.every(Boolean)) measures.push({label:'外寸',value:'幅'+dims[0].value+'×奥行'+dims[1].value+'×高さ'+dims[2].value+dims[0].unitText});
  for (const label of ['容量','重量']) if (fields.has(label)) {
    const {value,unitText} = fields.get(label);
    measures.push({label,value:String(value)+unitText});
  }
  const [field,...additional] = measures;
  const spec = {kind:'generic',model:row.model.toUpperCase(),field,...(additional.length ? {additional} : {})};
  return validateGeneric(title,spec,true) ? spec : null;
}
function prepare(row, host) {
  if (typeof row.brand !== 'string' || !/^[\p{L}\p{N} -]{1,32}$/u.test(row.brand) ||
      typeof row.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{1,39}$/.test(row.model)) return null;
  const title = [row.brand,row.category,row.model].join(' ');
  if (title.normalize('NFKC') !== title || row.name !== title) return null;
  const spec = categories.has(row.category) ? structure(row) : genericSpec(row,title);
  if (!spec) return null;
  const maker = new URL(row.url);
  if (maker.protocol !== 'https:' || maker.host !== host || maker.username || maker.password ||
      maker.search || maker.hash || maker.href !== row.url) return null;
  const draft = plan(spec,title,row.brand);
  return draft && {title, maker:maker.href, text:draft.text, fact:draft.fact.startsWith(title) ? draft.fact : title+'。'+draft.fact};
}

// GTIN identifiers are used only to join catalogue navigation to independently
// licensed facts. The merchant's description is never part of the draft.
export function validGTIN(value) {
  if (typeof value !== 'string' || !/^(?:\d{8}|\d{13})$/.test(value) || /^0+$/.test(value)) return false;
  const digits = [...value].map(Number);
  const check = digits.pop();
  return (10-digits.reverse().reduce((sum,d,i)=>sum+d*(i%2===0?3:1),0)%10)%10 === check;
}
function readFeed(env, reserved) {
  const empty = {listings:new Map(), gtins:new Map(), models:new Map()};
  if (env?.PERSONAL_FIXTURES !== 'false' || !env.PERSONAL_SUPPLIER_JSON || !env.PERSONAL_SUPPLIER_GRANT) return empty;
  try {
    const raw = env.PERSONAL_SUPPLIER_JSON;
    const grant = JSON.parse(env.PERSONAL_SUPPLIER_GRANT);
    if (grant.source !== 'independent-supplier' || !grant.license?.trim() ||
        !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(grant.host) ||
        /(^|\.)(yahoo\.co\.jp|rakuten\.co\.jp|yahooapis\.jp|rakuten\.ne\.jp|icecat\.(?:biz|com)|iceclog\.com)$/.test(grant.host) ||
        !Number.isSafeInteger(grant.until) || grant.until <= Date.now() ||
        !['analysis','generation','cache','storage','social','affiliate','threads','instagram'].every(k=>grant[k] === true) ||
        createHash('sha256').update(raw).digest('hex') !== grant.sha256) return empty;
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return empty;
    const listings = new Map(), gtins = new Map(), models = new Map(), seen = new Set(), seenGTIN = new Set();
    for (const row of rows) {
      if (!row || typeof row !== 'object') return empty;
      const target = row.offers?.url;
      const gtin = row.gtin;
      if (target === undefined && gtin === undefined) return empty;
      if (target !== undefined) {
        if (typeof target !== 'string' || !listing.test(target) || seen.has(target) || reserved.has(target)) return empty;
        seen.add(target);
      }
      if (gtin !== undefined) {
        if (!validGTIN(gtin) || seenGTIN.has(gtin)) return empty;
        seenGTIN.add(gtin);
      }
      const data = prepare(row,grant.host);
      if (!data) continue;
      const source = {...data,grantHash:grant.sha256,provider:'yahoo',input:'C',origin:'supplier'};
      // Exact identity matching additionally supports licensed records for which
      // the catalogue did not provide a JAN. Duplicate identity is ambiguous.
      const identity=JSON.stringify([row.brand,row.category,row.model.toUpperCase()]);
      const modelKey=createHash('sha256').update(JSON.stringify([grant.sha256,identity])).digest('hex');
      models.set(modelKey,models.has(modelKey)?null:Object.freeze({...source,brand:row.brand,model:row.model,category:row.category,gtin}));
      if (target) listings.set(target,Object.freeze({...source,target}));
      if (gtin) gtins.set(gtin,Object.freeze({...source,gtin,brand:row.brand,model:row.model,category:row.category}));
    }
    return {listings,gtins,models};
  } catch { return empty; }
}


export const permittedFeed = (env,reserved) => readFeed(env,reserved).listings;
export const permittedGTINs = (env,reserved) => readFeed(env,reserved).gtins;
export const permittedModels = (env,reserved) => readFeed(env,reserved).models;
