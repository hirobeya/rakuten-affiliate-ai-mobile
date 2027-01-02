// Independent factual corroboration, not a catalogue-text generation prompt.
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { validGTIN } from './feed.mjs';
import { withReservation, reservationStatus } from './reservation.mjs';
import {webQuotaUnit} from './communication.mjs';
import rakuten from '../lib/rakuten.js';
const listing = /^https:\/\/store\.shopping\.yahoo\.co\.jp\/[\w-]+\/[\w.-]+\.html$/u;
const rakutenListing = /^https:\/\/item\.rakuten\.co\.jp\/[\w-]+\/[\w.-]+\/$/u;
const listingProvider = target => typeof target==='string' && listing.test(target) ? 'yahoo' :
  typeof target==='string' && rakutenListing.test(target) ? 'rakuten' : null;
const allowedProvider = (e,provider) => provider==='yahoo' ? e.URENAVI_FREE_YAHOO_TERMS_CONFIRMED==='true' :
  provider==='rakuten' && rakuten.rakutenLiveConfigured(e);
const modelPattern = /(?<![A-Z0-9-])[A-Z]{1,8}-[A-Z0-9]{2,15}(?:-[A-Z0-9]{1,8})?(?![A-Z0-9-])/g;
// Only explicit labels can introduce a model without a hyphen. Avoid treating
// arbitrary marketing words, dimensions or standalone numbers as identifiers.
const labelledModelPattern = /(?:型番|品番|型式|商品番号|モデル)\s*[:：]?\s*([A-Z0-9]{4,24})(?![A-Z0-9-])/gi;
function modelTokens(value) {
  const text=value.toUpperCase();
  return [...new Set([...(text.match(modelPattern)??[]),...Array.from(text.matchAll(labelledModelPattern),m=>m[1]).filter(m=>/[A-Z]/.test(m)&&/\d/.test(m))])];
}
const blocked = /中古|互換|交換用|専用ケース|対応機種|ジャンク|別モデル|選べる|関連商品|別売|オプション|医療|治療|薬品/u;
const norm = v => typeof v==='string' ? v.normalize('NFKC').trim() : '';
const sign = (env,p) => createHmac('sha256',env.PERSONAL_GITHUB_CLIENT_SECRET).update('independent-web-v1:'+p).digest('hex');
// Verified facts do not require an active search credential. Keep the
// source approval, signing key, owner, destination and expiry checks.
const proofGate = e => e.PERSONAL_FIXTURES==='false' &&
  e.PERSONAL_TAVILY_FREE_CONFIRMED==='true' && !!e.PERSONAL_GITHUB_CLIENT_SECRET;
const gate = e => proofGate(e) && e.PERSONAL_TAVILY_SEARCH_ENABLED!=='false' && !!e.PERSONAL_TAVILY_KEY;
export const webAvailable = e => gate(e) && (allowedProvider(e,'yahoo') || allowedProvider(e,'rakuten') || e.PERSONAL_ORIGIN==='https://urenavi-personal.hirobeya.workers.dev');
function seal(env,p) {
  const value=Buffer.from(JSON.stringify(p)).toString('base64url');
  return value+'.'+sign(env,value);
}
function open(env,token,owner,target,kind,now) {
  if (!(kind==='facts'?proofGate(env):gate(env)) || !owner || typeof token!=='string' || token.length>8000) return null;
  const [v,s,...rest]=token.split('.');
  if (rest.length || !/^[\w-]+$/.test(v) || !/^[a-f0-9]{64}$/.test(s??'') ||
      !timingSafeEqual(Buffer.from(s,'hex'),Buffer.from(sign(env,v),'hex'))) return null;
  try {
    const p=JSON.parse(Buffer.from(v,'base64url').toString('utf8'));
    return (allowedProvider(env,listingProvider(target)) || (listingProvider(target)==='rakuten' && p.bridged===true && owner==='github:53428262')) && p.kind===kind && p.owner===owner && p.target===target && Number.isSafeInteger(p.until) && p.until>now ? p : null;
  } catch { return null; }
}
const makers=[
  {brand:'タイガー',domain:'tiger-corporation.com',re:/タイガー|TIGER/i},
  {brand:'象印',domain:'zojirushi.co.jp',re:/象印|ZOJIRUSHI/i},
  {brand:'サーモス',domain:'thermos.jp',re:/サーモス|THERMOS/i},
  {brand:'アイリスオーヤマ',domain:'irisohyama.co.jp',re:/アイリスオーヤマ|IRIS OHYAMA/i},
  {brand:'アイリスオーヤマ',domain:'irisplaza.co.jp',re:/アイリスプラザ/i,retail:true},
  {brand:'タニタ',domain:'tanita.co.jp',re:/タニタ|TANITA/i},
];
// Controlled product-type vocabulary only; no individual model registry or merchant sales copy.
const types=['デスクライト','テーブルランプ','電気スタンド','電気ケトル','電気ポット','キッチンスケール','モバイルモニター','電動ブラシ','衣類スチーマー','折りたたみ傘','収納ボックス','真空断熱ボトル','水筒'];
const typeAliases={'キッチンスケール':/キッチンスケール|クッキングスケール|料理用はかり|料理はかり/u};
const productType=title=>types.find(type=>title.includes(type)||typeAliases[type]?.test(title))??null;
const sameType=(title,type)=>!type||title.includes(type)||typeAliases[type]?.test(title)||(['デスクライト','テーブルランプ','電気スタンド'].includes(type)&&/デスクライト|テーブルランプ|電気スタンド/.test(title))||(['水筒','真空断熱ボトル'].includes(type)&&/水筒|真空断熱ボトル|ステンレスボトル|ステンレスマグ|マグボトル/.test(title));
export function webLookup(product,env,owner,now=Date.now(), bridged=false) {
  const title=norm(product?.title);
  if (!gate(env) || !owner || !(allowedProvider(env,product?.source) || (bridged && product?.source==='rakuten' && owner==='github:53428262')) || listingProvider(product?.productUrl)!==product?.source ||
      (product.lookupCondition && product.lookupCondition!=='new') || !title || title.length>300 || blocked.test(title)) return null;
  const models=modelTokens(title);
  const gtin=validGTIN(product.lookupJAN)?product.lookupJAN:null;
  const brands=[...new Set(makers.filter(m=>m.re.test(title)).map(m=>m.brand))];
  const maker=brands.length===1 ? brands[0] : null;
  const category=productType(title);
  // Listings that combine multiple capacities do not identify a specific
  // purchasable variant, even when the provider reports one JAN.
  const capacities=new Set([...title.matchAll(/(\d+(?:\.\d+)?)\s*(ml|l|リットル)(?![a-z])/gi)].map(m=>Math.round(Number(m[1])*(/^ml$/i.test(m[2])?1:1000))));
  if (models.length>1 || (!gtin && models.length!==1) || capacities.size>1) return null;
  return {web:true,autoModel:models.length===1,modelKey:createHash('sha256').update(models[0]??gtin).digest('hex'),lookup:seal(env,{kind:'lookup',owner,target:product.productUrl,...(bridged?{bridged:true}:{}),model:models[0]??null,gtin,maker,...(category?{category}:{}),until:now+15*60000})};
}
function hostGroup(url) {
  try {
    const u=new URL(url);
    if (u.protocol!=='https:' || u.username || u.password || u.port || /^search\./i.test(u.hostname) || /\/(?:search|search-results|results)(?:\/|$)/i.test(u.pathname) || [...u.searchParams.keys()].some(k=>/^(?:q|query|keyword|search)$/i.test(k)) || u.hostname.match(/(?:^|\.)(?:yahoo\.co\.jp|rakuten\.co\.jp|amazon\.co\.jp|amazon\.com|mercari\.com|youtube\.com|x\.com|facebook\.com)$/)) return null;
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
  {key:'dishwasher',re:/(?:せん|栓|フタ|ふた|キャップ)[・、と ]*(?:本体)(?:とも|も|まで)?[^。\n]{0,12}(?:食器洗い乾燥機|食洗機)(?:に対応|対応|OK)|本体[・、と ]*(?:せん|栓|フタ|ふた|キャップ)(?:とも|も|まで)?[^。\n]{0,12}(?:食器洗い乾燥機|食洗機)(?:に対応|対応|OK)/gi,format:()=> 'せんと本体が食洗機対応',type:'maintenance'},
  {key:'gasket',re:/パッキン(?:と|・|が)(?:せん|栓|フタ|ふた|キャップ)(?:が|と)?一体(?:化|型)?|(?:せん|栓|フタ|ふた|キャップ)(?:と|・|が)パッキン(?:が|と)?一体(?:化|型)?|パッキン一体型(?:の)?(?:せん|栓|フタ|ふた|キャップ)/g,format:()=> 'せんとパッキンが一体',type:'maintenance'},
  {key:'detach',re:/(ふた|カバー|取っ手|仕切り|トレー)を取り外せ(?:る|ます)/g,format:m=>m[1]+'を取り外せる',type:'detach'},
  {key:'visibility',re:/左右(?:どちら側)?から(?:でも)?(水量|残量|温度|充電残量)を確認(?:できる|できます)/g,format:m=>'左右から'+m[1]+'を確認できる',type:'visibility'},
  {key:'fold',re:/折りたたんで収納(?:できる|できます)/g,format:()=> '折りたたんで収納できる',type:'fold'},
  {key:'resolution',re:/(?:画面解像度|解像度)\s*[:：]?\s*(\d{3,4})\s*[×xX]\s*(\d{3,4})(?:\s*(?:ピクセル|画素|px))?(?![\d×])/g,format:m=>'画面解像度'+m[1]+'×'+m[2],type:'display'},
  {key:'precision',re:/(?:最小表示|計量単位|最小目盛)\s*(?:[:：|]\s*)?(0\.\d{1,3}|[1-9]\d?)\s*g(?![a-z\d]|\s*(?:[〜～]|以上|以下|未満|超))/g,format:m=>'計量単位'+m[1]+'g',type:'precision'},
  {key:'maxWeigh',re:/最大計量\s*[:：]?\s*(\d{1,5})\s*g(?![a-z])/g,format:m=>'最大計量'+m[1]+'g',type:'precision'},
  {key:'normalWeigh',re:/通常計量単位\s*[:：]?\s*(\d+(?:\.\d+)?)\s*g(?![a-z])/g,format:m=>'通常計量単位'+m[1]+'g',type:'precision'},
  {key:'microWeigh',re:/微量計量\s*(0\.\d+)g[（(](\d+)〜(\d+)g[）)]・(0\.\d+)g[（(](\d+)〜(\d+)g[）)]/g,format:m=>'微量計量'+m[1]+'g（'+m[2]+'〜'+m[3]+'g）・'+m[4]+'g（'+m[5]+'〜'+m[6]+'g）',type:'precision'},
  {key:'brightness',re:/明るさを(?:[1-9]\d?段階で)?調整(?:できる|できます)|(?:無段階調光|調光・調色機能付き|調光機能付き)/g,format:m=>m[0].startsWith('明るさを')?m[0].replace(/できます$/,'できる'):'明るさを調整できる',type:'brightness'},
  {key:'lightColor',re:/調光・調色機能付き|調色機能付き|光の色を調整(?:できる|できます)/g,format:()=>'光の色を調整できる',type:'brightness'},
  {key:'lightMemory',re:/明るさのメモリー機能付き|明るさを記憶する機能/g,format:()=>'明るさの記憶機能付き',type:'brightness'},
  {key:'dimensions',re:/(?!) /g,type:'dimensions'},
  {key:'material',re:/(?!) /g,type:'material'},
  {key:'power',re:/(?!) /g,type:'power'},
  {key:'count',re:/(?!) /g,type:'count'},
  {key:'adjust',re:/(高さ|角度)(?:を)?調整(?:できる|できます)/g,format:m=>m[1]+'を調整できる',type:'adjust'}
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
  const observedModels=modelTokens(title);
  if (identity.model ? observedModels.some(m=>m!==identity.model) : observedModels.length>1) return null;

  const related=/替え|交換|専用|対応機種|互換|アクセサリ|付属/u;
  const expectedModel=identity.model??observedModels[0];
  const foreign = segment => modelTokens(segment).some(m=>expectedModel ? m!==expectedModel : !identity.model) && !related.test(segment);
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
      if (modelTokens(segment).some(m=>identity.model && m!==identity.model)) continue;
      // A labelled minimum display is an exact specification, not a
      // lower-bound claim. Remove only the label for this field; all
      // other range, condition, and negation checks remain mandatory.
      const guard = f.key==='precision' ? segment.replace(/最小表示|最小目盛/g,'') : segment;
      if (/非対応|できない|できません|ではな|不可|未満|以上|以下|異な|別売|比較|最大|最小|除く|含む|含ま|電池|バッテリー|本体のみ|付属品|変更|場合|オプション|対応機種/u.test(guard) || blocked.test(segment)) continue;
      for (const m of segment.matchAll(f.re)) hits.add(f.format(m));
    }
    if(f.key==='brightness'&&hits.size>1&&[...hits].some(x=>/^明るさを\d+段階で調整できる$/.test(x)))hits.delete('明るさを調整できる');
    if (hits.size>1) facts.set(f.key,{value:null,type:f.type});
    else if (hits.size===1) facts.set(f.key,{value:[...hits][0],type:f.type});
  }
  return {group,url:r.url,title,facts,jan,model:expectedModel};
}
// A manufacturer's own exact model entries are primary specification evidence.
// For a multi-model table, use only an exact model row or the matching column;
// never associate neighbouring variants' values with the selected model.
// Only an exact official detail page is eligible for a separate extraction.
// Maker titles sometimes abbreviate adjacent variants (CK-DB08・10).
// Expand only a numeric sibling of an explicit numeric-ending model in
// official headings, never a marketplace listing or an evidence value.
function officialHeadingModels(title) {
  const tokens=new Set(modelTokens(title));
  for(const m of title.toUpperCase().matchAll(/(?<![A-Z0-9-])([A-Z]{1,8}-[A-Z0-9]*?)(\d{2,5})(?:\s*[・･/／]\s*(\d{2,5}))(?![A-Z0-9-])/g)){
    if(m[2].length===m[3].length){tokens.add(m[1]+m[2]);tokens.add(m[1]+m[3]);}
  }
  return [...tokens];
}
function officialProductPath(u,group){
  if(/(?:^|\/)en(?:\/|$)/.test(u.pathname))return false;
  if(/\/(?:product|products|bottle|bottle_tumbler)\//i.test(u.pathname))return true;
  return group==='zojirushi.co.jp'&&/^\/syohin\/(?:pot_kettle|bottle_tumbler)\/(?:kettle|pot|bottle|tumbler)\/[^/]+\/?(?:index\.html)?$/i.test(u.pathname);
}
function exactOfficialDetail(r,identity) {
  const group=hostGroup(r.url), title=norm(r.title);
  const maker=makers.find(m=>m.domain===group&&(!identity.maker||m.brand===identity.maker));
  if(!maker||!identity.model||!identity.category||!title||blocked.test(title)||!exact(title,identity.model)||!sameType(title,identity.category)||officialHeadingModels(title).some(m=>m!==identity.model))return false;
  const u=new URL(r.url);
  if(maker.retail)return u.pathname==='/index.php'&&u.searchParams.get('KB')==='SHOSAI'&&/^[A-Z0-9]+$/.test(u.searchParams.get('SID')??'');
  return officialProductPath(u,group);
}
// Isolate explicitly labelled product sections from an exact-model page.
// Never ingest related products, reviews, navigation or neighbouring variants.
function officialSeriesDetail(r,identity) {
  const group=hostGroup(r.url), title=norm(r.title);
  const maker=makers.find(m=>!m.retail&&m.domain===group&&m.brand===identity.maker);
  if(!maker||!identity.model||!identity.category||!title||blocked.test(title)||!officialHeadingModels(title).includes(identity.model)||!sameType(title,identity.category)||officialHeadingModels(title).length<2)return false;
  const u=new URL(r.url);
  return officialProductPath(u,group);
}
const isOfficialCandidate=(r,p)=>exactOfficialDetail(r,p)||officialSeriesDetail(r,p);
function chooseOfficialCandidate(results,p,target) {
  const candidates=[...new Map(results.filter(r=>isOfficialCandidate(r,p)).map(r=>[r.url,{url:r.url,title:r.title}])).values()];
  if(candidates.length===1)return candidates[0];
  // Marketplace item path can corroborate the official shop's exact SKU.
  // Never invent an official URL or pick arbitrarily between different products.
  const sku=new URL(target).pathname.split('/').filter(Boolean).at(-1);
  if(!/^\d{5,12}$/.test(sku??''))return null;
  const exactSku=candidates.filter(r=>new URL(r.url).searchParams.get('SID')===sku);
  return exactSku.length===1?exactSku[0]:null;
}
function boundedOfficialFacts(r,identity) {
  if(!exactOfficialDetail(r,identity))return null;
  const raw=norm(r.raw_content);
  if(!raw||raw.length>250000)return null;
  const lines=raw.split('\n');
  const start=lines.findIndex(line=>line.length<=220&&exact(line,identity.model)&&sameType(line,identity.category)&&!blocked.test(line)&&modelTokens(line).every(m=>m===identity.model)&&!/^\s*\[.*\]\(/.test(line));
  if(start<0)return null;
  const label=line=>line.trim().replace(/^#{1,6}\s*/,'').replace(/\[([^\]]+)\]\([^\n)]*\)/g,'$1').replace(/\*\*/g,'').replace(/^[*+-]\s+/,'').replace(/\s+/g,' ').trim();
  // Some official stores put the three detail tabs on one line. The tab
  // strip itself is not evidence; only the subsequent description is.
  const tabs=/^商品説明\s+仕様[・･]サイズ\s+商品レビュー$/u;
  const section=/^(?:商品説明|商品詳細|商品特長|特長|特徴|製品特長|仕様・サイズ|商品仕様|製品仕様|仕様|SPECIFICATION\s+仕様)$/iu;
  const stop=/^(?:商品レビュー|レビュー|口コミ|関連商品|おすすめ商品|商品一覧|ランキング|よくある質問|送料|配送|カート|取扱説明書|注意事項|お問い合わせ|この商品を見た人)/u;
  const parts=[];let collecting=false,part=[];
  const flush=()=>{if(part.length)parts.push(part.join('\n'));part=[];};
  for(const line of lines.slice(start+1)){
    const l=label(line);
    if(tabs.test(l)){flush();collecting=true;continue;}
    if(section.test(l)){flush();collecting=true;continue;}
    if(stop.test(l)){if(collecting){flush();break;}continue;}
    if(collecting&&/^#{1,6}\s/.test(line)){flush();collecting=false;continue;}
    if(collecting)part.push(line);
  }
  flush();
  const text=parts.join('\n');
  if(!text||text.length>18000||modelTokens(text).some(m=>m!==identity.model)||/機種によ|モデルによ|別モデル|複数機種|関連商品|異なる仕様/u.test(text))return null;
  return {source:{...r,content:text,raw_content:''},...(factsFrom({...r,content:text,raw_content:''},identity)??{})};
}
// Some Markdown extractors preserve complex tables as HTML. Convert only
// explicit rectangular cells. Never infer missing columns or rowspan/colspan.
function officialTableLines(raw) {
  const lines=[];
  for(const found of raw.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table\s*>/gi)){
    const table=found[1];
    if(table.length>60000||/<table\b|<(?:script|style|iframe)\b/i.test(table))continue;
    const rows=[];let valid=true;
    for(const tr of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)){
      const cells=[];
      for(const cell of tr[1].matchAll(/<(th|td)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)){
        const spans=[...cell[2].matchAll(/\b(?:colspan|rowspan)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)];
        if(spans.some(m=>(m[1]??m[2]??m[3])!=='1') || /\b(?:colspan|rowspan)\b/i.test(cell[2]) && !spans.length){valid=false;break;}
        const value=cell[3].replace(/<br\b[^>]*>|<\/(?:p|div|small|li)>/gi,' ')
          .replace(/<[^>]+>/g,'').replace(/&nbsp;|&#160;/gi,' ')
          .replace(/&amp;/gi,'&').replace(/&#(\d{1,6});|&#x([a-f0-9]{1,6});/gi,(_,d,h)=>{
            const n=d?Number(d):parseInt(h,16);return n>0&&n<=0x10ffff?String.fromCodePoint(n):' ';
          }).replace(/\s+/g,' ').trim();
        if(value.includes('|')||value.length>3000){valid=false;break;}
        cells.push(value);
      }
      if(!valid||cells.length<2){valid=false;break;}
      rows.push('| '+cells.join(' | ')+' |');
    }
    if(valid&&rows.length>=2)lines.push(rows.join('\n'));
  }
  return lines.join('\n\n');
}
// The same labelled specification table contract applies to every product
// and domain. Unknown sources never acquire manufacturer authority; matching
// canonical fields still need two different domains and exact identity.
function structuredFields(label,value){
  const l=norm(label).replace(/\s+/g,'').replace(/[：:]$/,'');
  const v=norm(value).replace(/\s+/g,' ').trim();
  if(!v||v.length>120||/非対応|不可|別売|場合|目安|以上|以下|未満|最大|最小|選択|色によ|サイズによ|機種によ/u.test(v))return null;
  const unit=l.match(/\((mL|ml|L|g|kg|mm|cm|W)\)$/i)?.[1]??'';
  const key=l.replace(/\((?:約)?(?:mL|ml|L|g|kg|mm|cm|W)\)$/i,'');
  const n=v.match(/^(約)?\s*([0-9]{1,6}(?:\.\d{1,3})?)\s*(mL|ml|L|g|kg|W)?$/i);
  if(n&&Number(n[2])>0){
    const u=(n[3]??unit).toLowerCase(),x=Number(n[2]);
    if(/^(?:実容量|容量|内容量)$/.test(key)&&['ml','l'].includes(u))return ['capacity','容量'+(n[1]?'約':'')+String(x*(u==='l'?1000:1))+'mL'];
    if(/^(?:本体重量|本体質量|製品重量|製品質量)$/.test(key)&&['g','kg'].includes(u))return ['mass','本体重量'+(n[1]?'約':'')+String(x*(u==='kg'?1000:1))+'g'];
    if(/^(?:定格消費電力|消費電力)$/.test(key)&&u==='w')return ['power','消費電力'+(n[1]?'約':'')+x+'W'];
  }
  if(/^(?:本体寸法|製品寸法|外形寸法|外寸)(?:\(幅[×xX]奥行[×xX]高さ\))?$/.test(key)){
    const d=v.match(/^(約)?\s*(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)\s*(mm|cm)?$/i);
    const u=(d?.[5]??unit).toLowerCase();
    if(d&&['mm','cm'].includes(u)&&d.slice(2,5).every(x=>Number(x)>0&&Number(x)<=10000))return ['dimensions','本体外寸'+(d[1]?'約':'')+d.slice(2,5).map(x=>Number(x)*(u==='cm'?10:1)).join('×')+'mm'];
  }
  if(/^(?:本体材質|本体素材|材質|素材)$/.test(key)&&/^(?:綿|コットン|麻|羊毛|ウール|ポリエステル|ナイロン|ポリプロピレン|ポリエチレン|ステンレス|アルミニウム|鋼|鉄|木|天然木|ガラス|陶器|磁器|シリコーン|ABS樹脂)(?:\s*100%)?$/u.test(v)){
    // 100% is not needed for an exact simple material field. Keep the
    // strict quality gate from accepting an unsupported purity claim.
    const material=v.replace(/\s*100%$/,'').replace(/^コットン$/,'綿').replace(/^ウール$/,'羊毛');
    return ['material','材質'+material];
  }
  if(/^(?:入数|内容個数|セット内容数)$/.test(key)){
    const c=v.match(/^(\d{1,4})\s*(個|枚|本|点)(?:入り|入)?$/);
    if(c&&Number(c[1])>0)return ['count','入数'+Number(c[1])+c[2]];
  }
  // Reuse canonical existing facts with exact labelled cells only.
  if(/^(?:画面解像度|解像度|最小表示|計量単位|最小目盛|最大計量)$/.test(key)){
    const f=generic.find(f=>({画面解像度:'resolution',解像度:'resolution',最小表示:'precision',計量単位:'precision',最小目盛:'precision',最大計量:'maxWeigh'})[key]===f.key);
    const text=key+':'+v;
    const m=f&&[...text.matchAll(f.re)].find(m=>m[0]===text);
    if(m)return [f.key,f.format(m)];
  }
  // An open, unit-based schema for specifications not known to the
  // application. No brand, category, or individual field registry is needed.
  // Require neutral label and literal single numeric value with explicit unit.
  // A malformed canonical field must not bypass its unit/shape validation.
  if(/^(?:実容量|容量|内容量|本体重量|本体質量|製品重量|製品質量|定格消費電力|消費電力|本体寸法|製品寸法|外形寸法|外寸|本体材質|本体素材|材質|素材|入数|内容個数|セット内容数|画面解像度|解像度|最小表示|計量単位|最小目盛|最大計量)$/.test(key))return null;
  const openLabel=key.match(/^[\p{Script=Han}\p{Script=Katakana}ー]{2,18}$/u);
  const openValue=v.match(/^(約)?\s*(\d{1,7}(?:\.\d{1,4})?)\s*(mm|cm|m|km|mg|g|kg|mL|ml|L|W|kW|V|A|mA|mAh|Ah|Wh|Hz|kHz|MHz|GHz|GB|MB|TB|dB|インチ|分|秒|時間|個|枚|本)$/);
  const dimensionUnits=[
    [/電圧$/, /^(?:V)$/], [/電流$/, /^(?:A|mA)$/],
    [/電力$/, /^(?:W|kW)$/], [/周波数$/, /^(?:Hz|kHz|MHz|GHz)$/],
    [/(?:長さ|長|幅|高さ|厚さ|直径|奥行|深さ)$/, /^(?:mm|cm|m|km|インチ)$/],
    [/(?:重量|質量)$/, /^(?:mg|g|kg)$/], [/時間$/, /^(?:秒|分|時間)$/]
  ];
  if(openValue&&dimensionUnits.some(([labelRe,unitRe])=>labelRe.test(key)&&!unitRe.test(openValue[3])))return null;
  if(openLabel&&openValue&&Number(openValue[2])>0&&
    !/価格|割引|値引|送料|在庫|売上|販売|評価|口コミ|レビュー|順位|ランキング|期間|保証|安全|効果|治療|予防|改善|推奨|対象|対応|適合|効能|医療|薬|危険|最大|最小|上限|下限|誤差|精度|消費期限|賞味期限|使用期限|耐荷重|耐熱|耐圧|防水|耐久|寿命|年齢|産地|人数|限定/u.test(key)){
    return ['spec:'+key,'仕様項目'+key+(openValue[1]?'約':'')+Number(openValue[2])+openValue[3]];
  }
  return null;
}
function independentTableFacts(r,p){
  const title=norm(r.title),group=hostGroup(r.url),id=p.model??p.gtin;
  if(!group||!id||!title||title.length>220||blocked.test(title))return null;
  // Require a product heading that names the exact identifier, or a
  // labelled exact identifier in the table AND same product type when known.
  const headingModel=p.model&&officialHeadingModels(title);
  const headingExact=exact(title,id);
  if(p.category&&!sameType(title,p.category)&&(!headingExact||productType(title)))return null;
  const facts=new Map();
  const add=(label,value)=>{
    const hit=structuredFields(label,value);
    if(!hit)return;
    const [key,v]=hit, old=facts.get(key);
    facts.set(key,{value:old&&old.value!==v?null:v,type:generic.find(f=>f.key===key)?.type??'open-spec'});
  };
  const labelModel=/^(?:型番|品番|型式|商品番号|モデル)$/u,labelJAN=/^(?:JAN(?:コード)?|GTIN)$/iu;
  const cell=v=>v.replace(/\*\*|__/g,'').replace(/\[([^\]]+)\]\([^\n)]*\)/g,'$1').trim();
  let jan=false, identified=false;
  for(const raw of [norm(r.content),norm(r.raw_content)].filter(x=>x.length&&x.length<=250000)){
    for(const passage of [raw,officialTableLines(raw)].filter(Boolean)){
      const blocks=[];let rows=[];
      const flush=()=>{if(rows.length>=2)blocks.push(rows);rows=[];};
      for(const line of passage.split('\n')){
        if(!line.includes('|')){flush();continue;}
        const cells=line.replace(/^\s*\||\|\s*$/g,'').split('|').map(cell);
        if(cells.length<2){flush();continue;}
        if(cells.every(x=>/^:?-{2,}:?$/.test(x)))continue;
        rows.push(cells);
      }
      flush();
      for(const table of blocks){
        const cols=table.find(a=>a.length>=3&&(labelModel.test(a[0])||labelJAN.test(a[0])||a[0]===''));
        if(cols){
          const ids=cols.slice(1), modelColumn=ids.every(x=>/^[A-Z0-9-]{3,30}$/i.test(x)&&/[A-Z]/i.test(x)&&/\d/.test(x));
          const janColumn=ids.every(validGTIN);
          if(!modelColumn&&!janColumn)continue;
          const expected=janColumn?p.gtin:p.model;
          if(!expected||ids.filter(x=>x.toUpperCase()===expected).length!==1)continue;
          const idx=ids.findIndex(x=>x.toUpperCase()===expected)+1;
          if(table.some(a=>a.length!==cols.length))continue;
          const conflict=table.some(a=>labelModel.test(a[0])&&p.model&&a[idx].toUpperCase()!==p.model||labelJAN.test(a[0])&&p.gtin&&a[idx]!==p.gtin);
          if(conflict)continue;
          identified=true;jan=jan||(janColumn&&expected===p.gtin)||table.some(a=>labelJAN.test(a[0])&&a[idx]===p.gtin);
          for(const a of table)if(a!==cols)add(a[0],a[idx]);
        }else if(table.every(a=>a.length===2)){
          const models=table.filter(a=>labelModel.test(a[0])).map(a=>a[1].toUpperCase());
          const jans=table.filter(a=>labelJAN.test(a[0])).map(a=>a[1]);
          if(p.model&&models.some(x=>x!==p.model)||p.gtin&&jans.some(x=>x!==p.gtin))continue;
          if(!(p.model&&models.includes(p.model)||p.gtin&&jans.includes(p.gtin)))continue;
          if(headingModel?.some(x=>x!==p.model))continue;
          identified=true;jan=jan||Boolean(p.gtin&&jans.includes(p.gtin));
          for(const a of table)add(a[0],a[1]);
        }
      }
    }
  }
  if(!identified||!facts.size||(!headingExact&&!p.category&&!(p.gtin&&jan)))return null;
  return {group,url:r.url,title,facts,jan:jan||Boolean(p.gtin&&exact(title,p.gtin)),model:p.model??undefined};
}
function mergeSourceFacts(a,b){
  if(!a||!b)return a??b;
  const facts=new Map(a.facts);
  for(const [key,entry] of b.facts){const old=facts.get(key);facts.set(key,old&&old.value!==entry.value?{...entry,value:null}:entry);}
  return {...a,facts,jan:a.jan||b.jan};
}
function rawShape(raw,p){
  const chars=typeof raw==='string'?raw.length:0;
  const value=norm(typeof raw==='string'?raw.slice(0,250000):'');
  return {chars,pipeRows:value.split('\n').filter(line=>line.split('|').length>=3).length,
    htmlTables:(value.match(/<table\b/gi)??[]).length,modelPresent:Boolean(p.model&&exact(value,p.model)),
    foreignModelPresent:Boolean(p.model&&modelTokens(value).some(m=>m!==p.model)),
    specLabelPresent:/仕様|SPECIFICATION|計量範囲|最大計量|最小表示|実容量|本体重量/u.test(value)};
}
function officialFacts(r,identity) {
  const group=hostGroup(r.url), title=norm(r.title);
  const maker=makers.find(m=>m.domain===group && (!identity.maker||m.brand===identity.maker));
  if (!maker || !identity.model) return null;
  const u=new URL(r.url);
  if (!title || blocked.test(title) || /(?:^|\/)en(?:\/|$)/.test(u.pathname)) return null;
  // A brandless listing or official direct shop requires an exact model AND product type in its heading.
  // Retail domains may only contribute their actual product-detail page, not listings or reviews.
  const strict=!identity.maker||maker.retail;
  if(strict&&(!identity.category||!sameType(title,identity.category)||!exact(title,identity.model)||modelTokens(title).some(m=>m!==identity.model)))return null;
  if(maker.retail&&!(u.pathname==='/index.php'&&u.searchParams.get('KB')==='SHOSAI'&&/^[A-Z0-9]+$/.test(u.searchParams.get('SID')??'')))return null;
  const passages=[norm(r.content),norm(r.raw_content)].filter(x=>x.length&&x.length<=250000);
  const tablePassages=passages.flatMap(x=>[x,officialTableLines(x)]).filter(Boolean);
  const values=new Map(['capacity','mass','maxWeigh','normalWeigh','microWeigh'].map(key=>[key,new Set()]));
  const unlabelledCapacity=new Set();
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
  // A table column can identify multiple models explicitly, separated by '/'.
  // An empty leading header is accepted only on a verified maker series detail;
  // the selected model must occur in exactly one column.
  const tableHeader=cells=>{
    const groups=cells.slice(1).map(v=>v.split('/').map(x=>x.trim().toUpperCase()));
    if(!groups.length||!groups.every(g=>g.length&&g.every(v=>/^[A-Z0-9-]{3,30}$/.test(v)&&/[A-Z]/.test(v)&&/\d/.test(v))))return undefined;
    const matches=groups.flatMap((g,i)=>g.includes(identity.model)?[i]:[]);
    return matches.length===1&&groups.flat().filter(v=>v===identity.model).length===1?{index:matches[0],count:groups.length}:undefined;
  };
  const addScale=(label,raw)=>{
    if(identity.category!=='キッチンスケール')return;
    const v=raw.trim().replace(/\s+/g,' ');
    if(/^(?:計量範囲|最大計量)(?:\s*計量できる範囲のことです。)?$/.test(label)){
      const m=v.match(/^(?:0\s*[~〜～]\s*)?(\d{1,5})\s*g$/);
      if(m&&Number(m[1])>0)values.get('maxWeigh').add('最大計量'+Number(m[1])+'g');
    }
    if(!/^最小表示(?:\s*表示できる最小値です。)?$/.test(label))return;
    const m=v.match(/^(\d+(?:\.\d+)?)\s*g(?:\s+微量モード\s*[:：]\s*(0\.\d+)g\s*\(\s*(\d+)\s*[~〜～]\s*(\d+)g\s*\)\s*(0\.\d+)g\s*\(\s*(\d+)\s*[~〜～]\s*(\d+)g\s*\))?$/);
    if(!m||Number(m[1])<=0)return;
    values.get('normalWeigh').add('通常計量単位'+m[1]+'g');
    if(m[2]&&Number(m[3])<Number(m[4])&&Number(m[4])===Number(m[6])&&Number(m[6])<Number(m[7])&&Number(m[2])<Number(m[5])&&Number(m[5])<Number(m[1]))values.get('microWeigh').add('微量計量'+m[2]+'g（'+m[3]+'〜'+m[4]+'g）・'+m[5]+'g（'+m[6]+'〜'+m[7]+'g）');
  };
  for(const passage of tablePassages) {
    let header, modelRows=false;
    for (const row of passage.split('\n')) {
      const cells=row.replace(/^\s*\||\|\s*$/g,'').split('|').map(x=>x
        .replace(/\[([^\]]+)\]\([^\n)]*\)/g,'$1').replace(/\*\*|__/g,'').replace(/<br\s*\/?>/gi,' ').trim());
      if(cells.length<2) {header=undefined;modelRows=false;continue;}
      if (/^(?:品番|型番|型式|商品番号|モデル)$/.test(cells[0])) {
        modelRows=cells.length===2 && /^(?:サイズ|容量|実容量)$/.test(cells[1]);
        header=tableHeader(cells);
      } else if(officialSeriesDetail(r,identity)&&(cells[0]===''||tableHeader(['',...cells]))){
        // HTML-to-markdown converters sometimes omit the empty header cell.
        // Explicit all-model cells are allowed; value row length still has to match.
        header=cells[0]===''?tableHeader(cells):tableHeader(['',...cells]);modelRows=false;
      } else if (modelRows && cells[0].toUpperCase()===identity.model && cells.length===2) {
        add('capacity',cells[1]);
      } else if (cells[0].toUpperCase()===identity.model && cells.length===2) {
        // A bare model/measurement row is not positive evidence. If its
        // explicitly unit-bearing value conflicts with a labelled table,
        // fail the whole source rather than ignore the contradiction.
        const m=cells[1].match(/^\s*(\d+(?:\.\d+)?)\s*(mL|ml|ML|L|リットル)\s*$/u);
        if(m) unlabelledCapacity.add('容量'+String(Math.round(Number(m[1])*(/^(?:L|リットル)$/.test(m[2])?1000:1)))+'mL');
      } else if (header) {
        const vals=cells.slice(1);
        if(vals.length!==header.count || !vals[header.index])continue;
        const label=cells[0];
        if(/^(?:実容量|容量)(?:\s*\(?\[?(?:mL|ml|L|リットル)\]?\)?)?$/.test(label)) add('capacity',vals[header.index],label);
        if(/^(?:本体重量|本体質量|質量|重量)(?:\s*\(?約?\s*(?:kg|g)?\)?)?$/.test(label)) add('mass',vals[header.index],label);
        addScale(label,vals[header.index]);
      }
    }
  }
  if(values.get('capacity').size && [...unlabelledCapacity].some(v=>!values.get('capacity').has(v))) for(const v of unlabelledCapacity) values.get('capacity').add(v);
  const bounded=boundedOfficialFacts(r,identity);
  const single=officialSeriesDetail(r,identity)?null:factsFrom(exactOfficialDetail(r,identity)?{...r,raw_content:''}:r,identity);
  if(strict&&!single&&!bounded?.facts&&!(exactOfficialDetail(r,identity)&&[...values.values()].some(v=>v.size)))return null;
  const facts=new Map(single?.facts??[]);
  for(const [key,entry] of bounded?.facts??[]){
    if(facts.has(key)&&facts.get(key).value!==entry.value)facts.set(key,{value:null,type:entry.type});
    else facts.set(key,entry);
  }
  for (const [key,observed] of values) {
    const type=key==='mass'?'weight':key==='capacity'?'capacity':'precision';
    if(observed.size>1) facts.set(key,{value:null,type});
    if(observed.size===1){
      const value=[...observed][0];
      facts.set(key,{value:facts.has(key)&&facts.get(key).value!==value?null:value,type});
    }
  }
  // Only a manufacturer page with the selected model verified in its own
  // spec table may contribute shared series features. Ignore product lists,
  // accessories, variant-specific features and unbounded navigation.
  if (['capacity','mass'].some(k=>values.get(k).size===1)) {
    const sharedFields=generic.filter(f=>['dishwasher','gasket','detach','visibility','fold','adjust'].includes(f.key));
    for (const passage of passages) {
      const start=passage.search(/(?:^|\n)\s*#{0,6}\s*(?:特長|特徴|商品特長)\s*(?=\n|$)/u);
      if (start<0) continue;
      const rest=passage.slice(start).replace(/^\s+/,'');
      const lines=rest.split('\n');
      const end=lines.findIndex((l,i)=>i>0 && /^\s*#{0,6}\s*(?:仕様|製品仕様|商品仕様|消耗品|関連商品|ラインアップ|使い方|取扱説明書)\s*$/u.test(l));
      const section=lines.slice(1,end<0?undefined:end).join('\n');
      if (!section || section.length>18000 || /機種によ|モデルによ|機種別|モデル別|容量別|サイズ別|タイプ別|一部機種|一部モデル|画像は別|対象外|関連商品|別売|非対応|使用不可|使用できな|対応していな|対応しな|取り外せな|取り外し不可|一体ではな/u.test(section) ||
          modelTokens(section).some(m=>m!==identity.model)) continue;
      for (const f of sharedFields) {
        const hits=new Set();
        for (const segment of section.split(/[。\n！？]/)) {
          if (/場合|比較|異なる|のみ|除く|できない|できません|不可|ではな|注意|最大|最小/u.test(segment)) continue;
          for (const m of segment.matchAll(f.re)) hits.add(f.format(m));
        }
        if (hits.size>1 || (hits.size===1 && facts.has(f.key) && facts.get(f.key).value!==[...hits][0])) facts.set(f.key,{value:null,type:f.type});
        else if(hits.size===1) facts.set(f.key,{value:[...hits][0],type:f.type});
      }
    }
  }
  if (!facts.size) return null;
  return {group:maker.domain,url:r.url,title,facts,jan:single?.jan??false,official:true,brand:maker.retail?null:maker.brand};
}
function collectSources(results,identity,officialOnly=false){
  return results.slice(0,10).map(r=>{
    const official=officialFacts(r,identity);
    const table=independentTableFacts(r,identity);
    if(official)return mergeSourceFacts(official,table);
    if(officialOnly)return null;
    return mergeSourceFacts(officialSeriesDetail(r,identity)?null:factsFrom(r,identity),table);
  }).filter(Boolean);
}
export function corroborate(results,identity,diagnostics={},officialOnly=false) {
  if (!Array.isArray(results) || !identity.model && !identity.gtin) return null;
  return corroborateSources(collectSources(results,identity,officialOnly),identity,diagnostics,results.length);
}
function corroborateSources(sources,identity,diagnostics,resultCount) {
  if(!identity.maker&&new Set(sources.filter(s=>s.official&&s.brand).map(s=>s.brand)).size>1){diagnostics.conflict=true;return null;}
  diagnostics.results=resultCount;
  diagnostics.eligibleDomains=new Set(sources.map(s=>s.group)).size;
  diagnostics.factDomains=new Set(sources.filter(s=>s.facts.size).map(s=>s.group)).size;
  diagnostics.matchedFacts=0;
  if (!identity.model && new Set(sources.map(s=>s.model).filter(Boolean)).size>1) return null;
  const verified=[];
  const additional=[...new Set(sources.flatMap(s=>[...s.facts.keys()].filter(k=>k.startsWith('spec:'))))].sort().map(key=>({key,type:'open-spec'}));
  for (const f of [...generic,...additional]) {
    const matched=sources.filter(s=>s.facts.has(f.key));
    const values=new Set(matched.map(s=>s.facts.get(f.key).value));
    const official=matched.some(s=>s.official);
    if (values.has(null) || values.size>1) {diagnostics.conflict=true;return null;}
    if (values.size!==1 || ((!official||f.type==='open-spec') && (new Set(matched.map(s=>s.group)).size<2 || (identity.gtin && !matched.some(s=>s.jan))))) continue;
    const needed=official&&f.type!=='open-spec'?[matched.find(s=>s.official)]:[...new Map(matched.map(s=>[s.group,s])).values()];
    // Prefer a JAN-confirmed record when the identity includes a JAN.
    if(identity.gtin&&(!official||f.type==='open-spec')){const j=matched.find(s=>s.jan);if(j)needed.sort((a,b)=>Number(b.group===j.group)-Number(a.group===j.group));if(j)needed[0]=j;}
    verified.push({key:f.key,value:[...values][0],type:f.type,urls:needed.slice(0,official&&f.type!=='open-spec'?1:2).map(s=>s.url)});
  }
  diagnostics.matchedFacts=verified.length;
  if (!verified.length) return null;
  // Product label comes from the independently corroborated identity, never
  // merchant promotional text. Require a shared short name from the headings.
  const id=identity.model??identity.gtin;
  // Names may occur before or after the identifier and alongside vendor
  // prefixes; find a shared Japanese label from independently matched pages.
  const supporting=sources.filter(s=>verified.some(f=>f.urls.includes(s.url)));
  // Strip site/navigation boilerplate before looking for a common label.
  // A substring such as 通販サイト is not a product identity.
  const cleanHeading = value => value.replaceAll(id,' ').replace(/通販サイト|オンラインショップ|ショッピングサイト|公式サイト|販売サイト|価格比較|最安価格|検索結果|商品一覧|商品情報|製品情報|通販|ショップ|サイト|オンライン|ショッピング|最安値|価格|購入ページ|販売ページ|公式ストア|ストア/g,' ');
  const headings=supporting.map(s=>({group:s.group,words:cleanHeading(s.title).match(/[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー・＆&]{3,65}/gu)??[]}));
  const candidates=new Set();
  for (const h of headings) for (const word of h.words) {
    for (let size=Math.min(word.length,55);size>=5;size--) for(let i=0;i+size<=word.length;i++){
      const part=word.slice(i,i+size);
      if (headings.some(other=>other.group!==h.group&&other.words.some(w=>w.includes(part)))) candidates.add(part);
    }
  }
  const fallback=supporting.map(s=>cleanHeading(s.title.split(id)[0]).trim()).filter(s=>s.length>=3 && s.length<=65 && /[\p{Script=Han}\p{Script=Katakana}]/u.test(s));
  const authoritative=supporting.filter(s=>s.official);
  const officialName=authoritative.map(s=>identity.category&&sameType(s.title,identity.category)?identity.category:null).find(Boolean)??authoritative.map(s=>s.title.match(/真空断熱ボトル|ステンレスボトル|ステンレスマグ|ステンレスクールボトル|マグボトル|電気ケトル|電気ポット|水筒|タンブラー/u)?.[0]).find(Boolean)
    ?? authoritative.map(s=>{
      const path=new URL(s.url).pathname;
      if (/\/(?:vacuum-insulated-products|bottle|bottle_tumbler)\//.test(path)) return 'ボトル';
      if (/\/kettle-pot\//.test(path)) return '湯沸かし用品';
      return null;
    }).find(Boolean);
  // An exact manufacturer model with verified facts is itself a reliable
  // name. Do not discard it merely because the page title is a series label.
  const name=authoritative.length ? [identity.maker??authoritative.find(s=>s.brand)?.brand,officialName].filter(Boolean).join(' ') : [...candidates].sort((a,b)=>b.length-a.length)[0]??fallback.find(n=>fallback.filter(x=>x.includes(n)).length>=2);
  diagnostics.nameMatched=Boolean(name);
  if (!name) return null;
  const title=name+' '+id;
  const accepted=[];const sourceURLs=new Set();let evidenceLength=0;
  for(const f of verified){if(evidenceLength+f.value.length+1>560||new Set([...sourceURLs,...f.urls]).size>5)continue;accepted.push(f);f.urls.forEach(u=>sourceURLs.add(u));evidenceLength+=f.value.length+1;}
  const evidence=accepted.map(f=>f.value).join('。')+'。';
  const text=renderWebCopy(title,evidence);
  if (!text) return null;
  return {title,fact:evidence,text,urls:[...new Set(accepted.flatMap(f=>f.urls))].slice(0,5)};
}
// Render only canonical reviewed facts. Context is a buyer's situation, not
// new claims about the product; no fabricated experience or comparative claim.
export function renderWebCopy(title,evidence) {
  const fields=evidence.split('。').filter(Boolean);
  const has=value=>fields.includes(value);
  const get=re=>fields.find(v=>re.test(v));
  const capacity=get(/^容量(?:約)?\d+(?:\.\d+)?mL$/);
  const mass=get(/^本体重量(?:約)?\d+g$/);
  const motion=get(/^毎分(?:約)?\d+回(?:反復回転|往復運動|振動)$/);
  const brush=get(/^ブラシ\d+種類$/);
  const pad=get(/^パッド\d+種類$/);
  const bottle=/水筒|ボトル|ステンレスマグ|タンブラー/u.test(title);
  const kettle=/ケトル|電気ポット|湯沸かし/u.test(title);
  const paragraph=(...lines)=>lines.filter(Boolean).join('\n\n');
  const specs=fields.join('。')+'。';
  if (bottle && has('せんと本体が食洗機対応')) {
    return paragraph('仕事から帰って、お弁当箱は食洗機へ。でも水筒だけ手洗いするのは、少し面倒ですよね。',
      title+'。'+(capacity?' '+capacity+'。':'')+(mass?' '+mass+'。':''),
      'せんと本体が食洗機対応。'+(has('せんとパッキンが一体')?'せんとパッキンが一体なので、洗うときにパッキンを外さずに済みます。':''),
      '毎日水筒を持って通勤・通学する方や、帰宅後の洗い物を食洗機で済ませたい方に。');
  }
  if (bottle && has('せんとパッキンが一体')) {
    return paragraph('朝、水筒を用意する時に、洗ったパッキンが見当たらない。そんな小さな困りごとが気になる方へ。',
      title+'。'+specs,'せんとパッキンが一体なので、洗うときにパッキンを外す手順が不要です。毎日水筒を持って出かける方に。');
  }
  if (bottle && capacity) {
    const match=capacity.match(/\d+(?:\.\d+)?/);
    const amount=Number(match?.[0]);
    const lead=amount>=500?'職場や外出先で飲むお茶、水筒を持っていても途中で足りなくなることはありませんか？':'ちょっとした散歩や近所への外出に、大きな水筒を持っていくほどでもない日がありますよね。';
    return paragraph(lead,title+'。'+specs,
      amount>=500?'外出先で補充できない日や、普段の飲み物の量に合わせて水筒を選びたい方に。':'短時間の外出で、必要な分だけ飲み物を入れて持ち歩きたい方に。');
  }
  if (kettle && capacity) return paragraph('朝のコーヒーやお茶、何杯分のお湯を一度に用意していますか？',title+'。'+specs,'一度に用意する湯量を基準に、普段のカップの数と容量を比べたい方に。');
  if (motion && (brush || pad)) return paragraph('細いすき間と広い面、掃除する場所によって使いたい道具は違いますよね。',title+'。'+specs,'電動ブラシの動き方と付属部品の種類を重視して、掃除する場所に合う道具を探している方に。');
  const resolution=get(/^画面解像度\d+×\d+$/);
  if (resolution && /モニター|ディスプレイ/u.test(title)) return paragraph('外出先でも資料を見ながら作業したいとき、画面の見え方は選ぶ基準になりますよね。',title+'。'+specs,'文字や画像を扱う方に。手持ちの画面の解像度と比べて選びたい一台です。');
  const precision=get(/^(?:通常)?計量単位[\d.]+g$/);
  const micro=get(/^微量計量/), maxWeigh=get(/^最大計量[\d]+g$/);
  if (precision && micro && maxWeigh && /スケール|はかり/u.test(title)) return paragraph('パンやお菓子作りで、少量の材料とまとまった量の材料を量り分けたいときに。',title+'。'+specs,'微量計量と通常の計量を使い分けられるので、イーストなどの少量の材料から粉類まで量りたい方に。');
  if ((precision||maxWeigh) && /スケール|はかり/u.test(title)) return paragraph('お菓子作りや料理では、材料を少しずつ足して量りたい場面がありますね。',title+'。'+specs,'レシピに合わせて、どの単位で量れるかを重視する方に。');
  const brightness=get(/^明るさを(?:\d+段階で)?調整できる$/);
  if (brightness && /ライト|照明|ランプ|電気スタンド/u.test(title)) return paragraph('日中の書き物と夜の読書では、手元に欲しい明るさが違いますよね。',title+'。'+specs,
    has('光の色を調整できる')?'明るさだけでなく光の色も選べるので、作業や読書の場面に合わせて机の照明を使い分けたい方に。':'読書やデスク作業に合わせて明るさを選びたい方に。');
  const capability=get(/を(?:調整できる|取り外せる|確認できる)$/);
  if (capability) return paragraph('道具を毎日使うなら、使う場所や作業の手順に合う機能があるか気になりますね。', title+'。'+specs,capability+'ことを重視する方に。');
  if (has('折りたたんで収納できる')) return paragraph('使い終わった道具を出しっぱなしにせず、片付けたい。', title+'。'+specs,'使う時だけ広げ、普段は収納しておきたい方に。');
  if (mass) return paragraph('手に持って作業する道具は、機能だけでなく使う時の重さも気になりますよね。',title+'。'+specs,'バッグに入れて出かける方や、手持ちの道具と重さを比べて選びたい方に。');
  if (capacity) return paragraph('一度に入れておく量と、途中で足せるかどうか。普段の使い方に合わせて考えたいですね。',title+'。'+specs,'普段一度に使う量に合う容量のものを探している方に。');
  if (get(/^本体外寸/)) return paragraph('新しい道具を選ぶ前に、普段使う場所の大きさを測っておきたいですね。',title+'。'+specs,'置く場所の寸法と本体の寸法を比べてから決めたい方に。');
  if (get(/^材質/)) return paragraph('毎日触れるものは、形だけでなく、使われている素材も気になりますね。',title+'。'+specs,'手持ちのものと材質を比べて、自分の好みに合うものを選びたい方に。');
  if (get(/^消費電力/)) return paragraph('電気を使う道具を選ぶなら、使う時間や電源の条件も考えたいですね。',title+'。'+specs,'普段使う電気製品の消費電力を比べてから選びたい方に。');
  if (get(/^入数/)) return paragraph('必要な個数を考えずに買うと、あとで余ったり足りなくなったりしますよね。',title+'。'+specs,'普段必要な数を考えて、入数を基準に選びたい方に。');
  const openSpec=get(/^仕様項目/);
  if(openSpec)return paragraph('似た商品を選ぶとき、いつも使っているものと数値を比べると違いに気づきますね。',title+'。'+specs,'用途に必要な仕様の数値を考えてから選びたい方に。');
  if (motion || brush || pad) return paragraph('道具を選ぶ前に、普段どの場所で使うのか考えてみたいですね。',title+'。'+specs,'作業する場所に合わせ、動き方や部品を基準に道具を選びたい方に。');
  return null;
}
// Apply the same source and naming restrictions when reading an older
// settled reservation or signed proof. Never resend to repair it.
function acceptableWebResult(value) {
  return typeof value?.title==='string' && !/通販サイト|オンラインショップ|ショッピングサイト|検索結果|価格比較|商品一覧/u.test(value.title) &&
    Array.isArray(value.urls) && value.urls.length>0 && value.urls.every(url=>hostGroup(url));
}
function independentDetailPair(results,p,matchedURLs=new Set()){
  const selected=[],groups=new Set(),id=p.model??p.gtin;
  for(const r of results){
    const title=norm(r.title),group=hostGroup(r.url);
    if(!group||groups.has(group)||!id||!title||title.length>220||blocked.test(title)||
      /検索結果|商品一覧|比較一覧|ランキング/u.test(title)||isOfficialCandidate(r,p)||
      !(exact(title,id)||exact(r.url,id)||matchedURLs.has(r.url))||
      (p.category&&!sameType(title,p.category)&&productType(title))||
      (p.model&&officialHeadingModels(title).some(x=>x!==p.model)))continue;
    groups.add(group);selected.push({url:r.url,title});
    if(selected.length===2)return selected.sort((a,b)=>a.url.localeCompare(b.url));
  }
  return null;
}
function compactSources(sources){
  return sources.map(s=>({...s,facts:[...s.facts]}));
}
function restoreSources(sources){
  return (Array.isArray(sources)?sources:[]).map(s=>({...s,facts:new Map(s.facts)}));
}
export async function searchWeb({body,env,owner,command,send=fetch,now=Date.now(),usageCheck}) {
  const {target,lookup,recoverOnly=false}=body;
  const p=open(env,lookup,owner,target,'lookup',now);
  if (!p || typeof recoverOnly!=='boolean' || Object.keys(body).some(k=>!['target','lookup','recoverOnly'].includes(k))) return {state:'closed'};
  const date=new Date(now);
  const start=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1)/1000;
  const end=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1)/1000;
  const operation=JSON.stringify([owner,p.model,p.gtin,date.toISOString().slice(0,10),...(p.category?['official-detail-v3',p.category]:[])]);
  const grant={unit:webQuotaUnit(env),start,end,remaining:1000,command,now,recover:true,recoverOnly};
  // Keep already approved results from the previous query contract; the new
  // query is only for a previously insufficient result or a new selection.
  const officialOperation=JSON.stringify([owner,p.model,p.gtin,date.toISOString().slice(0,10),'official-only-v1',p.category]);
  let prior;
  if(p.category){
    const previous=await withReservation({...grant,operation:JSON.stringify([owner,p.model,p.gtin,date.toISOString().slice(0,10),'category-v2',p.category]),recoverOnly:true,send:async()=>{throw new Error('read only');}});
    if(previous.state==='completed')prior=previous.result;
    // A newly recognized product-type alias must not replay the older
    // uncategorized general request. Read its receipt before new discovery.
    if(!prior){
      const legacy=await withReservation({...grant,operation:JSON.stringify([owner,p.model,p.gtin,date.toISOString().slice(0,10)]),recoverOnly:true,send:async()=>{throw new Error('read only');}});
      if(legacy.state==='completed'){
        if(acceptableWebResult(legacy.result?.match))return {state:'completed',proof:seal(env,{kind:'facts',owner,target,...(p.bridged?{bridged:true}:{}),until:now+24*60*60000,...legacy.result.match})};
        prior=legacy.result;
      }
    }
    if(previous.state==='completed'&&acceptableWebResult(previous.result?.match))return {state:'completed',proof:seal(env,{kind:'facts',owner,target,...(p.bridged?{bridged:true}:{}),until:now+24*60*60000,...previous.result.match})};
  }
  // Read-only recovery never initiates provider traffic. A new operation
  // must pass the observed free plan and reserve before sending.
  let budget;
  const reserveWeb=async(opts,cost)=>{
    if(!usageCheck)return withReservation(opts);
    const cached=await withReservation({...opts,recoverOnly:true});
    if(cached.state==='completed'||opts.recoverOnly||cached.reason==='reservation_unknown')return cached;
    // An existing unresolved operation is never cleared using aggregate usage.
    const state=await reservationStatus(grant.unit,command);
    if(state!=='idle')return {state:'closed',reason:state==='unresolved'?'pending_unresolved':'reservation_unknown'};
    if(!budget)budget=await usageCheck();
    if(budget.state!=='observed')return {state:'closed',reason:budget.state==='rate_limit'?'rate_limit':budget.state==='plan_unconfirmed'?'plan_unconfirmed':'usage_unconfirmed'};
    if(budget.remaining<cost)return {state:'closed',reason:'quota_limit'};
    const result=await withReservation(opts);
    if(result.state==='completed'&&!result.recovered)budget={...budget,remaining:budget.remaining-cost};
    return result;
  };
  const credits=(data,max)=>{
    const n=data?.usage?.credits;
    if(Number.isSafeInteger(n)&&n>=0&&n<=max)return n;
    if(usageCheck)throw new Error('TAVILY_USAGE_UNKNOWN');
    return null;
  };
  const runSearch=(operation,officialOnly=false)=>reserveWeb({...grant,operation,
    send:async()=>{
      const response=await send('https://api.tavily.com/search',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(18000),
        headers:{Authorization:'Bearer '+env.PERSONAL_TAVILY_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({query:(p.model?[p.model]:[p.gtin]).filter(Boolean).map(x=>'"'+x+'"').join(' ')+(p.maker?' '+p.maker:'')+(officialOnly?'':p.category?' '+p.category+' 公式 商品仕様':' 商品 仕様 メーカー'),search_depth:'basic',auto_parameters:false,max_results:10,include_answer:false,include_raw_content:'markdown',include_usage:true,...(officialOnly?{include_domains:makers.filter(m=>!p.maker||m.brand===p.maker).map(m=>m.domain)}:p.category?{exclude_domains:['rakuten.co.jp','rakuten.ne.jp','yahoo.co.jp','amazon.co.jp','amazon.com','mercari.com','youtube.com','x.com','facebook.com']}:{})})});
      if (!response.ok) throw new Error('TAVILY_HTTP_'+response.status);
      const data=await response.json();
      const consumed=credits(data,1);
      if (!Array.isArray(data.results)) throw new Error('unknown result');
      const diagnostics={};
      const match=corroborate(data.results,p,diagnostics);
      const candidate=!match&&!diagnostics.conflict&&!diagnostics.factDomains?chooseOfficialCandidate(data.results,p,target):null;
      const observed=!officialOnly&&!match&&!diagnostics.conflict?collectSources(data.results,p):[];
      const pair=!officialOnly&&!match&&!diagnostics.conflict?independentDetailPair(data.results,p,new Set(observed.map(s=>s.url))):null;
      return {match,...(consumed!==null?{credits:consumed}:{}),diagnostics:{...diagnostics,route:officialOnly?'official-only':'general',officialCandidates:data.results.filter(r=>isOfficialCandidate(r,p)).length},candidate,
        ...(pair?{pair,priorSources:compactSources(observed)}:{})};
    }},1);
  // Read only the settled general lookup first. A previously failed search
  // is never replayed. An explicitly selected product may enter one distinct
  // official-domain-only discovery, which also has its own durable receipt.
  let result;
  if(p.category&&p.model){
    const existing=await withReservation({...grant,operation,recoverOnly:true,send:async()=>{throw new Error('read only');}});
    if(existing.state==='completed')result=existing;
    else if(prior?.diagnostics){
      if(prior.diagnostics.conflict||prior.diagnostics.factDomains)return {state:'insufficient',diagnostics:prior.diagnostics};
      result=await runSearch(officialOperation,true);
      if(recoverOnly&&result.state==='closed')return {state:'insufficient',diagnostics:prior.diagnostics};
    }
  }
  if(!result){
    // A known manufacturer lets us search its verified domain directly with
    // the exact model. Avoid a general search first for brand-labelled items.
    result=p.category&&p.model&&p.maker?await runSearch(officialOperation,true):await runSearch(operation);
  }
  if(result.state==='completed'&&result.recovered&&p.category&&p.model&&!acceptableWebResult(result.result?.match)&&!result.result?.candidate&&!result.result?.pair&&(p.maker||!result.result?.diagnostics?.eligibleDomains)&&!result.result?.diagnostics?.conflict&&!result.result?.diagnostics?.factDomains&&result.result?.diagnostics?.route!=='official-only'){
    const official=await runSearch(officialOperation,true);
    if(!recoverOnly||official.state==='completed')result=official;
  }
  // Only a settled, empty official discovery can enter independent general
  // discovery; this is a different evidence scope, not an API retry. A prior
  // general receipt or any unresolved communication prevents new sends.
  if(result.state==='completed'&&result.result?.diagnostics?.route==='official-only'&&p.maker&&!prior&&
      !acceptableWebResult(result.result?.match)&&!result.result?.candidate&&!result.result?.pair&&(p.maker||!result.result?.diagnostics?.eligibleDomains)&&!result.result?.diagnostics?.conflict&&!result.result?.diagnostics?.factDomains){
    const independent=await runSearch(operation);
    if(independent.state==='completed')result={...independent,result:{...independent.result,diagnostics:{...independent.result.diagnostics,route:'general-after-official'}}};
    else if(!recoverOnly)return {state:independent.state,...(independent.reason?{reason:independent.reason}:{})};
  }
  if (result.state!=='completed') return {state:result.state,...(result.reason?{reason:result.reason}:{})};
  let {match,diagnostics,candidate}=result.result??{};
  // A successful search with no usable facts is not retried. A separate,
  // quota-reserved detail extraction is allowed only for one exact official URL.
  const readDetail=async(candidate,diagnostics)=>reserveWeb({...grant,operation:JSON.stringify([owner,p.model,p.gtin,candidate.url,date.toISOString().slice(0,10),'official-extract-v1']),
      send:async()=>{
        const response=await send('https://api.tavily.com/extract',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(32000),
          headers:{Authorization:'Bearer '+env.PERSONAL_TAVILY_KEY,'Content-Type':'application/json'},
          body:JSON.stringify({urls:[candidate.url],extract_depth:'advanced',format:'markdown',timeout:25,include_usage:true})});
        if(!response.ok)throw new Error('TAVILY_HTTP_'+response.status);
        const data=await response.json();
        if(!Array.isArray(data.results)||!Array.isArray(data.failed_results))throw new Error('unknown extract result');
        const consumed=credits(data,2);
        if(data.failed_results.length===1&&data.results.length===0&&data.failed_results[0]?.url===candidate.url&&consumed!==null)
          return {match:null,credits:consumed,diagnostics:{...diagnostics,detail:{results:0,matchedFacts:0,failedURLs:1}}};
        if(data.failed_results.length||data.results.length!==1||data.results[0].url!==candidate.url||typeof data.results[0].raw_content!=='string')throw new Error('extract identity or result unknown');
        const detailDiagnostics={};
        // Only bounded product sections can contribute after extraction.
        const row={...candidate,raw_content:data.results[0].raw_content};
        const shape=rawShape(row.raw_content,p);
        const extracted=corroborate([row],p,detailDiagnostics,true);
        return {match:extracted,...(consumed!==null?{credits:consumed}:{}),diagnostics:{...diagnostics,detail:{...detailDiagnostics,shape,depth:'advanced'}}};
      }},2);
  if(!acceptableWebResult(match)&&candidate&&isOfficialCandidate(candidate,p)&&!diagnostics?.conflict&&!diagnostics?.factDomains){
    const detail=await readDetail(candidate,diagnostics);
    if(detail.state!=='completed')return {state:detail.state,...(detail.reason?{reason:detail.reason}:{})};
    match=detail.result?.match;diagnostics=detail.result?.diagnostics;
    if(!acceptableWebResult(match)&&detail.recovered&&p.category&&p.model&&!diagnostics?.conflict&&diagnostics?.route==='general'){
      const official=await runSearch(officialOperation,true);
      if(official.state!=='completed'){
        if(!recoverOnly)return {state:official.state,...(official.reason?{reason:official.reason}:{})};
      }else{
        ({match,diagnostics,candidate}=official.result??{});
        if(!acceptableWebResult(match)&&candidate&&isOfficialCandidate(candidate,p)&&!diagnostics?.conflict&&!diagnostics?.factDomains){
          // The same exact URL has the same receipt key; it is never re-extracted.
          const next=await readDetail(candidate,diagnostics);
          if(next.state!=='completed')return {state:next.state};
          match=next.result?.match;diagnostics=next.result?.diagnostics;
        }
      }
    }
  }
  // The official provider can return only a navigation shell instead of
  // product data. Once that response is settled, search the distinct whole
  // independent evidence scope (not the same provider request). Never take
  // this route on contradictory identity, unresolved or legacy receipt.
  const officialShape=diagnostics?.detail?.shape;
  if(!acceptableWebResult(match)&&diagnostics?.route==='official-only'&&p.maker&&!prior&&
    !diagnostics.conflict&&!diagnostics.detail?.conflict&&!diagnostics.detail?.factDomains&&
    officialShape?.modelPresent===false&&officialShape.foreignModelPresent===false){
    const independent=await runSearch(operation);
    if(independent.state==='completed'){
      result=independent;
      match=result.result?.match;
      diagnostics={...result.result?.diagnostics,route:'general-after-official',officialDetail:diagnostics.detail};
      candidate=null; // never re-extract the official URL
    }else if(!recoverOnly)return {state:independent.state,...(independent.reason?{reason:independent.reason}:{})};
  }
  // A settled general discovery may have exact product headings but lack
  // the actual specifications. Read two independent detail URLs together,
  // never a single unverified source, and never repeat a completed extraction.
  const pair=result.result?.pair;
  if(!acceptableWebResult(match)&&!diagnostics?.conflict&&!candidate&&Array.isArray(pair)&&pair.length===2&&
    independentDetailPair(pair,p,new Set((result.result.priorSources??[]).map(s=>s.url)))?.length===2){
    const urls=pair.map(x=>x.url);
    const detail=await reserveWeb({...grant,
      operation:JSON.stringify([owner,p.model,p.gtin,urls,date.toISOString().slice(0,10),'independent-detail-v1']),
      send:async()=>{
        const response=await send('https://api.tavily.com/extract',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(32000),
          headers:{Authorization:'Bearer '+env.PERSONAL_TAVILY_KEY,'Content-Type':'application/json'},
          body:JSON.stringify({urls,extract_depth:'advanced',format:'markdown',timeout:25,include_usage:true})});
        if(!response.ok)throw new Error('TAVILY_HTTP_'+response.status);
        const data=await response.json();
        const consumed=credits(data,2);
        if(!Array.isArray(data.results)||!Array.isArray(data.failed_results)||
          data.results.some(x=>!urls.includes(x.url)||typeof x.raw_content!=='string')||
          data.failed_results.some(x=>!urls.includes(x.url))||
          data.results.length+data.failed_results.length!==2||
          new Set([...data.results,...data.failed_results].map(x=>x.url)).size!==2)throw new Error('unknown extract result');
        // A complete provider receipt with explicit credits is a settled
        // product failure, not a transport failure; never re-extract it.
        if(data.failed_results.length){
          if(consumed===null)throw new Error('TAVILY_USAGE_UNKNOWN');
          return {match:null,credits:consumed,diagnostics:{...diagnostics,independentDetail:{results:data.results.length,failedURLs:data.failed_results.length,matchedFacts:0}}};
        }
        const rows=pair.map(x=>({...x,raw_content:data.results.find(y=>y.url===x.url).raw_content}));
        const observed=restoreSources(result.result.priorSources);
        for(const source of collectSources(rows,p)){
          const i=observed.findIndex(s=>s.url===source.url);
          if(i<0)observed.push(source);else observed[i]=mergeSourceFacts(observed[i],source);
        }
        const d={};const match=corroborateSources(observed,p,d,rows.length);
        return {match,...(consumed!==null?{credits:consumed}:{}),diagnostics:{...diagnostics,independentDetail:{...d,shapes:rows.map(row=>rawShape(row.raw_content,p))}}};
      }},2);
    if(detail.state!=='completed')return {state:detail.state,...(detail.reason?{reason:detail.reason}:{})};
    match=detail.result?.match;diagnostics=detail.result?.diagnostics;
  }
  if (!acceptableWebResult(match)) return {state:'insufficient',diagnostics:{...diagnostics,route:diagnostics?.route??'general',officialAvailable:Boolean(p.category&&p.model&&(p.maker||!diagnostics?.eligibleDomains)&&!diagnostics?.conflict&&!diagnostics?.factDomains&&diagnostics?.route==='general')}};
  return {state:'completed',proof:seal(env,{kind:'facts',owner,target,...(p.bridged?{bridged:true}:{}),until:now+24*60*60000,...match})};
}
export function webCopySource(body,env,owner,now=Date.now()) {
  if (body.input!=='C' || listingProvider(body.target)!==body.provider || !['threads','instagram'].includes(body.channel) ||
      Object.keys(body).some(k=>!['input','provider','target','channel','webProof','edited','action','reviewKey'].includes(k))) return null;
  const p=open(env,body.webProof,owner,body.target,'facts',now);
  const text=acceptableWebResult(p) && renderWebCopy(p.title,p.fact);
  return text?{input:'C',origin:'web',provider:body.provider,target:body.target,title:p.title,fact:p.fact,text,maker:p.urls[0],sources:p.urls,assisted:true}:null;
}
