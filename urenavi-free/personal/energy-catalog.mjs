// Source: ANRE Energy-saving Product Information, processed under PDL1.0.
// https://seihinjyoho.go.jp/frontguide/policy.html
// Only factual CSV fields (identifiers, capacities, ratings, binary features).
// No merchant text, price estimates, photos, logos, external calls or paid API.
import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
import {validGTIN} from './feed.mjs';
import rakuten from '../lib/rakuten.js';
import {rows,metadata} from './energy-data/index.mjs';

const prefix='energy-public-v1';
const normalized=s=>typeof s==='string'?s.normalize('NFKC').trim().toUpperCase():'';
const compact=s=>normalized(s).replace(/[- ()._/]/g,'');
const hash=s=>createHash('sha256').update(s).digest('hex');
const version=hash(JSON.stringify(metadata));
const groups=new Map(), byJan=new Map(), byKey=new Map();
const categories={
 rice:{name:'ジャー炊飯器',match:/炊飯器|炊飯ジャー|ジャー炊飯/u},
 microwave:{name:'電子レンジ',match:/電子レンジ|オーブンレンジ|単機能レンジ|スチームレンジ/u},
 fridge:{name:'冷蔵庫',match:/冷蔵庫|冷凍冷蔵庫/u}
};
const add=(map,k,v)=>{if(k){const list=map.get(k)??[];list.push(v);map.set(k,list);}};
for(const row of rows){
  const key=hash(JSON.stringify([version,row]));
  const record={row,key};
  byKey.set(key,record);
  add(groups,compact(row[2]),record);
  add(byJan,row[3],record);
}
const aliases={
 'タイガー魔法瓶':['タイガー','TIGER'],
 'ZOJIRUSHI':['象印','象印マホービン'],
 'パナソニック':['PANASONIC'],
 '東芝':['TOSHIBA'],
 'シャープ':['SHARP'],
 '日立':['HITACHI'],
 '三菱電機':['三菱','MITSUBISHI'],
 'アイリスオーヤマ':['IRIS OHYAMA','アイリス'],
 '山善':['YAMAZEN'],
 'HAIER':['ハイアール'],
 'AQUA':['アクア'],
 'ハイセンス':['HISENSE'],
 'ツインバード':['TWINBIRD'],
 'ニトリ':['NITORI'],
 '小泉成器':['KOIZUMI','コイズミ'],
 'KOIZUMI':['コイズミ','小泉成器']
};
function brandMatches(title,raw){
 const brand=normalized(raw);
 return [brand,...(aliases[brand]??[])].some(b=>{
   if(!b)return false;
   // ASCII manufacturer names must be a complete name, not part of another model.
   return /^[A-Z0-9 .-]+$/.test(b)?new RegExp('(?<![A-Z0-9])'+b.replace(/[.*+?^$${}()|[\]\\]/g,'\\$&')+'(?![A-Z0-9])','u').test(title):title.includes(b);
 });
}
const unsafe=/中古|互換|交換用|専用ケース|対応機種|ジャンク|別モデル|選べる|関連商品|別売|オプション|セット品|部品|欠品|アウトレット|未使用品|展示品|レンタル|内釜|内なべ|内鍋|フィルター|カバー|リモコン|修理|保護フィルム/u;
const providerOf=u=>typeof u==='string'&&(/^https:\/\/store\.shopping\.yahoo\.co\.jp\/[\w-]+\/[\w.-]+\.html$/.test(u)?'yahoo':/^https:\/\/item\.rakuten\.co\.jp\/[\w-]+\/[\w.-]+\/$/.test(u)?'rakuten':null);
const allowed=(env,provider,owner,bridged)=>provider==='yahoo'?env.URENAVI_FREE_YAHOO_TERMS_CONFIRMED==='true':provider==='rakuten'&&(rakuten.rakutenLiveConfigured(env)||(bridged===true&&owner==='github:53428262'));
export const energyAvailable=e=>e.PERSONAL_FIXTURES==='false'&&e.PERSONAL_ENERGY_CATALOG_ENABLED==='true'&&Boolean(e.PERSONAL_GITHUB_CLIENT_SECRET);
export const energyStatus=e=>({enabled:energyAvailable(e),...metadata,categories:metadata.categories.map(({csvSha256,...category})=>category)});
function modelHits(title){
  // Match entire identifiers, not substrings. Allow separators already in
  // official model numbers (space/hyphen/parentheses) and adjacent suffixes.
  const tokens=[...title.matchAll(/[A-Z0-9]+(?:[-(._/][A-Z0-9]+\)?)*\)?/g)];
  const hits=[];
  for(let i=0;i<tokens.length;i++){
    let s='';
    for(let j=i;j<Math.min(i+3,tokens.length);j++){
      if(j>i&&!/^\s{1,3}$/.test(title.slice(tokens[j-1].index+tokens[j-1][0].length,tokens[j].index)))break;
      s+=tokens[j][0];
      const records=groups.get(compact(s));
      if(records)hits.push({start:i,end:j,records});
    }
  }
  // A fully specified suffix takes precedence over its contained base model;
  // multiple disjoint different models remain ambiguous.
  return hits.filter(a=>!hits.some(b=>b.start<=a.start&&b.end>=a.end&&(b.start<a.start||b.end>a.end))).flatMap(h=>h.records);
}
function findMatch(p){
 const title=normalized(p?.title);
 if(!title||title.length>300||unsafe.test(title)||p.lookupCondition&&p.lookupCondition!=='new'||p.source==='yahoo'&&p.lookupCondition!=='new')return null;
 const id=validGTIN(p.lookupJAN)?p.lookupJAN:null;
 const kinds=Object.keys(categories).filter(k=>categories[k].match.test(title));
 if(kinds.length!==1)return null;
 const hits=[...new Map(modelHits(title).filter(x=>x.row[0]===kinds[0]&&brandMatches(title,x.row[1])).map(x=>[x.key,x])).values()];
 if(!hits.length)return null;
 // Even with a JAN, never accept two distinct model identities in a listing.
 if(new Set(hits.map(x=>compact(x.row[2]))).size!==1)return null;
 let candidates=hits;
 if(id){
   const matching=byJan.get(id)??[];
   if(matching.length){
     const keys=new Set(matching.map(x=>x.key));candidates=hits.filter(x=>keys.has(x.key));
   }else candidates=hits.filter(x=>!x.row[3]);
 }
 // Conflicting variants/measurements stay closed. No guess based on numeric capacity.
 if(candidates.length!==1)return null;
 const chosen=candidates[0];
 if(id&&chosen.row[3]&&chosen.row[3]!==id)return null;
 const [kind,, , ,capacity]=chosen.row;
 // Explicit capacity in litres must agree with the official selling variant.
 const amounts=[...title.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)\s*(?:L|リットル)(?![A-Z])/g)].map(m=>Number(m[1]));
 if(amounts.some(v=>v!==capacity))return null;
 return chosen;
}
function render(record){
 const [kind,brand,model,,capacity,energy,a,b]=record.row;
 const title=brand+' '+categories[kind].name+' '+model;
 const source='出典：経済産業省 資源エネルギー庁「省エネ型製品情報サイト」（'+metadata.downloaded+'取得、PDL1.0）を加工。';
 const rate='年間消費電力量 '+energy+'kWh/年（登録値）。';
 let facts,lead,reason;
 if(kind==='rice'){
   facts='最大炊飯容量 '+capacity+'L。'+(a?'無洗米対応。':'')+(b?'早炊き機能あり。':'')+rate;
   lead='毎日のごはん、食べる分だけ炊く日と、まとめて炊く日では必要な量が違いますよね。';
   reason=a&&b?'無洗米を使う日も、急いで炊きたい日もある方に。普段一度に炊く量と容量を比べてみてください。':'一度に炊く量と年間消費電力量を基準に炊飯器を選びたい方に。';
 }else if(kind==='microwave'){
   facts='総庫内容量 '+capacity+'L。'+(a?'待機時消費電力ゼロ。':'')+(b?'インバーター機能あり。':'')+rate;
   lead='お弁当や作り置きを温めるとき、普段使うお皿の大きさも気になりますね。';
   reason='総庫内容量を手掛かりに、普段使う容器が入るか実際の庫内寸法も確かめたい方に。';
 }else{
   facts='定格内容積 '+capacity+'L。'+(a>0?'冷蔵室 '+a+'L。':'')+(b>0?'冷凍室計 '+b+'L。':'')+rate;
   lead='買い物の回数や冷凍する食材の量に合わせて、冷蔵庫の容量を考えたいですね。';
   reason=a>0&&b>0?'冷蔵室と冷凍室それぞれの容量を比較して、いつもの買い物の量に合うものを選びたい方に。':'普段買う食材の量と定格内容積を比べたい方に。';
 }
 const fact=facts+' '+source;
 const text=[lead,title+'。'+facts,reason,source].join('\n\n');
 return {title,fact,text,maker:metadata.source,sources:[metadata.source,'https://seihinjyoho.go.jp/frontguide/policy.html',metadata.license],grantHash:version};
}
const signature=(env,value)=>createHmac('sha256',env.PERSONAL_GITHUB_CLIENT_SECRET).update(prefix+':'+value).digest('hex');
export const isEnergyToken=token=>typeof token==='string'&&token.startsWith(prefix+'.');
export function energySelection(p,env,owner,now=Date.now(),bridged=false){
 if(!energyAvailable(env)||!owner||providerOf(p?.productUrl)!==p?.source||!allowed(env,p.source,owner,bridged))return null;
 const r=findMatch(p);if(!r)return null;
 const value=Buffer.from(JSON.stringify({key:r.key,owner,target:p.productUrl,bridged,until:now+24*3600000})).toString('base64url');
 return {web:true,autoModel:true,modelKey:hash(JSON.stringify(r.row.slice(0,3))),proof:prefix+'.'+value+'.'+signature(env,value)};
}
export function energyCopySource(body,env,owner,now=Date.now()){
 if(!energyAvailable(env)||!owner||!isEnergyToken(body.webProof)||body.webProof.length>2000||body.input!=='C'||providerOf(body.target)!==body.provider||!['threads','instagram'].includes(body.channel)||Object.keys(body).some(k=>!['input','provider','target','channel','webProof','edited','action','reviewKey'].includes(k)))return null;
 const [k,v,s,...rest]=body.webProof.split('.');
 if(rest.length||k!==prefix||!/^[\w-]+$/.test(v)||!/^[a-f0-9]{64}$/.test(s??'')||!timingSafeEqual(Buffer.from(s,'hex'),Buffer.from(signature(env,v),'hex')))return null;
 try{
   const p=JSON.parse(Buffer.from(v,'base64url').toString());
   if(p.owner!==owner||p.target!==body.target||p.until<=now||!allowed(env,body.provider,owner,p.bridged))return null;
   const r=byKey.get(p.key);if(!r)return null;
   return {input:'C',origin:'web',provider:body.provider,target:body.target,assisted:true,...render(r)};
 }catch{return null;}
}
