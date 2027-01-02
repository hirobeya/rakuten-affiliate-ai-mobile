// Owner-only, in-app draft based on clearly labelled factual catalogue values.
// No merchant sentences are reproduced; no outside AI, extra search or persisted raw input.
// The owner reviews the listing before using the original draft outside the app.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {listingIdentity} from './identity.mjs';
import quality from '../../public/purchase-copy-quality.js';
import safety from '../../public/fact-safety.js';
import {threadsPlan} from './threads-plan.mjs';

const targetOK=(provider,target)=>typeof target==='string' &&
  (provider==='rakuten'? /^https:\/\/item\.rakuten\.co\.jp\/[\w-]+\/[\w.-]+\/?$/.test(target):
   provider==='yahoo'&&/^https:\/\/store\.shopping\.yahoo\.co\.jp\/[\w-]+\/[\w.-]+\.html$/.test(target));
const allowed=(env,owner)=>env.PERSONAL_FIXTURES==='false'&&Boolean(owner&&env.PERSONAL_GITHUB_CLIENT_SECRET);
const modelTokens=s=>[...new Set((s.toUpperCase().match(/(?<![A-Z0-9-])(?:[A-Z]{1,8}-[A-Z0-9]{2,20}(?:-[A-Z0-9]{1,8})?|[A-Z]{1,8}\d{2,8}[A-Z]{0,3})(?![A-Z0-9-])/gu)??[]).filter(x=>/\d/.test(x)))];
// Categories are language vocabulary, never fixed SKUs or a seller list.
const categories=/キッチンペーパーホルダー|フローリングワイパー|折りたたみ傘|針なしホッチキス|収納ボックス|収納ケース|収納ラック|収納バスケット|収納袋|仕切りケース|水切りラック|保存容器|弁当箱|水筒|マグボトル|キッチンスケール|掃除ブラシ|洗濯ネット|洗濯ハンガー|室内物干し|圧縮袋|保冷バッグ|詰め替えボトル|スマホスタンド|フライパン|まな板|包丁|鍋|調理器具|タオル|歯ブラシ|文房具|デスクライト|電気ケトル|炊飯器|電子レンジ|冷蔵庫|モニター/u;
const ambiguous=/中古|ジャンク|互換|交換用|対応機種|専用ケース|別売|いずれか|選べる|セット|バリエーション|参考値|目安|最大値|サイズ別|機種別|個体差|別商品|非対応|対象外|使用不可|使用できない/u;
const positive='([1-9]\\d{0,4}(?:\\.\\d{1,2})?|0\\.\\d{1,2})';
const unique=values=>{const set=new Set(values);return set.size===1?[...set][0]:null;};
const canonical=(v,u)=>Number(v)+({ml:'mL',l:'L',g:'g',kg:'kg',mm:'mm',cm:'cm'}[u.toLowerCase()]??u);

// A listing is not a SKU. For a family, use only the explicit list of
// advertised capacity choices, not inferred specifications of any variant.
function familyFacts(product,title) {
  if ((product.lookupCondition!=null&&product.lookupCondition!=='new') ||
      /中古|ジャンク|展示品|アウトレット|レンタル|未使用品|互換|交換用|対応機種|専用ケース|部品のみ|別売|セット|参考値|目安|最大値|対象外|非対応/u.test(title)) return null;
  const category=title.match(categories)?.[0];
  if(!category)return null;
  const units=[...title.matchAll(/(?<![\d.])([1-9]\d{0,3}(?:\.\d{1,2})?|0\.\d{1,2})\s*(ml|l)(?![a-z0-9])/giu)];
  // Require one continuous list; references scattered across the title
  // (e.g. compatibility or separate items) are not a choice list.
  const groups=[];
  for(const m of units){
    const group=groups.at(-1),last=group?.at(-1);
    if(last&&/^[\s/／・、,]+$/u.test(title.slice(last.index+last[0].length,m.index)))group.push(m);
    else groups.push([m]);
  }
  const lists=groups.filter(g=>g.length>=2);
  if(lists.length!==1)return null;
  const list=lists[0];
  const values=[...new Map(list.map(m=>[Number(m[1])*(m[2].toLowerCase()==='l'?1000:1),canonical(m[1],m[2])])).values()];
  if(values.length<2||values.length>8||units.length!==list.length||
     /(?:以上|以下|未満|以内|程度|から|まで|相当|対応|用|別売)/u.test(title.slice(list.at(-1).index+list.at(-1)[0].length).trim().split(/[\s、。]/u)[0]))return null;
  return {title:category,family:true,measures:[{label:'商品名記載の容量候補',value:values.join('・')}]};
}

// Listing-level facts can describe an assortment without inventing a SKU,
// component quantity, or shared feature. Only explicit, bounded title
// attributes are used, and the copy attributes them to the listing title.
function listingFacts(product,rawDescription) {
  if(!product||typeof product.title!=='string'||product.title.length>300||
     (product.lookupCondition!=null&&product.lookupCondition!=='new'))return null;
  const title=product.title.normalize('NFKC');
  const desc=typeof rawDescription==='string'?rawDescription.normalize('NFKC'):'';
  if(/中古|ジャンク|展示品|アウトレット|レンタル|未使用品|互換|交換用|対応機種|専用ケース|部品のみ|別売|関連商品|他の商品|参考値|目安|対象外|非対応|使用不可/u.test(title)||
     /商品名(?:に|の)誤(?:り|記載)|商品名(?:と|は)異な/u.test(desc))return null;
  const category=title.match(categories)?.[0];if(!category)return null;
  const values=[...new Set([...title.matchAll(/(?<![\d.])([1-9]\d{0,2})\s*(点|個|コ|枚|本|袋|足|組)\s*(セット|入り|入)(?![\d用別])/gu)]
    .filter(m=>!/^\s*(?:ではな|でな|以外|風|相当|未満|以上|以下)/u.test(title.slice(m.index+m[0].length)))
    .map(m=>m[1]+m[2]+m[3]))];
  if(values.length>1)return null;
  const materialMatch=title.match(/耐熱ガラス|ステンレス(?:鋼)?|シリコーン|シリコン|ポリプロピレン|木製|綿100%/u);
  const material=materialMatch&&!/^\s*(?:風|調|ではな|でな|不使用|以外|用)/u.test(title.slice(materialMatch.index+materialMatch[0].length))?materialMatch[0]:null;
  // Not an assertion of dishwasher suitability for every part or version.
  const care=title.match(/食洗[機器]\s*(?:対応|OK)|食器洗い乾燥機\s*(?:対応|OK)/u)?.[0];
  const measures=[];
  if(values.length===1)measures.push({label:'商品名記載の入数',value:values[0]});
  if(material)measures.push({label:'商品名記載の材質',value:material});
  const capacity=[...title.matchAll(/(?<![\d.])([1-9]\d{0,3}(?:\.\d{1,2})?|0\.\d{1,2})\s*(ml|l)(?![a-z0-9])/giu)];
  if(capacity.length===1&&/保存容器|水筒|マグボトル|弁当箱|ケトル|詰め替えボトル/.test(category)&&
     !/^\s*(?:以上|以下|未満|以内|程度|から|まで|相当|対応|用|別売)/u.test(title.slice(capacity[0].index+capacity[0][0].length)))
    measures.push({label:'商品名記載の容量',value:canonical(capacity[0][1],capacity[0][2])});
  if(care&&!/食洗[機器][^。\n]{0,12}(?:不可|非対応|使えない|使用できない)|食器洗い乾燥機[^。\n]{0,12}(?:不可|非対応)/u.test(title+'\n'+desc))measures.push({label:'商品名記載の機能',value:care.replace(/\s+/gu,'')});
  return measures.length?{title:category,listing:true,measures}:null;
}

export function catalogueFacts(product,rawDescription) {
  if (!product||typeof product.title!=='string'||product.title.length>300)return null;
  const title=product.title.normalize('NFKC');
  const family=familyFacts(product,title);if(family)return family;
  if(typeof rawDescription!=='string'||rawDescription.length>12000)return null;
  // Never reinterpret a multi-capacity title as a single SKU if the list
  // did not establish a coherent family.
  if([...title.matchAll(/(?<![\d.])(?:[1-9]\d{0,3}(?:\.\d{1,2})?|0\.\d{1,2})\s*(?:ml|l)(?![a-z0-9])/giu)].length>1 ||
     listingIdentity(product)==='ambiguous')return null;
  const desc=rawDescription.normalize('NFKC').replace(/<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,' ');
  if(ambiguous.test(title+' '+desc))return null;
  const category=title.match(categories)?.[0];
  const models=modelTokens(title),allModels=modelTokens(title+' '+desc);
  if(!category||models.length>1||allModels.length>1||(models.length===0&&allModels.length>0))return null;
  const name=category+(models[0]?' '+models[0]:'');
  // An explicit label is required. Conflicting values never become a claim.
  const measures=[];
  for(const [label,labels,units] of [
    ['重量','(?:本体重量|商品重量|重量|重さ)','kg|g'],
    ['容量','(?:実容量|容量)','ml|l']
  ]){
    const re=new RegExp('(?:^|[\\s■●・【\\[。/])'+labels+'(?:[】\\]]\\s*[:：]?|\\s*[:：])\\s*(約\\s*)?'+positive+'\\s*('+units+')(?![a-zA-Z0-9])(?!\\s*(?:[-〜～~]|以上|以下|未満|以内|から|程度))','giu');
    const matches=[...desc.matchAll(re)].filter(m=>Number(m[2])>0).map(m=>(m[1]?'約':'')+canonical(m[2],m[3]));
    if(matches.length&&unique(matches)===null)return null;
    if(matches.length)measures.push({label,value:unique(matches)});
  }
  // Structured explicit size only, never interpret an unlabelled string.
  const dims=[...desc.matchAll(/(?:^|[\s■●・【\[。/])(?:本体外寸|外寸|本体サイズ|商品サイズ)(?:[】\]]\s*[:：]?|\s*[:：])\s*(約\s*)?幅\s*([0-9.]+)\s*[×xX]\s*奥行(?:き)?\s*([0-9.]+)\s*[×xX]\s*高さ\s*([0-9.]+)\s*(mm|cm)(?![a-zA-Z0-9])/giu)]
    .filter(m=>m.slice(2,5).every(x=>Number.isFinite(Number(x))&&Number(x)>0&&Number(x)<=10000))
    .map(m=> (m[1]?'約':'')+'幅'+Number(m[2])+'×奥行'+Number(m[3])+'×高さ'+Number(m[4])+m[5].toLowerCase());
  if(dims.length&&unique(dims)===null)return null;
  if(dims.length)measures.unshift({label:'外寸',value:unique(dims)});
  const features=[...desc.matchAll(/(?:^|[\s■●・【\[。/])(?:機能|仕様)[】\]]?\s*[:：]\s*(折りたたんで収納できる|マグネット式|食洗機対応|長さを調整できる|仕切りの位置を変更できる|取っ手を取り外せる)(?=[。\n、;；]|$)/gu)].map(m=>m[1]);
  if(features.length&&unique(features)===null)return null;
  if(features.length)measures.unshift({label:'機能',value:unique(features)});
  if(!measures.length)return null;
  return {title:name,measures};
}
function draft(f) {
  const field=f.measures[0];
  if(f.family){
    if(field.label!=='商品名記載の容量候補')return null;
    return {fact:field.label+' '+field.value,text:[
      f.title+'を選ぶとき、'+(/水筒|マグボトル/.test(f.title)?'普段の外出時間や一度に飲む量':'普段一度に使う量')+'に合う容量を考えてみませんか？',
      'この'+f.title+'の商品名には'+field.value+'の容量が記載されています。',
      '使う場面によって必要な量は違います。自分に必要な容量と、各タイプの仕様・価格は商品ページで確かめてください。'
    ].join('\n\n')};
  }
  if(f.listing){
    const keys=f.measures.map(x=>x.label);
    const food=/保存容器|弁当箱|調理器具|フライパン|鍋/.test(f.title);
    const opener=food?'作り置きや毎日の食事に使う道具、どんな場面で使うことが多いですか？':f.title+'を選ぶとき、毎日の使い方に合うものを探したいですね。';
    const end=keys.includes('商品名記載の入数')?(food?'作り置きをいくつに分けたいか考え、セットの入数と内訳、容器ごとの容量を商品ページで確かめてください。':'必要な数を考え、セットの入数と内訳を商品ページで確かめてください。'):
     keys.includes('商品名記載の容量')?'普段使う量に合う容量か、容器ごとの内訳や使用条件を商品ページで確かめてください。':
     keys.includes('商品名記載の機能')?'使う部品や材質によってお手入れの条件が異なることがあります。使用条件を商品ページで確かめてください。':
     food?'普段の保存方法を考え、容器とフタそれぞれの材質や加熱・冷凍の条件を商品ページで確かめてください。':'普段使う場所に合わせ、材質ごとのお手入れ方法や使用条件を商品ページで確かめてください。';
    return {fact:f.measures.map(x=>x.label+' '+x.value).join('。'),text:[opener,'この'+f.title+'の商品名には'+f.measures.map(x=>x.value).join('、')+'と記載されています。',end].join('\n\n')};
  }
  const hooks={
   '重量':['よく使う道具は、出し入れするときの重さも気になりますね。','今使っている道具の重さと比べて、普段の扱い方に合うか確認してみませんか？'],
   '容量':['毎日使うものは、必要な量に合わせて選びたいですね。','一度に使う量を考えて、容量が自分の暮らしに合うか確かめたい方に。'],
   '外寸':['新しい道具を迎える前に、使う予定の場所の寸法を測っておきたいですね。','使いたい場所の幅・奥行・高さを先に測って、置く余裕まで確認したい方に。']
  };
  const features={
   '折りたたんで収納できる':['使い終わった道具を出しっぱなしにせず、しまっておきたい。','収納する場所の寸法も商品ページで確認してみませんか？'],
   'マグネット式':['いつも使う道具は、取り付ける場所から考えたいですね。','取り付け面の材質と対応条件を確認し、使いたい場所に合うか確かめたい方に。'],
   '食洗機対応':['食事のあとは、調理道具の片付けまで一日の家事ですね。','洗える部品や温度などの条件は商品ページで確認してから選びたい方に。'],
   '長さを調整できる':['道具を使う場所によって、必要な長さは変わりますね。','普段使う場所に合わせて調整範囲を確かめたい方に。'],
   '仕切りの位置を変更できる':['引き出しや収納用品は、入れるものによって使い方が変わりますね。','しまいたい物に合わせて区切り方を選びたい方に。'],
   '取っ手を取り外せる':['使うときだけでなく、片付けるときの道具の形も気になりますね。','取り外しや取り付けの方法を確認してから選びたい方に。']
  };
  const hook=field.label==='機能'?features[field.value]:hooks[field.label];if(!hook)return null;
  return {fact:f.measures.map(x=>x.label+' '+x.value).join('。'),text:[hook[0],(field.label==='機能'?f.title+'は'+field.value+(/式$|対応$/.test(field.value)?'です。':'仕様です。'):f.title+'の'+field.label+'は'+field.value+'。')+f.measures.slice(1).map(x=>x.label+'は'+x.value+'。').join(''),hook[1]].join('\n\n')};
}
const sign=(secret,encoded)=>createHmac('sha256',secret).update('catalog-factual-draft-v1:'+encoded).digest('hex');
export function catalogDraftProof(product,description,env,owner,now=Date.now()) {
  if(!allowed(env,owner)||!targetOK(product?.source,product?.productUrl))return null;
  const facts=[catalogueFacts(product,description),listingFacts(product,description)].find(f=>{
    const generated=f&&draft(f);
    return generated&&!quality.catalogueOnly(generated.text)&&safety.guardUnsupportedBenefitCopy({itemName:f.title,itemCaption:generated.fact},generated.text)===generated.text&&
      threadsPlan({channel:'threads'},{text:'PR\n\n'+generated.text,original:generated.text,title:f.title,evidence:generated.fact});
  });
  if(!facts)return null;
  const value={owner,provider:product.source,target:product.productUrl,...facts,until:now+15*60000};
  const encoded=Buffer.from(JSON.stringify(value)).toString('base64url');
  return {api:true,catalog:true,...(facts.family?{family:true}:{}),...(facts.listing?{listing:true}:{}),title:facts.title,proof:encoded+'.'+sign(env.PERSONAL_GITHUB_CLIENT_SECRET,encoded)};
}
export function catalogDraftSource(body,env,owner,now=Date.now()){
  if(!allowed(env,owner)||body.input!=='C'||body.channel!=='threads'||!targetOK(body.provider,body.target)||
     Object.keys(body).some(k=>!['input','provider','target','channel','catalogProof','edited','action','reviewKey'].includes(k))||
     typeof body.catalogProof!=='string'||body.catalogProof.length>2000)return null;
  const [encoded,sig,...rest]=body.catalogProof.split('.');
  if(rest.length||!/^[\w-]+$/.test(encoded)||!/^[a-f0-9]{64}$/.test(sig??'')||
     !timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(sign(env.PERSONAL_GITHUB_CLIENT_SECRET,encoded),'hex')))return null;
  try{
    const f=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8'));
    if(f.owner!==owner||f.provider!==body.provider||f.target!==body.target||!Number.isSafeInteger(f.until)||f.until<=now)return null;
    const generated=draft(f);if(!generated)return null;
    return {input:'C',origin:'catalog-factual-draft',provider:f.provider,target:f.target,title:f.title,assisted:true,...generated};
  }catch{return null;}
}
