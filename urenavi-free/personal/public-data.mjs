// CC0 structured facts: https://www.wikidata.org/wiki/Wikidata:Licensing
// No merchant descriptions, search account, LLM, or untrusted URL fetch.
import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
import {validGTIN} from './feed.mjs';
import {withReservation} from './reservation.mjs';
import rakuten from '../lib/rakuten.js';

const prefix='wikidata-public-v1';
const endpoint='https://query-next.wikidata.org/sparql';
const providerOf=u=>typeof u==='string'&&(/^https:\/\/store\.shopping\.yahoo\.co\.jp\/[\w-]+\/[\w.-]+\.html$/.test(u)?'yahoo':/^https:\/\/item\.rakuten\.co\.jp\/[\w-]+\/[\w.-]+\/$/.test(u)?'rakuten':null);
const allowed=(env,provider,owner,bridged)=>provider==='yahoo'?env.URENAVI_FREE_YAHOO_TERMS_CONFIRMED==='true':provider==='rakuten'&&(rakuten.rakutenLiveConfigured(env)||(bridged===true&&owner==='github:53428262'));
export const publicDataAvailable=e=>e.PERSONAL_FIXTURES==='false'&&e.PERSONAL_WIKIDATA_ENABLED==='true'&&Boolean(e.PERSONAL_GITHUB_CLIENT_SECRET);
const sig=(env,value)=>createHmac('sha256',env.PERSONAL_GITHUB_CLIENT_SECRET).update(prefix+':'+value).digest('hex');
function seal(env,p){const value=Buffer.from(JSON.stringify(p)).toString('base64url');return prefix+'.'+value+'.'+sig(env,value);}
export const isPublicDataToken=token=>typeof token==='string'&&token.startsWith(prefix+'.');
function open(env,token,owner,target,kind,now){
  if(!publicDataAvailable(env)||!owner||!isPublicDataToken(token)||token.length>8000)return null;
  const [k,v,s,...rest]=token.split('.');
  if(rest.length||k!==prefix||!/^[\w-]+$/.test(v)||!/^[a-f0-9]{64}$/.test(s??'')||!timingSafeEqual(Buffer.from(s,'hex'),Buffer.from(sig(env,v),'hex')))return null;
  try{const p=JSON.parse(Buffer.from(v,'base64url').toString());return p.kind===kind&&p.owner===owner&&p.target===target&&p.until>now&&allowed(env,providerOf(target),owner,p.bridged)?p:null;}catch{return null;}
}
const normalize=v=>typeof v==='string'?v.normalize('NFKC').trim():'';
const modelRE=/(?<![A-Z0-9-])[A-Z]{1,8}-[A-Z0-9]{2,15}(?:-[A-Z0-9]{1,8})?(?![A-Z0-9-])/g;
const exact=(s,m)=>new RegExp('(?<![A-Z0-9-])'+m+'(?![A-Z0-9-])','i').test(s);
const blocked=/中古|互換|交換用|専用ケース|対応機種|ジャンク|別モデル|選べる|関連商品|別売|オプション|医療|治療|薬品|セット品|欠品|アウトレット|未使用品/u;
export function publicDataLookup(product,env,owner,now=Date.now(),bridged=false){
  const title=normalize(product?.title);
  if(!publicDataAvailable(env)||!owner||providerOf(product?.productUrl)!==product?.source||!allowed(env,product.source,owner,bridged)||!title||title.length>300||blocked.test(title)||(product.lookupCondition&&product.lookupCondition!=='new'))return null;
  const models=[...new Set([...(title.toUpperCase().match(modelRE)??[]),...Array.from(title.toUpperCase().matchAll(/(?:型番|品番|型式|モデル)\s*[:：]?\s*([A-Z0-9]{4,24})(?![A-Z0-9-])/g),m=>m[1]).filter(m=>/[A-Z]/.test(m)&&/\d/.test(m))])];
  const gtin=validGTIN(product.lookupJAN)?product.lookupJAN:null;
  if(models.length>1||(!gtin&&models.length!==1))return null;
  const model=models[0]??null;
  return {web:true,autoModel:true,modelKey:createHash('sha256').update(gtin??model).digest('hex'),lookup:seal(env,{kind:'lookup',owner,target:product.productUrl,title,model,gtin,bridged,until:now+15*60000})};
}
const props={P2067:'本体重量',P2049:'幅',P2048:'高さ',P2043:'長さ'};
function queryFor(p){
  // Only checked identifiers are sent, never the buyer, listing URL or merchant title.
  const ids=p.gtin?[p.gtin,p.gtin.padStart(14,'0')]:[p.model];
  return `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX p: <http://www.wikidata.org/prop/>
PREFIX ps: <http://www.wikidata.org/prop/statement/>
PREFIX psv: <http://www.wikidata.org/prop/statement/value/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX pr: <http://www.wikidata.org/prop/reference/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT DISTINCT ?item ?label ?brand ?website ?model ?field ?amount ?unit ?ref ?qualifier WHERE {
 VALUES ?identifier { ${[...new Set(ids)].map(v=>JSON.stringify(v)).join(' ')} }
 ?item wdt:${p.gtin?'P3962':'P13802'} ?identifier .
 OPTIONAL { ?item wdt:P13802 ?model }
 OPTIONAL { ?item rdfs:label ?label FILTER(LANG(?label) IN ("ja","en")) }
 OPTIONAL { ?item wdt:P176 ?manufacturer .
  OPTIONAL { ?manufacturer rdfs:label ?brand FILTER(LANG(?brand) IN ("ja","en")) }
  OPTIONAL { ?manufacturer wdt:P856 ?website }
 }
 OPTIONAL {
 VALUES (?field ?predicate ?valuePredicate) {
  ${Object.keys(props).map(k=>`("${k}" p:${k} psv:${k})`).join(' ')}
 }
 ?item ?predicate ?statement . ?statement wikibase:rank ?rank ; ?valuePredicate ?quantity .
 FILTER(?rank != wikibase:DeprecatedRank)
 ?quantity wikibase:quantityAmount ?amount ; wikibase:quantityUnit ?unit .
 OPTIONAL { ?statement ?qualifier ?qualifierValue FILTER(STRSTARTS(STR(?qualifier),"http://www.wikidata.org/prop/qualifier/")) }
 OPTIONAL { ?statement prov:wasDerivedFrom ?reference . ?reference pr:P854 ?ref }
 }
} LIMIT 121`;
}
const val=(row,k)=>row?.[k]?.value;
function host(raw){
  try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/^[a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname)?u.hostname.replace(/^www\./,''):null;}catch{return null;}
}
function official(ref,website){
  const a=host(ref),b=host(website);
  return a&&b&&(a===b||a.endsWith('.'+b))&&!/\.(?:amazon|rakuten|yahoo)\./.test('.'+a+'.')&&!/(?:^|\.)(?:wikidata\.org|wikipedia\.org|icecat\.biz|icecat\.com)$/.test(a)&&new URL(ref).pathname!=='/';
}
const qid=value=>/^https?:\/\/www\.wikidata\.org\/entity\/Q\d+$/.test(value??'')?value.split('/').at(-1):null;
function publicCopy(title,evidence){
  return ['使う場所に合うサイズか、今使っているものと比べてから選びたいですね。',title+'。'+evidence,'普段使うものと本体の寸法を比べ、必要な大きさを基準に選びたい方に。'].join('\n\n');
}
export function publicDataMatch(rows,p){
  if(rows.length===0||rows.length>=121)return null;
  const identities=new Set(rows.map(r=>qid(val(r,'item'))));
  if(identities.size!==1||identities.has(null))return null;
  const brands=[...new Set(rows.map(r=>normalize(val(r,'brand'))).filter(Boolean))];
  if(!brands.some(b=>b.length>=2&&p.title.toUpperCase().includes(b.toUpperCase())))return null;
  const models=[...new Set(rows.map(r=>normalize(val(r,'model')).toUpperCase()).filter(Boolean))];
  if(p.model&&models.some(m=>m!==p.model))return null;
  if(!p.gtin&&(!p.model||models.length!==1||models[0]!==p.model))return null;
  const labels=[...new Set(rows.map(r=>normalize(val(r,'label'))).filter(l=>l&&l.length<=100&&!blocked.test(l)&&(!p.model||exact(l,p.model))))];
  const label=labels.find(l=>/[\p{Script=Han}\p{Script=Katakana}]/u.test(l))??labels[0];
  if(!label||/[\p{Cc}\p{Cf}]/u.test(label))return null;
  const facts=new Map(),refs=new Set(),seen=new Map();
  for(const row of rows){
    const field=val(row,'field'),u=qid(val(row,'unit')),raw=val(row,'amount');
    if(!Object.hasOwn(props,field))continue;
    if(val(row,'qualifier'))return null;
    if(typeof raw!=='string'||!/^\+?\d+(?:\.\d+)?$/.test(raw))return null;
    const factor=field==='P2067'?({Q11570:1000,Q41803:1})[u]:({Q174728:10,Q174789:1,Q11573:1000})[u];
    if(!factor)return null;
    const converted=Number(raw)*factor;
    const amount=Number(converted.toFixed(3));
    if(!Number.isFinite(amount)||Math.abs(converted-amount)>1e-8||amount<=0||amount>1000000)return null;
    if(seen.has(field)&&seen.get(field)!==amount)return null;
    seen.set(field,amount);
    const ref=val(row,'ref');
    if(typeof ref==='string'&&ref.length<=500&&official(ref,val(row,'website'))){
      facts.set(field,amount);refs.add(ref);
    }
  }
  // Two distinct corroborated measurements, not a name-only or unreferenced match.
  if(facts.size<2)return null;
  const evidence=[...facts].sort().map(([k,n])=>k==='P2067'?'本体重量'+n+'g':'本体'+props[k]+n+'mm').join('。')+'。';
  const text=publicCopy(label,evidence);
  return text?{title:label,fact:evidence,urls:[...refs].slice(0,4).concat('https://www.wikidata.org/wiki/'+[...identities][0])}:null;
}
export async function searchPublicData({body,env,owner,command,send=fetch,now=Date.now()}){
  const p=open(env,body.lookup,owner,body.target,'lookup',now),recoverOnly=body.recoverOnly??false;
  if(!p||typeof recoverOnly!=='boolean'||Object.keys(body).some(k=>!['lookup','target','recoverOnly'].includes(k)))return {state:'closed'};
  const d=new Date(now);
  const result=await withReservation({unit:prefix,start:Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1)/1000,end:Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)/1000,remaining:60,operation:JSON.stringify([p.gtin??p.model]),command,now,recover:true,recoverOnly,minimumIntervalSeconds:2,intentRetentionSeconds:30*86400,send:async()=>{
    const response=await send(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(13000),headers:{'User-Agent':'UrenaviPersonal/1.0 (https://urenavi-personal.hirobeya.workers.dev/)','Accept':'application/sparql-results+json','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({query:queryFor(p),timeout:'10s'})});
    if(response.status===429)throw Error('provider 429');
    if(!response.ok)throw Error('unknown result');
    const raw=await response.text();if(raw.length>256000)throw Error('unknown result');
    const data=JSON.parse(raw),rows=data?.results?.bindings;
    if(!Array.isArray(rows)||rows.length>121||rows.some(r=>!r||typeof r!=='object'||!qid(val(r,'item'))))throw Error('unknown result');
    return rows;
  }});
  if(result.state!=='completed')return {state:result.state,reason:result.reason};
  const match=publicDataMatch(result.result,p);
  if(!match)return {state:'insufficient',diagnostics:{route:'public-data',results:new Set(result.result.map(r=>val(r,'item'))).size,officialAvailable:false}};
  return {state:'completed',proof:seal(env,{kind:'facts',owner,target:p.target,bridged:p.bridged,until:now+24*3600000,...match})};
}
export function publicDataCopySource(body,env,owner,now=Date.now()){
  if(body.input!=='C'||providerOf(body.target)!==body.provider||!['threads','instagram'].includes(body.channel)||Object.keys(body).some(k=>!['input','provider','target','channel','webProof','edited','action','reviewKey'].includes(k)))return null;
  const p=open(env,body.webProof,owner,body.target,'facts',now);
  const text=p&&publicCopy(p.title,p.fact);
  return text?{input:'C',origin:'web',provider:body.provider,target:body.target,title:p.title,fact:p.fact,text,maker:p.urls[0],sources:p.urls,assisted:true}:null;
}
