// Independent factual corroboration, not a catalogue-text generation prompt.
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { validGTIN } from './feed.mjs';
import { withReservation } from './reservation.mjs';
const listing = /^https:\/\/store\.shopping\.yahoo\.co\.jp\/[\w-]+\/[\w.-]+\.html$/u;
const modelPattern = /(?<![A-Z0-9-])[A-Z]{1,8}-[A-Z0-9]{2,15}(?:-[A-Z0-9]{1,8})?(?![A-Z0-9-])/g;
const blocked = /中古|互換|交換用|専用ケース|対応機種|ジャンク|別モデル|選べる|関連商品|別売|オプション|医療|治療|薬品/u;
const norm = v => typeof v==='string' ? v.normalize('NFKC').trim() : '';
const sign = (env,p) => createHmac('sha256',env.PERSONAL_GITHUB_CLIENT_SECRET).update('independent-web-v1:'+p).digest('hex');
const gate = e => e.PERSONAL_FIXTURES==='false' && e.URENAVI_FREE_YAHOO_TERMS_CONFIRMED==='true' &&
  e.PERSONAL_TAVILY_FREE_CONFIRMED==='true' && !!e.PERSONAL_TAVILY_KEY && !!e.PERSONAL_GITHUB_CLIENT_SECRET;
export const webAvailable = gate;
function seal(env,p) {
  const value=Buffer.from(JSON.stringify(p)).toString('base64url');
  return value+'.'+sign(env,value);
}
function open(env,token,owner,target,kind,now) {
  if (!gate(env) || !owner || !listing.test(target) || typeof token!=='string' || token.length>8000) return null;
  const [v,s,...rest]=token.split('.');
  if (rest.length || !/^[\w-]+$/.test(v) || !/^[a-f0-9]{64}$/.test(s??'') ||
      !timingSafeEqual(Buffer.from(s,'hex'),Buffer.from(sign(env,v),'hex'))) return null;
  try {
    const p=JSON.parse(Buffer.from(v,'base64url').toString('utf8'));
    return p.kind===kind && p.owner===owner && p.target===target && Number.isSafeInteger(p.until) && p.until>now ? p : null;
  } catch { return null; }
}
export function webLookup(product,env,owner,now=Date.now()) {
  const title=norm(product?.title);
  if (!gate(env) || !owner || product?.source!=='yahoo' || !listing.test(product.productUrl) ||
      (product.lookupCondition && product.lookupCondition!=='new') || !title || title.length>120 || blocked.test(title)) return null;
  const models=[...new Set(title.toUpperCase().match(modelPattern)??[])];
  const gtin=validGTIN(product.lookupJAN)?product.lookupJAN:null;
  if (models.length>1 || (!gtin && models.length!==1)) return null;
  return {web:true,lookup:seal(env,{kind:'lookup',owner,target:product.productUrl,model:models[0]??null,gtin,until:now+15*60000})};
}
function hostGroup(url) {
  try {
    const u=new URL(url);
    if (u.protocol!=='https:' || u.username || u.password || u.port || u.hostname.match(/(?:^|\.)(?:yahoo\.co\.jp|rakuten\.co\.jp|amazon\.co\.jp|amazon\.com|mercari\.com|youtube\.com|x\.com|facebook\.com)$/)) return null;
    const parts=u.hostname.split('.');
    if (parts.length<2 || !/^[a-z]{2,}$/.test(parts.at(-1))) return null;
    return parts.slice(/\.(?:co|ne|or|ac)\.jp$/.test(u.hostname)?-3:-2).join('.');
  } catch { return null; }
}
const exact = (text,id) => !id || new RegExp('(?<![A-Z0-9-])'+id+'(?![A-Z0-9-])','i').test(text);
const generic = [
  {key:'rate',re:/(?:毎分|1分間(?:に|あたり)?)[ ]*(約)?([1-9][\d,]{1,5})[ ]*回(?:の)?(?:反復回転|往復運動|振動)/g, format:(m)=>'毎分'+(m[1]?'約':'')+m[2].replace(/,/g,'')+'回'+m[0].match(/反復回転|往復運動|振動/)[0], type:'motion'},
  {key:'brush',re:/([1-9]\d?)\s*(?:種(?:類)?(?:の)?)\s*(?:の)?ブラシ/g,format:m=>'ブラシ'+m[1]+'種類',type:'attachments'},
  {key:'pad',re:/([1-9]\d?)\s*種(?:類)?(?:の)?\s*パッド/g,format:m=>'パッド'+m[1]+'種類',type:'attachments'},
  {key:'capacity',re:/(?:実容量|容量)\s*[:：]?\s*(約)?([1-9]\d{1,3})\s*(?:mL|ml|ML)(?![a-z])/g,format:m=>'容量'+(m[1]?'約':'')+m[2]+'mL',type:'capacity'},
  {key:'mass',re:/(?:本体重量|本体質量)\s*[:：]?\s*(約)?([1-9]\d{1,3})\s*g(?![a-z]|\s*[〜～])/g,format:m=>'本体重量'+(m[1]?'約':'')+m[2]+'g',type:'weight'}
];
function factsFrom(r,identity) {
  const title=norm(r.title), content=norm(r.content);
  const group=hostGroup(r.url);
  if (!group || !title || !content || title.length>220 || content.length>16000 ||
      !exact(title+' '+content,identity.model) || !exact(title+' '+content,identity.gtin) ||
      blocked.test(title) || /複数機種|機種によ|モデルによ|異なる仕様/u.test(content)) return null;
  // Only parse sentences which name the exact model/JAN, or product pages
  // whose heading identifies that model; ignore tables with alternate models.
  if (!exact(title,identity.model??identity.gtin) && !exact(content,identity.model??identity.gtin)) return null;
  const modelTokens=[...new Set((title+' '+content).toUpperCase().match(modelPattern)??[])];
  if (identity.model && modelTokens.some(m=>m!==identity.model)) return null;
  const facts=new Map();
  for (const f of generic) {
    const hits=new Set();
    for (const segment of content.split(/[。\n！？]/)) {
      if (/非対応|できない|できません|ではな|不可|未満|以上|以下|異な|別売|比較|最大|最小|除く|含む|含ま|電池|バッテリー|本体のみ|付属品|変更|場合|オプション|対応機種/u.test(segment) || blocked.test(segment)) continue;
      for (const m of segment.matchAll(f.re)) hits.add(f.format(m));
    }
    if (hits.size>1) facts.set(f.key,{value:null,type:f.type});
    else if (hits.size===1) facts.set(f.key,{value:[...hits][0],type:f.type});
  }
  return {group,url:r.url,title,facts};
}
export function corroborate(results,identity) {
  if (!Array.isArray(results) || !identity.model && !identity.gtin) return null;
  const sources=results.slice(0,5).map(r=>factsFrom(r,identity)).filter(Boolean);
  const verified=[];
  for (const f of generic) {
    const matched=sources.filter(s=>s.facts.has(f.key));
    const values=new Set(matched.map(s=>s.facts.get(f.key).value));
    if (values.has(null) || values.size!==1 || new Set(matched.map(s=>s.group)).size<2) continue;
    verified.push({key:f.key,value:[...values][0],type:f.type,urls:[...new Set(matched.map(s=>s.url))].slice(0,4)});
  }
  if (!verified.length) return null;
  // Product label comes from the independently corroborated identity, never
  // merchant promotional text. Require a shared short name from the headings.
  const id=identity.model??identity.gtin;
  const names=sources.map(s=>s.title.split(id)[0].replace(/^[【\[ ]+|[】\] ]+$/g,'').trim()).filter(s=>s.length>=3 && s.length<=65);
  const name=names.find(n=>names.filter(x=>x.includes(n)).length>=2);
  if (!name) return null;
  const title=name+' '+id;
  const first=verified[0];
  const evidence=verified.map(f=>f.value).join('。')+'。';
  const choice=first.type==='motion' && verified.some(f=>f.key==='brush')?'掃除する場所に合わせて、ブラシの種類や電動ブラシの動き方も比べたいところ。':first.type==='motion'?'電動の道具を選ぶときは、動き方も比べておきたいところ。':first.type==='capacity'?'普段使う量に合うか、容量も気になりますね。':first.type==='weight'?'手に取って使う道具なら、重さも選ぶ基準の一つ。':'用途に合わせて使う部品を選びたい方に。';
  const text=choice+'\n\n'+title+'\n'+evidence+'\n\n'+(first.type==='motion'?'動き方を重視する方の候補に。':first.type==='capacity'?'いつもの使用量と照らし合わせたい方に。':first.type==='weight'?'持つときの重さを重視する方の候補に。':'使う場所に合わせて道具を選びたい方に。');
  return {title,fact:evidence,text,urls:[...new Set(verified.flatMap(f=>f.urls))].slice(0,5)};
}
export async function searchWeb({body,env,owner,command,send=fetch,now=Date.now()}) {
  const {target,lookup}=body;
  const p=open(env,lookup,owner,target,'lookup',now);
  if (!p || Object.keys(body).some(k=>!['target','lookup'].includes(k))) return {state:'closed'};
  const date=new Date(now);
  const start=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1)/1000;
  const end=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1)/1000;
  const operation=JSON.stringify([owner,p.model,p.gtin,date.toISOString().slice(0,10)]);
  const result=await withReservation({unit:'tavily-free:'+createHash('sha256').update(env.PERSONAL_TAVILY_KEY).digest('hex'),start,end,remaining:1000,operation,command,now,
    send:async()=>{
      const response=await send('https://api.tavily.com/search',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(12000),
        headers:{Authorization:'Bearer '+env.PERSONAL_TAVILY_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({query:[p.model,p.gtin].filter(Boolean).map(x=>'"'+x+'"').join(' ')+' 商品 仕様 メーカー',search_depth:'basic',auto_parameters:false,max_results:5,include_answer:false,include_raw_content:false})});
      if (!response.ok) throw new Error('search unavailable');
      const data=await response.json();
      if (!Array.isArray(data.results)) throw new Error('unknown result');
      return corroborate(data.results,p);
    }});
  if (result.state!=='completed') return {state:result.state};
  if (!result.result) return {state:'insufficient'};
  return {state:'completed',proof:seal(env,{kind:'facts',owner,target,until:now+60*60000,...result.result})};
}
export function webCopySource(body,env,owner,now=Date.now()) {
  if (body.input!=='C' || body.provider!=='yahoo' || !['threads','instagram'].includes(body.channel) ||
      Object.keys(body).some(k=>!['input','provider','target','channel','webProof','edited','action','reviewKey'].includes(k))) return null;
  const p=open(env,body.webProof,owner,body.target,'facts',now);
  return p?{input:'C',origin:'web',provider:'yahoo',target:body.target,title:p.title,fact:p.fact,text:p.text,maker:p.urls[0],sources:p.urls,assisted:true}:null;
}
