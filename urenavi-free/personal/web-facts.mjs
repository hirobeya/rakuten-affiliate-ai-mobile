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
const makers=[
  {brand:'タイガー',domain:'tiger-corporation.com',re:/タイガー|TIGER/i},
  {brand:'象印',domain:'zojirushi.co.jp',re:/象印|ZOJIRUSHI/i},
  {brand:'サーモス',domain:'thermos.jp',re:/サーモス|THERMOS/i},
];
export function webLookup(product,env,owner,now=Date.now()) {
  const title=norm(product?.title);
  if (!gate(env) || !owner || product?.source!=='yahoo' || !listing.test(product.productUrl) ||
      (product.lookupCondition && product.lookupCondition!=='new') || !title || title.length>120 || blocked.test(title)) return null;
  const models=[...new Set(title.toUpperCase().match(modelPattern)??[])];
  const gtin=validGTIN(product.lookupJAN)?product.lookupJAN:null;
  const brands=makers.filter(m=>m.re.test(title));
  const maker=brands.length===1 ? brands[0].brand : null;
  // Listings that combine multiple capacities do not identify a specific
  // purchasable variant, even when the provider reports one JAN.
  const capacities=new Set([...title.matchAll(/(\d+(?:\.\d+)?)\s*(ml|l|リットル)(?![a-z])/gi)].map(m=>Math.round(Number(m[1])*(/^ml$/i.test(m[2])?1:1000))));
  if (models.length>1 || (!gtin && models.length!==1) || capacities.size>1) return null;
  return {web:true,autoModel:models.length===1,modelKey:createHash('sha256').update(models[0]??gtin).digest('hex'),lookup:seal(env,{kind:'lookup',owner,target:product.productUrl,model:models[0]??null,gtin,maker,until:now+15*60000})};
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
  {key:'rate',re:/(?:毎分|1分間(?:に|あたり)?)[ ]*(約)?([1-9][\d,]{1,5})[ ]*回(?:の)?(?:高速)?(?:反復回転|往復運動|振動)/g, format:(m)=>'毎分'+(m[1]?'約':'')+m[2].replace(/,/g,'')+'回'+m[0].match(/反復回転|往復運動|振動/)[0], type:'motion'},
  {key:'brush',re:/([1-9]\d?)\s*(?:種(?:類)?(?:の)?)\s*(?:の)?ブラシ/g,format:m=>'ブラシ'+m[1]+'種類',type:'attachments'},
  {key:'pad',re:/([1-9]\d?)\s*種(?:類)?(?:の)?\s*(?:スポンジ)?パッド/g,format:m=>'パッド'+m[1]+'種類',type:'attachments'},
  {key:'capacity',re:/(?:実容量|容量)\s*[:：]?\s*(約)?(\d{1,4}(?:\.\d{1,3})?)\s*(mL|ml|ML|L|リットル)(?![a-z])/g,format:m=>'容量'+(m[1]?'約':'')+String(Number(m[2])*(/^(?:L|リットル)$/.test(m[3])?1000:1))+'mL',type:'capacity'},
  {key:'mass',re:/(?:本体重量|本体質量)\s*[:：]?\s*(約)?([1-9]\d{1,3})\s*g(?![a-z]|\s*[〜～])/g,format:m=>'本体重量'+(m[1]?'約':'')+m[2]+'g',type:'weight'},
  {key:'fold',re:/折りたたんで収納(?:できる|できます)/g,format:()=> '折りたたんで収納できる',type:'fold'},
  {key:'adjust',re:/(高さ|角度)を調整(?:できる|できます)/g,format:m=>m[1]+'を調整できる',type:'adjust'}
];
function factsFrom(r,identity) {
  const title=norm(r.title), snippet=norm(r.content), raw=norm(r.raw_content);
  const group=hostGroup(r.url);
  if (!group || !title || title.length>220 || blocked.test(title)) return null;
  const primary=identity.model??identity.gtin;
  const content=[snippet,raw.length<=60000?raw:''].filter(Boolean).join('\n');
  if (!content || !exact(title+' '+content+' '+r.url,primary)) return null;
  // Model/GTIN in a heading, URL or explicitly labelled identification field
  // anchors the page. Other model references are accepted only in a clearly
  // labelled accessory/compatibility sentence, never as specification evidence.
  const labelledModel=identity.model && new RegExp('(?:型番|品番|商品番号|型式)\\s*[:：]?\\s*'+identity.model+'(?![A-Z0-9-])','i').test(content);
  const labelledGTIN=identity.gtin && new RegExp('(?:JAN(?:コード)?|GTIN)\\s*[:：]?\\s*'+identity.gtin+'(?![0-9])','i');
  const labelled=labelledModel || (!identity.model && labelledGTIN?.test(content));
  if (!exact(title,primary) && !exact(r.url,primary) && !labelled) return null;
  const modelTokens=[...new Set(title.toUpperCase().match(modelPattern)??[])];
  if (identity.model ? modelTokens.some(m=>m!==identity.model) : modelTokens.length>1) return null;

  const related=/替え|交換|専用|対応機種|互換|アクセサリ|付属/u;
  const expectedModel=identity.model??modelTokens[0];
  const foreign = segment => (segment.toUpperCase().match(modelPattern)??[]).some(m=>expectedModel ? m!==expectedModel : !identity.model) && !related.test(segment);
  const foreignJAN = segment => identity.gtin && [...segment.matchAll(/(?:JAN(?:コード)?|GTIN)\s*[:：]?\s*(\d{8}|\d{13})(?!\d)/gi)].map(m=>m[1]).filter(validGTIN).some(v=>v!==identity.gtin);
  // Search passages are bounded to the source heading; full-page navigation,
  // related-product lists and tables with competing models are not evidence.
  // A multi-model passage is never used, even if it has the desired value.
  const safePassage = passage => passage && !/複数機種|機種によ|モデルによ|異なる仕様/u.test(passage) && !passage.split(/[。\n！？]/).some(x=>foreign(x)||foreignJAN(x));
  const passages=[];
  const anchored=exact(title,primary)||exact(r.url,primary);
  if ((anchored || (!identity.model && labelledGTIN?.test(snippet))) && safePassage(snippet)) passages.push(snippet);
  if (raw.length<=60000 && safePassage(raw) && (anchored || (identity.model ? exact(raw,primary) : labelledGTIN?.test(raw)))) passages.push(raw);
  if (!passages.length) return null;
  const jan=identity.gtin && exact(title+' '+passages.join(' ')+' '+r.url,identity.gtin);
  const segments=passages.join('\n').split(/[。\n！？]/);
  const facts=new Map();
  for (const f of generic) {
    const hits=new Set();
    for (const segment of segments) {
      if ((segment.toUpperCase().match(modelPattern)??[]).some(m=>identity.model && m!==identity.model)) continue;
      if (/非対応|できない|できません|ではな|不可|未満|以上|以下|異な|別売|比較|最大|最小|除く|含む|含ま|電池|バッテリー|本体のみ|付属品|変更|場合|オプション|対応機種/u.test(segment) || blocked.test(segment)) continue;
      for (const m of segment.matchAll(f.re)) hits.add(f.format(m));
    }
    if (hits.size>1) facts.set(f.key,{value:null,type:f.type});
    else if (hits.size===1) facts.set(f.key,{value:[...hits][0],type:f.type});
  }
  return {group,url:r.url,title,facts,jan,model:expectedModel};
}
// A manufacturer's own exact model entries are primary specification evidence.
// For a multi-model table, use only an exact model row or the matching column;
// never associate neighbouring variants' values with the selected model.
function officialFacts(r,identity) {
  const maker=makers.find(m=>m.brand===identity.maker);
  if (!maker || !identity.model || hostGroup(r.url)!==maker.domain) return null;
  const u=new URL(r.url), title=norm(r.title);
  if (!title || blocked.test(title) || /(?:^|\/)en(?:\/|$)/.test(u.pathname)) return null;
  const passages=[norm(r.content),norm(r.raw_content)].filter(x=>x.length&&x.length<=60000);
  const values=new Map([['capacity',new Set()],['mass',new Set()]]);
  const add=(key,v,label='')=>{
    const m=v.match(/^\[?\s*(\d{1,4}(?:\.\d{1,3})?)\s*(mL|ml|ML|L|リットル|kg|g)?\s*\]?$/);
    if (!m || !Number(m[1])) return;
    const unit=m[2]??label.match(/(?:mL|ml|ML|L|kg|g|リットル)(?=\)?$)/)?.[0];
    if(key==='capacity' && /^(?:mL|ml|ML|L|リットル)$/.test(unit??'')){
      values.get(key).add('容量'+String(Math.round(Number(m[1])*(/^(L|リットル)$/.test(unit)?1000:1)))+'mL');
    } else if(key==='mass' && /^(?:kg|g)$/.test(unit??'')){
      values.get(key).add('本体重量'+(/約/.test(label)?'約':'')+String(Math.round(Number(m[1])*(unit==='kg'?1000:1)))+'g');
    }
  };
  for(const passage of passages) {
    let header;
    for (const row of passage.split('\n')) {
      const cells=row.replace(/^\s*\||\|\s*$/g,'').split('|').map(x=>x.trim());
      if(cells.length<2) {header=undefined;continue;}
      if (/^(?:品番|型番|型式|商品番号|モデル)$/.test(cells[0])) {
        const models=cells.slice(1).filter(Boolean);
        const matches=models.map((v,i)=>v.toUpperCase()===identity.model?i:-1).filter(i=>i>=0);
        header=matches.length===1 && models.every(v=>/^[A-Z0-9-]{3,30}$/i.test(v))?{index:matches[0],count:models.length}:undefined;
      } else if (cells[0].toUpperCase()===identity.model && cells.length===2) {
        add('capacity',cells[1]);
      } else if (header) {
        const vals=cells.slice(1).filter(Boolean);
        if(vals.length!==header.count)continue;
        const label=cells[0];
        if(/^(?:実容量|容量)(?:\s*\(?\[?(?:mL|ml|L|リットル)\]?\)?)?$/.test(label)) add('capacity',vals[header.index],label);
        if(/^(?:本体重量|本体質量)(?:\s*\(?約?\s*(?:kg|g)\)?)?$/.test(label)) add('mass',vals[header.index],label);
      }
    }
  }
  const single=factsFrom(r,identity);
  const facts=single?.facts??new Map();
  for (const [key,observed] of values) {
    const type=key==='mass'?'weight':'capacity';
    if(observed.size>1) facts.set(key,{value:null,type});
    if(observed.size===1){
      const value=[...observed][0];
      facts.set(key,{value:facts.has(key)&&facts.get(key).value!==value?null:value,type});
    }
  }
  if (!facts.size) return null;
  return {group:maker.domain,url:r.url,title,facts,jan:single?.jan??false,official:true};
}
export function corroborate(results,identity,diagnostics={}) {
  if (!Array.isArray(results) || !identity.model && !identity.gtin) return null;
  const sources=results.slice(0,10).map(r=>officialFacts(r,identity)??factsFrom(r,identity)).filter(Boolean);
  if (!identity.model && new Set(sources.map(s=>s.model).filter(Boolean)).size>1) return null;
  diagnostics.results=results.length;
  diagnostics.eligibleDomains=new Set(sources.map(s=>s.group)).size;
  diagnostics.factDomains=new Set(sources.filter(s=>s.facts.size).map(s=>s.group)).size;
  const verified=[];
  for (const f of generic) {
    const matched=sources.filter(s=>s.facts.has(f.key));
    const values=new Set(matched.map(s=>s.facts.get(f.key).value));
    const official=matched.some(s=>s.official);
    if (values.has(null) || values.size>1) return null;
    if (values.size!==1 || (!official && (new Set(matched.map(s=>s.group)).size<2 || (identity.gtin && !matched.some(s=>s.jan))))) continue;
    verified.push({key:f.key,value:[...values][0],type:f.type,urls:[...new Set(matched.map(s=>s.url))].slice(0,4)});
  }
  diagnostics.matchedFacts=verified.length;
  if (!verified.length) return null;
  // Product label comes from the independently corroborated identity, never
  // merchant promotional text. Require a shared short name from the headings.
  const id=identity.model??identity.gtin;
  // Names may occur before or after the identifier and alongside vendor
  // prefixes; find a shared Japanese label from independently matched pages.
  const supporting=sources.filter(s=>verified.some(f=>f.urls.includes(s.url)));
  const headings=supporting.map(s=>({group:s.group,words:s.title.replaceAll(id,' ').match(/[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー・＆&]{3,65}/gu)??[]}));
  const candidates=new Set();
  for (const h of headings) for (const word of h.words) {
    for (let size=Math.min(word.length,55);size>=5;size--) for(let i=0;i+size<=word.length;i++){
      const part=word.slice(i,i+size);
      if (headings.some(other=>other.group!==h.group&&other.words.some(w=>w.includes(part)))) candidates.add(part);
    }
  }
  const fallback=supporting.map(s=>s.title.split(id)[0].trim()).filter(s=>s.length>=3 && s.length<=65);
  const authoritative=supporting.filter(s=>s.official);
  const officialName=authoritative.map(s=>s.title.match(/真空断熱ボトル|ステンレスボトル|ステンレスマグ|ステンレスクールボトル|マグボトル|電気ケトル|電気ポット|水筒|タンブラー/u)?.[0]).find(Boolean)
    ?? authoritative.map(s=>{
      const path=new URL(s.url).pathname;
      if (/\/(?:vacuum-insulated-products|bottle|bottle_tumbler)\//.test(path)) return 'ボトル';
      if (/\/kettle-pot\//.test(path)) return '湯沸かし用品';
      return null;
    }).find(Boolean);
  // An exact manufacturer model with verified facts is itself a reliable
  // name. Do not discard it merely because the page title is a series label.
  const name=authoritative.length ? [identity.maker,officialName].filter(Boolean).join(' ') : [...candidates].sort((a,b)=>b.length-a.length)[0]??fallback.find(n=>fallback.filter(x=>x.includes(n)).length>=2);
  diagnostics.nameMatched=Boolean(name);
  if (!name) return null;
  const title=name+' '+id;
  const first=verified[0];
  const evidence=verified.map(f=>f.value).join('。')+'。';
  const choice=first.type==='motion' && verified.some(f=>f.key==='brush')?'掃除する場所に合わせて、ブラシの種類や電動ブラシの動き方も比べたいところ。':first.type==='motion'?'電動の道具を選ぶときは、動き方も比べておきたいところ。':first.type==='capacity'?'普段使う量に合うか、容量も気になりますね。':first.type==='weight'?'手に取って使う道具なら、重さも選ぶ基準の一つ。':first.type==='fold'?'使わないときの収納場所も気になりますね。':first.type==='adjust'?'使う場所や姿勢に合わせて、位置を調整したい方に。':'用途に合わせて使う部品を選びたい方に。';
  const text=choice+'\n\n'+title+'\n'+evidence+'\n\n'+(first.type==='motion'?'動き方を重視する方の候補に。':first.type==='capacity'?'いつもの使用量と照らし合わせたい方に。':first.type==='weight'?'持つときの重さを重視する方の候補に。':'使う場所に合わせて道具を選びたい方に。');
  return {title,fact:evidence,text,urls:[...new Set(verified.flatMap(f=>f.urls))].slice(0,5)};
}
export async function searchWeb({body,env,owner,command,send=fetch,now=Date.now()}) {
  const {target,lookup,recoverOnly=false}=body;
  const p=open(env,lookup,owner,target,'lookup',now);
  if (!p || typeof recoverOnly!=='boolean' || Object.keys(body).some(k=>!['target','lookup','recoverOnly'].includes(k))) return {state:'closed'};
  const date=new Date(now);
  const start=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1)/1000;
  const end=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1)/1000;
  const operation=JSON.stringify([owner,p.model,p.gtin,date.toISOString().slice(0,10)]);
  const result=await withReservation({unit:'tavily-free:'+createHash('sha256').update(env.PERSONAL_TAVILY_KEY).digest('hex'),start,end,remaining:1000,operation,command,now,recover:true,recoverOnly,
    send:async()=>{
      const response=await send('https://api.tavily.com/search',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(18000),
        headers:{Authorization:'Bearer '+env.PERSONAL_TAVILY_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({query:(p.model?[p.model]:[p.gtin]).filter(Boolean).map(x=>'"'+x+'"').join(' ')+(p.maker?' '+p.maker:'')+' 商品 仕様 メーカー',search_depth:'basic',auto_parameters:false,max_results:10,include_answer:false,include_raw_content:'text'})});
      if (!response.ok) throw new Error('search unavailable');
      const data=await response.json();
      if (!Array.isArray(data.results)) throw new Error('unknown result');
      const diagnostics={};
      return {match:corroborate(data.results,p,diagnostics),diagnostics};
    }});
  if (result.state!=='completed') return {state:result.state};
  if (!result.result?.match) return {state:'insufficient',diagnostics:result.result?.diagnostics};
  return {state:'completed',proof:seal(env,{kind:'facts',owner,target,until:now+24*60*60000,...result.result.match})};
}
export function webCopySource(body,env,owner,now=Date.now()) {
  if (body.input!=='C' || body.provider!=='yahoo' || !['threads','instagram'].includes(body.channel) ||
      Object.keys(body).some(k=>!['input','provider','target','channel','webProof','edited','action','reviewKey'].includes(k))) return null;
  const p=open(env,body.webProof,owner,body.target,'facts',now);
  return p?{input:'C',origin:'web',provider:'yahoo',target:body.target,title:p.title,fact:p.fact,text:p.text,maker:p.urls[0],sources:p.urls,assisted:true}:null;
}
