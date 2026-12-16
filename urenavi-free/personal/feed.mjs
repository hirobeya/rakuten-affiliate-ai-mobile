// Independent supplier export only. Never accept data, permissions or source URLs
// from the browser. A separate operator grant pins the exact reviewed bytes.
import { createHash } from 'node:crypto';
import { plan } from './scenes.mjs';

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
function prepare(row, host) {
  const spec = structure(row);
  if (!spec || typeof row.brand !== 'string' || !/^[\p{L}\p{N} -]{1,32}$/u.test(row.brand) ||
      typeof row.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{1,39}$/.test(row.model)) return null;
  const title = [row.brand,row.category,row.model].join(' ');
  if (title.normalize('NFKC') !== title || row.name !== title) return null;
  const maker = new URL(row.url);
  if (maker.protocol !== 'https:' || maker.host !== host || maker.username || maker.password ||
      maker.search || maker.hash || maker.href !== row.url) return null;
  const draft = plan(spec,title,row.brand);
  return draft && {title, maker:maker.href, text:draft.text, fact:draft.fact.startsWith(title) ? draft.fact : title+'。'+draft.fact};
}

export function permittedFeed(env, reserved) {
  const empty = new Map();
  if (env?.PERSONAL_FIXTURES !== 'false' || !env.PERSONAL_SUPPLIER_JSON || !env.PERSONAL_SUPPLIER_GRANT) return empty;
  try {
    const raw = env.PERSONAL_SUPPLIER_JSON;
    const grant = JSON.parse(env.PERSONAL_SUPPLIER_GRANT);
    if (grant.source !== 'independent-supplier' || !grant.license?.trim() ||
        !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(grant.host) ||
        /(^|\.)(yahoo\.co\.jp|rakuten\.co\.jp|yahooapis\.jp|rakuten\.ne\.jp)$/.test(grant.host) ||
        !Number.isSafeInteger(grant.until) || grant.until <= Date.now() ||
        !['analysis','generation','cache','storage','social','affiliate','threads','instagram'].every(k=>grant[k] === true) ||
        createHash('sha256').update(raw).digest('hex') !== grant.sha256) return empty;
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return empty;
    const result = new Map(), seen = new Set();
    for (const row of rows) {
      const target = row.offers?.url;
      if (typeof target !== 'string' || !listing.test(target) || seen.has(target) || reserved.has(target)) return empty;
      seen.add(target);
      const data = prepare(row,grant.host);
      if (data) result.set(target,Object.freeze({...data,grantHash:grant.sha256,target,provider:'yahoo',input:'C',origin:'supplier'}));
    }
    return result;
  } catch { return empty; }
}
