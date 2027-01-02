// Statutory/contractual approval is distinct from permission to search.
// Only the server may mint a short-lived proof from a live catalogue record.
// Neither catalogue text nor the proof is saved, or sent to an external AI.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const listing = /^https:\/\/store\.shopping\.yahoo\.co\.jp\/[\w-]+\/[\w.-]+\.html$/u;
const channels = ['threads', 'instagram'];
const fields = ['analysis', 'generation', 'social', 'affiliate'];
const noPersist = ['cache', 'storage', 'externalAi'];
const maxBytes = 6000;
const grantHash = grant => createHash('sha256').update(JSON.stringify(grant)).digest('hex');
function grantFor(env, now) {
  if (env.PERSONAL_FIXTURES !== 'false' || env.URENAVI_FREE_YAHOO_TERMS_CONFIRMED !== 'true' ||
      !env.PERSONAL_GITHUB_CLIENT_SECRET || !env.PERSONAL_YAHOO_COPY_GRANT) return null;
  try {
    const g = JSON.parse(env.PERSONAL_YAHOO_COPY_GRANT);
    if (g.provider !== 'yahoo' || typeof g.reference !== 'string' || !g.reference.trim() ||
        !Number.isSafeInteger(g.until) || g.until <= now ||
        !fields.every(k=>g[k]===true) || !noPersist.every(k=>g[k]===false) ||
        !Array.isArray(g.channels) || !g.channels.length || !g.channels.every(c=>channels.includes(c))) return null;
    return g;
  } catch { return null; }
}
const sign = (secret, value) => createHmac('sha256',secret).update('personal-api-copy-v1:'+value).digest('hex');
const validText = (s,max) => typeof s==='string' && s.trim().length>0 && s.length<=max && !/[\u0000-\u0008\u000b-\u001f\u007f\p{Cf}]/u.test(s);

export function apiCopyAvailable(env, now=Date.now()) { return Boolean(grantFor(env,now)); }
export function apiCopyProof(product,env,owner,now=Date.now()) {
  const g=grantFor(env,now);
  if (!g || !owner || product?.source!=='yahoo' || !listing.test(product.productUrl) ||
      !validText(product.title,120) || !validText(product.description,4000) ||
      Buffer.byteLength(product.description,'utf8')>maxBytes) return null;
  const payload={owner,provider:'yahoo',target:product.productUrl,title:product.title,fact:product.description,
    until:Math.min(now+15*60*1000,g.until),grantHash:grantHash(g)};
  const encoded=Buffer.from(JSON.stringify(payload),'utf8').toString('base64url');
  if (encoded.length>11500) return null;
  return encoded+'.'+sign(env.PERSONAL_GITHUB_CLIENT_SECRET,encoded);
}
export function apiCopySource(body,env,owner,now=Date.now()) {
  const g=grantFor(env,now);
  if (!g || !owner || body.input!=='A' || body.provider!=='yahoo' || !g.channels.includes(body.channel) ||
      Object.keys(body).some(k=>!['input','provider','channel','target','sourceProof','edited','action','reviewKey'].includes(k)) ||
      !listing.test(body.target) || typeof body.sourceProof!=='string' || body.sourceProof.length>11600) return null;
  const [encoded,sig,...rest]=body.sourceProof.split('.');
  if (rest.length || !/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[a-f0-9]{64}$/.test(sig??'')) return null;
  if (!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(sign(env.PERSONAL_GITHUB_CLIENT_SECRET,encoded),'hex'))) return null;
  try {
    const p=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8'));
    if (p.owner!==owner || p.provider!==body.provider || p.target!==body.target || p.grantHash!==grantHash(g) ||
        !Number.isSafeInteger(p.until) || p.until<=now || !validText(p.title,120) || !validText(p.fact,4000) ||
        Buffer.byteLength(p.fact,'utf8')>maxBytes) return null;
    return {input:'A',origin:'api',provider:p.provider,target:p.target,title:p.title,fact:p.fact,
      grantHash:p.grantHash,permissions:{analysis:true,generation:true,social:true}};
  } catch { return null; }
}

// Recognize explicit function-to-purpose relations already present in the
// catalogue record. This is a grammar, not a product/category allowlist.
// A claim with qualifications, alternatives, or other product references is
// deliberately left for the existing stronger evidence-review path.
export function explicitApiRelation(item) {
  const text=String(item.itemCaption??'').normalize('NFKC');
  const title=String(item.itemName??'').normalize('NFKC').trim();
  if (!title || /関連商品|検索用|交換用|互換|対応機種|別モデル|バリエーション|選べる|いずれか|タイプによ|非対応|使用不可|できません|できない|場合により/u.test(text+' '+title)) return null;
  const risky=/最安|必ず|絶対|安全|安心|保証|効果|治る|改善|予防|除菌|殺菌|医療|疲労|痛み|送料無料|発送|ランキング|受賞|http|当店|弊社|最高|最強|100%|別売|一部|のみ|限定/u;
  for (const line of text.split(/[。\n！？]/u)) {
    const claim=line.trim().replace(/^[・●\s]+/u,'');
    if (claim.length<16 || claim.length>84 || risky.test(claim)) continue;
    const m=claim.match(/^(?<feature>[^、。]{4,40}?)(?:で|により)[、]?(?<context>[\p{L}ー・]{2,20})に合わせて(?<action>[\p{L}ー・]{2,16})できます$/u);
    if (!m || /(?:これ|それ|この|その|他の|本品|商品)/u.test(m.groups.context+m.groups.feature)) continue;
    const {feature,context,action}=m.groups;
    // The scene is an invitation to compare, not an extra product claim.
    const original='いつも同じ条件で'+action+'するとは限らないもの。\n\n'+title+'\n'+feature+'で、'+context+'に合わせて'+action+'できます。\n\n'+context+'が変わる場面も考えて選びたい方に。';
    return {text:original,proof:{literal:{quote:claim+'。'}}};
  }
  return null;
}
