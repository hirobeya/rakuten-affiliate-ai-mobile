import {createHash} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webLookup,webAvailable,searchWeb,webCopySource,corroborate,renderWebCopy} from '../personal/web-facts.mjs';
import {copyResult} from '../personal/copy.mjs';
import {threadsPlan} from '../personal/threads-plan.mjs';
const env={PERSONAL_FIXTURES:'false',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true',PERSONAL_TAVILY_FREE_CONFIRMED:'true',PERSONAL_TAVILY_KEY:'test-key',PERSONAL_GITHUB_CLIENT_SECRET:'test-secret'};
const target='https://store.shopping.yahoo.co.jp/test/item.html';
const item={source:'yahoo',productUrl:target,title:'JIC スーパーソニックスクラバー NXHT-JP 電動',lookupCondition:'new',description:'NEVER SEND THIS'};
const result=(url,content,title='スーパーソニックスクラバー NXHT-JP')=>({url,title,content});
const facts=[result('https://maker.example.com/a','毎分8000回反復回転。2種類のブラシ。4種類のパッド。'),
  result('https://supplier.example.jp/b','1分間に8,000回の反復回転。ブラシは2種のブラシ。4種のパッド。')];
test('gates, identifiers and independent source corroboration',()=>{
  assert.equal(webAvailable({...env,PERSONAL_TAVILY_FREE_CONFIRMED:'false'}),false);
  assert.equal(webAvailable({...env,PERSONAL_TAVILY_SEARCH_ENABLED:'false'}),false);
  assert.equal(webLookup(item,{...env,PERSONAL_TAVILY_SEARCH_ENABLED:'false'},'owner'),null);
  assert.equal(webLookup({...item,title:'型番なし'},env,'owner'),null);
  assert.equal(webLookup({...item,title:'NXHT-JP 交換用'},env,'owner'),null);
  assert.equal(webLookup({...item,lookupCondition:'used'},env,'owner'),null);
  const identity={model:'NXHT-JP'};
  const r=corroborate(facts,identity); assert.ok(r); assert.match(r.fact,/毎分8000回/);
  assert.equal(corroborate([facts[0]],identity),null);
  assert.equal(corroborate([facts[0],{...facts[1],url:'https://shop.maker.example.com/b'}],identity),null);
  assert.equal(corroborate([facts[0],{...facts[1],title:'別モデル NXHT-JP2'}],identity),null);
  assert.equal(corroborate([facts[0],result('https://supplier.example.jp/b','毎分9000回反復回転。')],identity),null);
  assert.equal(corroborate([facts[0],{...facts[1],url:'https://store.shopping.yahoo.co.jp/shop/a'}],identity),null);
});
test('one reserved basic search; no raw listing text; signed proof bound to owner and target',async()=>{
  const selection=webLookup(item,env,'owner'); assert.ok(selection);
  let calls=0;let reserved=false;
  const body={lookup:selection.lookup,target};
  const command=async(script)=>script.includes("redis.call('INCR'")?(reserved?'stopped':(reserved=true,'send')):1;
  const send=async(url,init)=>{
    calls++; assert.equal(url,'https://api.tavily.com/search'); const req=JSON.parse(init.body);
    assert.equal(req.query,'"NXHT-JP" 商品 仕様 メーカー'); assert.equal(req.search_depth,'basic');
    assert.equal(req.include_answer,false); assert.equal(req.auto_parameters,false);
    assert.ok(!init.body.includes(item.description)); return Response.json({results:facts});
  };
  const r=await searchWeb({body,env,owner:'owner',command,send});
  assert.equal(r.state,'completed'); assert.equal(calls,1);
  const input={input:'C',provider:'yahoo',channel:'threads',target,webProof:r.proof};
  const s=webCopySource(input,env,'owner'); assert.ok(s);
  const withoutSearchKey={...env,PERSONAL_TAVILY_KEY:undefined};
  assert.equal(webAvailable(withoutSearchKey),false);
  assert.deepEqual(webCopySource(input,withoutSearchKey,'owner'),s);
  assert.equal(webCopySource(input,{...withoutSearchKey,PERSONAL_TAVILY_FREE_CONFIRMED:'false'},'owner'),null);
  assert.equal(webLookup(item,withoutSearchKey,'owner'),null);
  const copy=copyResult(input,s); assert.ok(copy?.text); assert.equal(copy.sources.length,2); assert.equal(threadsPlan(input,copy)?.posts.length,3);
  assert.equal(webCopySource(input,env,'other'),null);
  assert.equal(webCopySource({...input,target:target+'x'},env,'owner'),null);
  assert.equal(webCopySource({...input,webProof:r.proof+'0'},env,'owner'),null);
  assert.equal(webCopySource(input,env,'owner',Date.now()+25*60*60000),null);
  assert.equal((await searchWeb({body,env,owner:'owner',command,send})).state,'closed'); assert.equal(calls,1);
});
test('other categories, capacity and weight preserve factual units',()=>{
  const a='https://maker.example.com/a',b='https://supplier.example.jp/b';
  for(const [id,name,content,expected] of [['BT-123','携帯ボトル','容量500mL。','容量500mL'],['MR-123','携帯工具','本体重量250g。','本体重量250g']]){
    const rs=[result(a,content,name+' '+id),result(b,content,name+' '+id)];
    const r=corroborate(rs,{model:id});assert.ok(r);assert.match(r.fact,new RegExp(expected));
  }
});
test('public product specifications with inconsistent heading formats, high-speed terms, and accessory model references',()=>{
  // Short factual excerpts from distinct source pages, not merchant copy.
  const identity={model:'NXHT-JP',gtin:'4905382500765'};
  const real=[
    {title:'67-6860-18 スーパーソニックスクラバー電動お掃除ブラシ＆パッドセット（電池なし） NXHT-JP 【AXEL】',url:'https://axel.as-1.co.jp/asone/d/67-6860-18/',content:'型番 NXHT-JP。JANコード 4905382500765。',raw_content:'1分間に8000回の高速反復回転。2種のブラシと4種のスポンジパッド。替えパッドは専用ヘッド（NXHT-JP、HALG-JPに付属）。'},
    {title:'スーパーソニックスクラバー | ソニックスクラバー | NXHT-JP | Joshin webショップ 通販',url:'https://joshinweb.jp/kaden/21115/4905382500765.html',content:'1分間に8,000回の高速反復回転。2種のブラシと4種のパッド。'},
    {title:'NXHT-JP (ソニックスクラバー)｜清掃用品｜プロツール',url:'https://www.denzaido.com/page/849743/',content:'JANコード 4905382500765。1分間に8000回の高速反復回転。2種のブラシと4種のスポンジパッド。'}
  ];
  const r=corroborate(real,identity); assert.ok(r);
  assert.match(r.title,/スーパーソニックスクラバー/);
  assert.match(r.fact,/毎分8000回反復回転/);
  assert.match(r.fact,/ブラシ2種類/);
  assert.match(r.fact,/パッド4種類/);
  assert.equal(corroborate([real[0],{...real[1],content:'1分間に9000回の高速反復回転。'}],identity),null);
  assert.equal(corroborate([real[0],{...real[1],content:'品番 HALG-JP。1分間に8000回の高速反復回転。'}],identity),null);
});
test('bounded search passages exclude unrelated full-page product lists; diagnostics contain counts only',()=>{
  const diagnostics={};
  const sources=facts.map(r=>({...r,raw_content:'別モデル HT-123。毎分9000回反復回転。'}));
  assert.ok(corroborate(sources,{model:'NXHT-JP'},diagnostics));
  assert.deepEqual(diagnostics,{results:2,eligibleDomains:2,factDomains:2,matchedFacts:3,nameMatched:true});
  assert.equal(corroborate(sources.map(r=>({...r,content:'品番 HT-123。毎分8000回反復回転。'})),{model:'NXHT-JP'}),null);
});
test('manufacturer source isolates exact model capacity in a multi-model table',()=>{
  const identity={model:'MKR-W050',maker:'タイガー'};
  const official={title:'真空断熱ボトル MKR-W035/W050/W060 - タイガー魔法瓶',url:'https://www.tiger-corporation.com/ja/jpn/product/vacuum-insulated-products/mkr-w/',content:'品番 | サイズ\n--- | ---\nMKR-W035 | [0.35L]\nMKR-W050 | [0.5L]\nMKR-W060 | [0.6L]'};
  const r=corroborate([official],identity);assert.ok(r);assert.equal(r.fact,'容量500mL。');assert.equal(r.title,'タイガー 真空断熱ボトル MKR-W050');assert.equal(r.urls.length,1);
  assert.equal(corroborate([{...official,url:'https://unrelated.example.com/a'}],identity),null);
  assert.equal(corroborate([official],{...identity,model:'MKR-W999'}),null);
  assert.equal(corroborate([{...official,raw_content:'MKR-W050 | 0.6L'}],identity),null);
  assert.equal(corroborate([{...official,content:'品番 | MKR-W035 | MKR-W050 | MKR-W060\n実容量 | 0.35L | 0.5L | 0.6L'}],identity)?.fact,'容量500mL。');
  const input={channel:'threads',provider:'yahoo'};
  assert.ok(copyResult(input,{...r,input:'C',origin:'web',assisted:true,maker:r.urls[0],sources:r.urls}));
});
test('ambiguous multi-size listings cannot enter automated copy selection',()=>{
  const ref=webLookup({...item,title:'タイガー 水筒 MKR-W050 500ml 0.5L'},env,'owner');assert.ok(ref?.autoModel);
  assert.equal(webLookup({...item,title:'タイガー 水筒 750ml 880ml 0.75L 0.88L',lookupJAN:'4905382500765'},env,'owner'),null);
  assert.equal(webLookup({...item,title:'タイガー 水筒 MKR-W050 0.5L 0.6L'},env,'owner'),null);
  assert.equal(webLookup({...item,title:'タイガー 水筒',lookupJAN:'4905382500765'},env,'owner')?.autoModel,false);
});
test('settled independent facts are recovered without another search, including recover-only',async()=>{
  const lookup=webLookup(item,env,'owner');
  const body={target,lookup:lookup.lookup};
  let saved, sends=0;
  const command=async(script,keys,args)=>{
    if (script.includes("redis.call('INCR'")) {
      if (saved) return saved;
      if (args[6]==='1') return 'stopped';
      return 'send';
    }
    assert.equal(args[3].slice(0,7),'result:');
    saved=args[3];return 1;
  };
  const send=async()=>{sends++;return Response.json({results:facts});};
  assert.equal((await searchWeb({body:{...body,recoverOnly:true},env,owner:'owner',command,send})).state,'closed');
  assert.equal(sends,0);
  const initial=await searchWeb({body,env,owner:'owner',command,send});
  assert.equal(initial.state,'completed');
  for(const recovery of [body,{...body,recoverOnly:true}]) {
    const result=await searchWeb({body:recovery,env,owner:'owner',command,send});
    assert.equal(result.state,'completed');
    assert.ok(webCopySource({input:'C',provider:'yahoo',channel:'threads',target,webProof:result.proof},env,'owner'));
  }
  assert.equal(sends,1);
  assert.ok(!saved.includes('raw_content'));
});
test('official multi-model table accepts unit-bearing headers and exact model capacity/weight columns',()=>{
  const identity={model:'SM-SF48',maker:'象印'};
  const official={title:'ステンレスボトル SM-SF型 商品情報 象印',url:'https://www.zojirushi.co.jp/syohin/bottle/smsf/',content:'品番 | SM-SF36 | SM-SF48 | SM-SF60\n実容量（L） | 0.36 | 0.48 | 0.60\n本体質量（約kg） | 0.170 | 0.205 | 0.235'};
  const r=corroborate([official],identity);
  assert.ok(r);assert.match(r.fact,/容量480mL/);assert.match(r.fact,/本体重量約205g/);
  assert.doesNotMatch(r.fact,/360mL|600mL|170g|235g/);
  assert.ok(copyResult({provider:'yahoo',channel:'threads'},{...r,input:'C',origin:'web',assisted:true,maker:r.urls[0],sources:r.urls}));
  assert.equal(corroborate([{...official,content:'品番 | SM-SF36 | SM-SF48 | SM-SF60\n実容量（L） | 0.36 | 0.60'}],identity),null);
});
test('exact official model and facts survive an abbreviated manufacturer series page title',()=>{
  const id={model:'MMZ-W035',maker:'タイガー'};
  const source={title:'MMZ-W035 / W050 / W060 | タイガー魔法瓶',url:'https://www.tiger-corporation.com/ja/jpn/product/vacuum-insulated-products/mmz-w/',content:'品番 | サイズ\nMMZ-W035 | 0.35L\nMMZ-W050 | 0.5L'};
  const out=corroborate([source],id);assert.ok(out);assert.equal(out.title,'タイガー ボトル MMZ-W035');assert.equal(out.fact,'容量350mL。');
  const input={provider:'yahoo',channel:'threads'};
  const reviewed=copyResult(input,{...out,input:'C',origin:'web',assisted:true,maker:out.urls[0],sources:out.urls});
  assert.ok(reviewed?.text);assert.equal(threadsPlan(input,reviewed)?.posts.length,3);
  assert.equal(corroborate([{...source,url:'https://unrelated.example.com/product/'}],id),null);
});

test('JAN-only undiscovered listings use exact labelled identity and reviewed output across categories',async()=>{
  for(const [name,measure] of [['携帯ボトル','容量500mL。'],['携帯工具','本体重量250g。']]){
    const gtin='4905382500765';
    const selection=webLookup({...item,title:name,lookupJAN:gtin},env,'owner');
    assert.ok(selection?.web);assert.equal(selection.autoModel,false);
    const results=[result('https://maker.example.com/product','JANコード '+gtin+'。'+measure,name),
      result('https://supplier.example.jp/product','JAN '+gtin+'。'+measure,name)];
    const r=corroborate(results,{gtin});assert.ok(r);
    assert.ok(r.title.includes(name));
    const input={provider:'yahoo',channel:'threads'};
    const copy=copyResult(input,{...r,input:'C',origin:'web',assisted:true,maker:r.urls[0],sources:r.urls});
    assert.ok(copy?.text);assert.equal(threadsPlan(input,copy)?.posts.length,3);
    assert.equal(corroborate([results[0],{...results[1],content:'JAN 4905382500765。JAN 4905382500772。'+measure}],{gtin}),null);
    assert.equal(corroborate([results[0],{...results[1],content:measure}],{gtin}),null);
  }
});
test('contradiction on one corroborated field blocks copy even when another field agrees',()=>{
  assert.equal(corroborate([facts[0],{...facts[1],content:'毎分9000回反復回転。2種類のブラシ。4種類のパッド。'}],{model:'NXHT-JP'}),null);
});

test('manufacturer series features and exact variant weight are combined into useful buyer copy',()=>{
  const identity={model:'MMZ-W060',maker:'タイガー'};
  const src={url:'https://www.tiger-corporation.com/ja/jpn/product/vacuum-insulated-products/mmz-w/',title:'真空断熱ボトル MMZ-W035/W050/W060 - タイガー魔法瓶',
    content:'品番 | サイズ\nMMZ-W035 | 0.35L\nMMZ-W060 | 0.6L',
    raw_content:'特長\nパッキンとせんが一体化。せん・本体とも食器洗い乾燥機に対応。\n仕様\n品番 | MMZ-W035 | MMZ-W050 | MMZ-W060\n容量 | 0.35L | 0.5L | 0.6L\n質量 (約) | 0.14kg | 0.19kg | 0.22kg'};
  const r=corroborate([src],identity);assert.ok(r);
  assert.match(r.fact,/容量600mL/);assert.match(r.fact,/本体重量約220g/);
  assert.match(r.fact,/せんと本体が食洗機対応/);assert.match(r.fact,/せんとパッキンが一体/);
  assert.doesNotMatch(r.fact,/350mL|500mL|140g|190g/);
  assert.match(r.text,/帰って/);assert.match(r.text,/通勤・通学/);assert.match(r.text,/パッキンを外さず/);
  const input={provider:'yahoo',channel:'threads'};
  const copy=copyResult(input,{...r,input:'C',origin:'web',assisted:true, sources:r.urls});
  assert.ok(copy?.text);const plan=threadsPlan(input,copy);assert.equal(plan?.posts.length,3);
  assert.match(plan.posts[0].text,/洗い物|片付け/);
  assert.equal(plan.posts[2].text,copy.text);
  const other=corroborate([{...src,raw_content:src.raw_content.replace('特長','関連商品')}],identity);
  assert.doesNotMatch(other.fact,/食洗機|パッキン/);
  const variant=corroborate([{...src,raw_content:src.raw_content.replace('パッキンとせんが一体化','MMZ-W035のみパッキンとせんが一体化')}],identity);
  assert.doesNotMatch(variant.fact,/食洗機|パッキン/);
  const negated=corroborate([{...src,raw_content:src.raw_content.replace('食器洗い乾燥機に対応','食器洗い乾燥機に対応していない')}],identity);
  assert.doesNotMatch(negated.fact,/食洗機|パッキン/);
});
test('old normalized capacity proof is rendered with a concrete buyer scene, never invented specifications',()=>{
  const text=renderWebCopy('タイガー 真空断熱ボトル MMZ-W060','容量600mL。');
  assert.match(text,/職場|外出先/);assert.match(text,/600mL/);
  assert.doesNotMatch(text,/食洗機|パッキン|220g/);
});

test('labelled unhyphenated model and long listing names can enter web route without sending listing text',()=>{
  const title='デスクライト 品番 DL1234 '+ '商品説明 '.repeat(20);
  assert.ok(webLookup({...item,title},env,'owner')?.web);
  assert.equal(webLookup({...item,title:'デスクライト DL1234'},env,'owner'),null);
  assert.equal(webLookup({...item,title:'デスクライト 品番 DL1234 型番 DL5678'},env,'owner'),null);
  assert.equal(webLookup({...item,title:'デスクライト 品番 DL1234 交換用'},env,'owner'),null);
});

test('unregistered products in three more genres reach reviewed introduction and distinct Threads posts',()=>{
  const cases=[
    ['DL1234','デスクライト','明るさを3段階で調整できる。','明るさ'],
    ['KS1234','キッチンスケール','計量単位0.1g。','計量単位'],
    ['MD-123','モバイルモニター','画面解像度1920×1080。','画面解像度']
  ];
  for(const [id,name,content,expected] of cases){
    const identity={model:id};
    const rs=[result('https://maker.example.com/a',content,name+' '+id),result('https://supplier.example.jp/b',content,name+' '+id)];
    const r=corroborate(rs,identity);assert.ok(r,name);
    assert.ok(r.fact.includes(expected),name);
    const input={provider:'yahoo',channel:'threads'};
    const copy=copyResult(input,{...r,input:'C',origin:'web',assisted:true,maker:r.urls[0],sources:r.urls});
    assert.ok(copy?.text,name);
    const plan=threadsPlan(input,copy);assert.equal(plan?.posts.length,3,name);
    assert.notEqual(plan.posts[0].text,plan.posts[1].text);
    assert.equal(plan.posts[2].text,copy.text);
    assert.equal(corroborate([rs[0]],identity),null);
    const wrong={...rs[1],title:name+' 型番 ZZ9999'};
    assert.equal(corroborate([rs[0],wrong],identity),null);
  }
});

test('new fact types do not accept incompatible labels, conflicting values or negation',()=>{
  const id={model:'DL1234'};
  const a=result('https://maker.example.com/a','明るさを3段階で調整できる。','デスクライト DL1234');
  const b=result('https://supplier.example.jp/b','明るさを5段階で調整できる。','デスクライト DL1234');
  assert.equal(corroborate([a,b],id),null);
  assert.equal(corroborate([a,{...b,content:'明るさを3段階で調整できない。'}],id),null);
  assert.equal(corroborate([a,{...b,content:'型番 ZZ9999。明るさを3段階で調整できる。'}],id),null);
});


test('minimum display is an exact labelled scale specification without accepting ranges or contradictions',()=>{
  const identity={model:'KF-200'};
  const a=result('https://maker.example.com/a','最小表示 1g。','キッチンスケール KF-200');
  const b=result('https://supplier.example.jp/b','最小目盛 | 1 g。','キッチンスケール KF-200');
  const out=corroborate([a,b],identity);assert.ok(out);assert.equal(out.fact,'計量単位1g。');
  for(const content of ['最小表示1g以上。','最小表示1g〜2g。','最小表示1gではない。','最小表示2g。','最小表示1gの場合。']){
    assert.equal(corroborate([a,{...b,content}],identity),null,content);
  }
});


test('search listing pages and generic shopping site headings are not product evidence or labels',()=>{
  const id={model:'DKE-100'};
  const a=result('https://maker.example.com/p/123','容量1L。','通販サイト 電気ケトル DKE-100');
  const b=result('https://supplier.example.jp/p/456','容量1L。','通販サイト 電気ケトル DKE-100');
  assert.match(corroborate([a,b],id).title,/電気ケトル/);
  assert.doesNotMatch(corroborate([a,b],id).title,/通販サイト/);
  const generic=[{...a,title:'通販サイト DKE-100'},{...b,title:'通販サイト DKE-100'}];
  assert.equal(corroborate(generic,id),null);
  for(const url of ['https://search.example.jp/dke-100','https://example.jp/search/dke-100','https://example.jp/?q=DKE-100']){
    assert.equal(corroborate([a,{...b,url}],id),null,url);
  }
});


test('previously settled search listing proof is rejected without sending again',async()=>{
  const lookup=webLookup(item,env,'owner');let sends=0;
  const command=async()=> 'result:'+JSON.stringify({match:{title:'通販サイト NXHT-JP',fact:'容量500mL。',urls:['https://search.example.com/nxht-jp']}});
  const r=await searchWeb({body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async()=>{sends++;throw Error('must not send');}});
  assert.equal(r.state,'insufficient');assert.equal(sends,0);
});

test('Rakuten unregistered model uses independent facts and three posts, never a cross-provider proof',async()=>{
  const id='fixture-id',rt='https://item.rakuten.co.jp/shop/item/';
  const bindings={...env,URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'false',PERSONAL_RAKUTEN_SEARCH_ENABLED:'true',
    PERSONAL_ORIGIN:'https://urenavi-personal.fixture.workers.dev',URENAVI_FREE_RAKUTEN_ORIGIN:'https://urenavi-personal.fixture.workers.dev',
    URENAVI_FREE_RAKUTEN_APP_ID:'fixture-app',URENAVI_FREE_RAKUTEN_ACCESS_KEY:'fixture-key',
    URENAVI_FREE_RAKUTEN_AFFILIATE_ID:id,URENAVI_FREE_APPROVED_AFFILIATE_HASH:createHash('sha256').update(id).digest('hex')};
  assert.equal(webAvailable(bindings),true);
  assert.equal(webLookup(item,bindings,'owner'),null);
  const product={...item,source:'rakuten',productUrl:rt};
  assert.equal(webLookup(product,{...bindings,PERSONAL_RAKUTEN_SEARCH_ENABLED:'false'},'owner'),null);
  const selection=webLookup(product,bindings,'owner');assert.ok(selection);
  let calls=0;
  const res=await searchWeb({body:{target:rt,lookup:selection.lookup},env:bindings,owner:'owner',
    command:async script=>script.includes("redis.call('INCR'")?'send':1,send:async(_,init)=>{
      calls++;assert.equal(JSON.parse(init.body).query,'"NXHT-JP" 商品 仕様 メーカー');
      assert.ok(!init.body.includes(product.description));return Response.json({results:facts});
    }});
  assert.equal(calls,1);assert.equal(res.state,'completed');
  const input={input:'C',provider:'rakuten',target:rt,channel:'threads',webProof:res.proof};
  const source=webCopySource(input,bindings,'owner');assert.ok(source);
  assert.equal(webCopySource({...input,provider:'yahoo'},bindings,'owner'),null);
  assert.equal(webCopySource({...input,target:rt+'other'},bindings,'owner'),null);
  const copy=copyResult(input,source);
  assert.match(copy.text,/^PR\n\n/);assert.match(copy.text,/▼楽天市場で見る$/);
  assert.equal(threadsPlan(input,copy)?.posts.length,3);
});

test('brandless exact-model light uses official product-detail facts without registering an individual product',async()=>{
  const identity={model:'PDL-101',category:'デスクライト',maker:null};
  const official={title:'デスクライト PDL-101 全3色',url:'https://www.irisplaza.co.jp/index.php?KB=SHOSAI&SID=7132615F',content:'調光・調色機能付きLEDデスクライト。角度調整できるアーム。明るさのメモリー機能付き。'};
  const out=corroborate([official],identity);
  assert.ok(out);assert.equal(out.title,'デスクライト PDL-101');assert.match(out.fact,/明るさを調整できる/);assert.match(out.fact,/光の色を調整できる/);assert.match(out.fact,/角度を調整できる/);assert.match(out.text,/夜の読書/);
  const input={provider:'yahoo',channel:'threads'};
  const copy=copyResult(input,{...out,input:'C',origin:'web',assisted:true,maker:out.urls[0],sources:out.urls});
  assert.ok(copy);assert.equal(threadsPlan(input,copy)?.posts.length,3);
  for(const bad of [{...official,title:'電気ケトル PDL-101'},{...official,title:'デスクライト PDL-102'},{...official,url:'https://unrelated.example.com/item'},{...official,url:'https://www.irisplaza.co.jp/index.php?KB=LIST&SID=7132615F'}])assert.equal(corroborate([bad],identity),null);
  // An actual new model, not the original product, exercises the same path.
  const other={...official,title:'デスクライト DL-204',url:'https://www.irisohyama.co.jp/products/light/dl204/',content:'明るさを調整できる。角度を調整できる。'};
  assert.match(corroborate([other],{model:'DL-204',category:'デスクライト'}).title,/DL-204/);
  const lookup=webLookup({...item,title:'デスクライト PDL-101'},env,'owner');let sends=0;
  const r=await searchWeb({body:{target,lookup:lookup.lookup},env,owner:'owner',command:async script=>script.includes("redis.call('INCR'")?'send':1,send:async(_,init)=>{
    sends++;const query=JSON.parse(init.body).query;assert.equal(query,'"PDL-101" デスクライト 公式 商品仕様');return Response.json({results:[official]});
  }});
  assert.equal(sends,1);assert.equal(r.state,'completed');
});

test('official detail extraction is a separate reserved operation and does not repeat a settled search or extraction',async()=>{
  const official={title:'デスクライト PDL-101 全3色',url:'https://www.irisplaza.co.jp/index.php?KB=SHOSAI&SID=7132615F',content:'詳細は商品ページをご確認ください。'};
  const raw='# デスクライト PDL-101 全3色\n商品説明\n調光・調色機能付きLEDデスクライト。角度調整できるアーム。明るさのメモリー機能付き。\n仕様・サイズ\n本体重量250g。\n商品レビュー\nDL-999 画面解像度1920×1080。';
  const lookup=webLookup({...item,title:'デスクライト PDL-101'},env,'owner');
  const settled=new Map(),reserved=new Map(),sent=[];
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'")){
      if(settled.has(keys[1]))return settled.get(keys[1]);
      if(args[6]==='1')return 'stopped';
      reserved.set(keys[1],args[3]);return 'send';
    }
    assert.equal(reserved.get(keys[1]),args[0]);settled.set(keys[1],args[3]);return 1;
  };
  const send=async(url,init)=>{
    sent.push(url);
    if(url.endsWith('/search')){
      assert.ok(JSON.parse(init.body).exclude_domains.includes('rakuten.co.jp'));
      return Response.json({results:[official]});
    }
    assert.deepEqual(JSON.parse(init.body),{urls:[official.url],extract_depth:'advanced',format:'markdown',timeout:25,include_usage:true});
    return Response.json({results:[{url:official.url,raw_content:raw}],failed_results:[]});
  };
  const params={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send};
  const r=await searchWeb(params);assert.equal(r.state,'completed');assert.equal(sent.length,2);
  const source=webCopySource({input:'C',provider:'yahoo',target,channel:'threads',webProof:r.proof},env,'owner');
  assert.match(source.fact,/明るさを調整できる/);assert.doesNotMatch(source.fact,/解像度/);
  assert.equal(threadsPlan({provider:'yahoo',channel:'threads'},copyResult({provider:'yahoo',channel:'threads'},source)).posts.length,3);
  assert.equal((await searchWeb({...params,body:{...params.body,recoverOnly:true}})).state,'completed');assert.equal(sent.length,2);
});
test('detail route refuses wrong model sections and never follows other URLs, or retries 429',async()=>{
  const official={title:'デスクライト PDL-101 全3色',url:'https://www.irisplaza.co.jp/index.php?KB=SHOSAI&SID=7132615F',content:'詳細情報'};
  const lookup=webLookup({...item,title:'デスクライト PDL-101'},env,'owner');
  for(const [mode,state,calls] of [['wrong','insufficient',2],['redirect','unconfirmed',2],['429','unconfirmed',2],['ambiguous','insufficient',1]]){
    let n=0;
    const r=await searchWeb({body:{target,lookup:lookup.lookup},env,owner:'owner',
      command:async(script,keys,args)=>script.includes("redis.call('INCR'")?(args[6]==='1'?'stopped':'send'):1,
      send:async url=>{
        n++;
        if(url.endsWith('/search'))return Response.json({results:mode==='ambiguous'?[official,{...official,url:official.url.replace('7132615F','7132616F')}]:[official]});
        if(mode==='429')return new Response('',{status:429});
        return Response.json({results:[{url:mode==='redirect'?official.url.replace('7132615F','7132616F'):official.url,raw_content:'# デスクライト PDL-102\n商品説明\n調光・調色機能付き。'}],failed_results:[]});
      }});
    assert.equal(r.state,state,mode);assert.equal(n,calls,mode);
  }
});
test('exact product section is used without extracting again when a search already includes it',()=>{
  const official={title:'デスクライト PDL-101 全3色',url:'https://www.irisplaza.co.jp/index.php?KB=SHOSAI&SID=7132615F',content:'商品詳細',
    raw_content:'# デスクライト PDL-101 全3色\n商品説明\n調光・調色機能付きLEDデスクライト。\n商品レビュー\nDL-999 画面解像度1920×1080。'};
  const r=corroborate([official],{model:'PDL-101',category:'デスクライト'});assert.ok(r);assert.match(r.fact,/光の色/);assert.doesNotMatch(r.fact,/解像度/);
  assert.equal(corroborate([{...official,raw_content:official.raw_content.replace('商品説明','関連商品')}],{model:'PDL-101',category:'デスクライト'}),null);
});

test('actual official store tab-strip shape isolates description after purchase controls without reading reviews',()=>{
  const official={title:'デスクライト PDL-101 全3色 7132613',url:'https://www.irisplaza.co.jp/index.php?KB=SHOSAI&SID=7132613',content:'商品ページ',
    raw_content:'# デスクライト PDL-101 全3色 7132613\nカートに入れる\nレビューを見る\n[商品説明](#description) [仕様・サイズ](#spec) [商品レビュー](#review)\n調光・調色機能付きLEDデスクライトです。\n上下90度、左右各30度に角度調整できるフレキシブルアーム。\n明るさのメモリー機能付き。\n商品レビュー\nPDL-999 画面解像度1920×1080。'};
  const out=corroborate([official],{model:'PDL-101',category:'デスクライト'});assert.ok(out);assert.match(out.fact,/光の色を調整できる/);assert.match(out.fact,/角度を調整できる/);assert.match(out.fact,/明るさの記憶機能付き/);assert.doesNotMatch(out.fact,/解像度/);
  const copy=copyResult({provider:'yahoo',channel:'threads'},{...out,input:'C',origin:'web',assisted:true,maker:out.urls[0],sources:out.urls});
  assert.ok(copy);assert.equal(threadsPlan({provider:'yahoo',channel:'threads'},copy).posts.length,3);
  const other={...official,title:'キッチンスケール KS-123',url:'https://www.irisohyama.co.jp/products/kitchen/ks123/',raw_content:'# キッチンスケール KS-123\nカート\n商品説明 仕様・サイズ 商品レビュー\n最小表示 1g。\n商品レビュー\nKS-999 最小表示2g。'};
  assert.equal(corroborate([other],{model:'KS-123',category:'キッチンスケール'}).fact,'計量単位1g。');
  assert.equal(corroborate([{...official,raw_content:official.raw_content.replace('PDL-101','PDL-102')}],{model:'PDL-101',category:'デスクライト'}),null);
});
test('settled insufficient general search enters distinct official-only discovery once; no redundant general search',async()=>{
  const product={...item,title:'デスクライト PDL-101'}, lookup=webLookup(product,env,'owner');
  const official={title:'デスクライト PDL-101 全3色 7132613',url:'https://www.irisplaza.co.jp/index.php?KB=SHOSAI&SID=7132613',content:'調光・調色機能付きLEDデスクライト。'};
  const saved=new Map();let reserves=0;const queries=[];
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'")){
      if(saved.has(keys[1]))return saved.get(keys[1]);
      if(args[6]==='1'){if(reserves++===0){const prior='result:'+JSON.stringify({match:null,diagnostics:{results:10,eligibleDomains:1,factDomains:0,matchedFacts:0}});saved.set(keys[1],prior);return prior;}return 'stopped';}
      return 'send';
    }
    saved.set(keys[1],args[3]);return 1;
  };
  const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async(url,init)=>{
    queries.push(JSON.parse(init.body));assert.ok(url.endsWith('/search'));return Response.json({results:[official]});
  }};
  assert.equal((await searchWeb(args)).state,'completed');
  assert.equal(queries.length,1);assert.ok(queries[0].include_domains.includes('irisplaza.co.jp'));assert.equal(queries[0].query,'"PDL-101"');
  // Recover-only never sends a provider request even if the diagnostic
  // resolution has not been materialized for this selection.
  const again=await searchWeb({...args,body:{...args.body,recoverOnly:true}});
  assert.equal(again.state,'completed');assert.equal(queries.length,1);
});

test('recognized product aliases and exact grouped manufacturer columns: retain only selected model and explicit weighing ranges',()=>{
  const product={...item,title:'クッキングスケール タニタ 3kg デジタル はかり TANITA KD-320'};
  const selection=webLookup(product,env,'owner');
  const p=JSON.parse(Buffer.from(selection.lookup.split('.')[0],'base64url'));
  assert.equal(p.category,'キッチンスケール');assert.equal(p.maker,'タニタ');
  const row={title:'デジタルクッキングスケールKJ-303/KJ-304/KD-320 | タニタ',url:'https://www.tanita.co.jp/product/scaleforkitchen/3437/',content:'商品仕様',
    raw_content:'## SPECIFICATION 仕様\n| | KJ-303/KJ-304 | KD-320 |\n| --- | --- | --- |\n| 計量範囲 計量できる範囲のことです。 | 2000g | 3000g |\n| 最小表示 表示できる最小値です。 | 2g | 1g 微量モード：0.1g (0～300g) 0.5g (300～1500g) |'};
  const identity={model:p.model,maker:p.maker,category:p.category};
  const match=corroborate([row],identity);assert.ok(match);assert.match(match.fact,/最大計量3000g/);assert.match(match.fact,/通常計量単位1g/);assert.match(match.fact,/微量計量0\.1g（0〜300g）・0\.5g（300〜1500g）/);assert.doesNotMatch(match.fact,/2000g|単位2g/);
  const body={provider:'yahoo',channel:'threads'};
  const copy=copyResult(body,{...match,input:'C',origin:'web',assisted:true,maker:match.urls[0],sources:match.urls});assert.ok(copy);assert.equal(threadsPlan(body,copy).posts.length,3);
  assert.equal(corroborate([{...row,raw_content:row.raw_content.replace('KJ-303/KJ-304 | KD-320','KD-320 | KD-320')}],identity),null);
  assert.equal(corroborate([{...row,url:'https://unrelated.example.com/product/scaleforkitchen/3437/'}],identity),null);
  const contradictory={...row,raw_content:row.raw_content+'\n| 計量範囲 | 1000g | 2000g |'};
  assert.equal(corroborate([contradictory],identity),null);
});

test('uncategorized source cannot offer a nonexistent official-only operation',async()=>{
  const lookup=webLookup(item,env,'owner');
  let calls=0,settled;
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'"))return settled??'send';
    settled=args[3];return 1;
  };
  const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async()=>{calls++;return Response.json({results:[]});}};
  const a=await searchWeb(args);assert.equal(a.state,'insufficient');assert.equal(a.diagnostics.officialAvailable,false);
  const b=await searchWeb(args);assert.equal(b.state,'insufficient');assert.equal(calls,1);
});

test('alias migration reuses prior general receipt and reserves only the new official search and exact series extraction',async()=>{
  const old=webLookup({...item,title:'KD-320'},env,'owner');
  const next=webLookup({...item,title:'タニタ クッキングスケール KD-320'},env,'owner');
  const saved=new Map();const calls=[];
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'")){if(saved.has(keys[1]))return saved.get(keys[1]);if(args[6]==='1')return 'stopped';return 'send';}
    saved.set(keys[1],args[3]);return 1;
  };
  const row={title:'デジタルクッキングスケールKJ-303/KJ-304/KD-320 | タニタ',url:'https://www.tanita.co.jp/product/scaleforkitchen/3437/',content:'製品情報'};
  const now=new Date('2026-12-30T10:00:00Z').valueOf();
  const args={env,owner:'owner',command,now,send:async(url,init)=>{
    const input=JSON.parse(init.body);calls.push({url,input});
    if(calls.length===1)return Response.json({results:[]});
    if(calls.length===2){assert.deepEqual(input.include_domains,['tanita.co.jp']);return Response.json({results:[row]});}
    assert.equal(url,'https://api.tavily.com/extract');assert.deepEqual(input.urls,[row.url]);
    return Response.json({results:[{url:row.url,raw_content:'| | KJ-303/KJ-304 | KD-320 |\n| 計量範囲 | 2000g | 3000g |\n| 最小表示 | 2g | 1g |'}],failed_results:[]});
  }};
  assert.equal((await searchWeb({...args,body:{target,lookup:old.lookup}})).state,'insufficient');
  // Both tokens must be valid at the same clock; webLookup uses current time, not the fixture time.
  assert.equal((await searchWeb({...args,body:{target,lookup:next.lookup}})).state,'completed');
  assert.equal(calls.length,3);
  assert.equal((await searchWeb({...args,body:{target,lookup:next.lookup,recoverOnly:true}})).state,'completed');
  assert.equal(calls.length,3);
});

test('new known-maker product searches the verified domain directly using only exact identity; no redundant general query',async()=>{
  const product={...item,title:'タニタ デジタルクッキングスケール KJ-304'};
  const lookup=webLookup(product,env,'owner');
  const saved=new Map(),queries=[];
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'")){if(saved.has(keys[1]))return saved.get(keys[1]);if(args[6]==='1')return 'stopped';return 'send';}
    saved.set(keys[1],args[3]);return 1;
  };
  const row={title:'デジタルクッキングスケールKJ-303/KJ-304/KD-320 | タニタ',url:'https://www.tanita.co.jp/product/scaleforkitchen/3437/',content:'仕様',
    raw_content:'| **KJ-303/KJ-304** | KD-320 |\n| --- | --- |\n| 計量範囲<br>計量できる範囲のことです。 | 3000g | 2000g |\n| 最小表示表示できる最小値です。 | 1g | 2g |'};
  const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async(url,init)=>{
    queries.push(JSON.parse(init.body));assert.ok(url.endsWith('/search'));return Response.json({results:[row]});
  }};
  const a=await searchWeb(args);assert.equal(a.state,'completed');
  assert.equal(queries.length,1);assert.equal(queries[0].query,'"KJ-304" タニタ');assert.deepEqual(queries[0].include_domains,['tanita.co.jp']);
  const proof=webCopySource({input:'C',provider:'yahoo',target,channel:'threads',webProof:a.proof},env,'owner');assert.ok(proof);assert.match(proof.fact,/最大計量3000g/);assert.doesNotMatch(proof.fact,/2000g/);
  assert.equal((await searchWeb({...args,body:{...args.body,recoverOnly:true}})).state,'completed');assert.equal(queries.length,1);
});

test('distinct independent discovery only follows a settled official miss; a 429 or unknown outcome never triggers it',async()=>{
  const lookup=webLookup({...item,title:'タニタ キッチンスケール KJ-304'},env,'owner');
  for(const stop of [false,true]){
    const saved=new Map(),calls=[];let pending=false;
    const command=async(script,keys,args)=>{
      if(script.includes("redis.call('INCR'")){if(saved.has(keys[1]))return saved.get(keys[1]);if(args[6]==='1'||pending)return 'stopped';pending=true;return 'send';}
      saved.set(keys[1],args[3]);pending=false;return 1;
    };
    const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async(url,init)=>{
      calls.push(JSON.parse(init.body));return stop?new Response('',{status:429}):Response.json({results:[]});
    }};
    const a=await searchWeb(args);assert.equal(a.state,stop?'unconfirmed':'insufficient');
    if(!stop){assert.equal(a.diagnostics.route,'general-after-official');assert.equal(a.diagnostics.officialAvailable,false);assert.equal(calls.length,2);assert.deepEqual(calls[0].include_domains,['tanita.co.jp']);assert.ok(calls[1].exclude_domains.includes('yahoo.co.jp'));}
    else assert.equal(calls.length,1);
    const again=await searchWeb({...args,body:{...args.body,recoverOnly:true}});assert.equal(calls.length,stop?1:2);
    if(!stop)assert.equal(again.state,'insufficient');
  }
});

test('advanced extraction preserves exact HTML model columns, rejects merged tables and reuses receipt',async()=>{
  const lookup=webLookup({...item,title:'タニタ キッチンスケール KJ-304'},env,'owner');
  const saved=new Map(),calls=[];
  const row={title:'デジタルクッキングスケールKJ-303/KJ-304/KD-320 | タニタ',url:'https://www.tanita.co.jp/product/scaleforkitchen/3437/',content:'商品仕様'};
  const html='<table><tr><th></th><th>KJ-303/KJ-304</th><th>KD-320</th></tr><tr><th>計量範囲</th><td>2000g</td><td>3000g</td></tr><tr><th>最小表示</th><td>1g</td><td>2g</td></tr></table>';
  const identity={model:'KJ-304',maker:'タニタ',category:'キッチンスケール'};
  const matched=corroborate([{...row,raw_content:html}],identity);
  assert.ok(matched);assert.match(matched.fact,/最大計量2000g/);assert.doesNotMatch(matched.fact,/3000g|単位2g/);
  assert.equal(corroborate([{...row,raw_content:html.replace('<td>2000g','<td colspan="2">2000g')}],identity),null);
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'"))return saved.get(keys[1])??(args[6]==='1'?'stopped':'send');
    saved.set(keys[1],args[3]);return 1;
  };
  const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async(url,init)=>{
    const input=JSON.parse(init.body);calls.push({url,input});
    if(url.endsWith('/search'))return Response.json({results:[row]});
    assert.equal(input.extract_depth,'advanced');assert.equal(input.format,'markdown');assert.deepEqual(input.urls,[row.url]);
    return Response.json({results:[{url:row.url,raw_content:html}],failed_results:[]});
  }};
  const a=await searchWeb(args);assert.equal(a.state,'completed');
  assert.equal((await searchWeb({...args,body:{...args.body,recoverOnly:true}})).state,'completed');
  assert.equal(calls.length,2);
});

test('manufacturer kettle series detail accepts abbreviated official heading and only exact labelled column',async()=>{
  const lookup=webLookup({...item,title:'象印 電気ケトル CK-DB08'},env,'owner');
  const row={title:'CK-DB08･10 ｜ 電気ケトル ｜ ポット・ケトル ｜ 商品情報 ｜ 象印マホービン',url:'https://www.zojirushi.co.jp/syohin/pot_kettle/kettle/ck-db/',content:'特長'};
  const table='| | CK-DB08 | CK-DB10 |\n| 容量（L） | 0.8 | 1.0 |';
  const p={maker:'象印',category:'電気ケトル',model:'CK-DB08'};
  assert.match(corroborate([{...row,raw_content:table}],p).fact,/容量800mL/);
  assert.match(corroborate([{...row,raw_content:table}],{...p,model:'CK-DB10'}).fact,/容量1000mL/);
  assert.equal(corroborate([{...row,raw_content:table.replace('CK-DB08 | CK-DB10','CK-DB10 | CK-DB10')}],p),null);
  assert.equal(corroborate([{...row,content:'容量1L。'}],p),null);
  const saved=new Map(),calls=[];
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'"))return saved.get(keys[1])??(args[6]==='1'?'stopped':'send');
    saved.set(keys[1],args[3]);return 1;
  };
  const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async(url,init)=>{
    calls.push(url);
    if(url.endsWith('/search'))return Response.json({results:[row]});
    assert.deepEqual(JSON.parse(init.body).urls,[row.url]);
    return Response.json({results:[{url:row.url,raw_content:table}],failed_results:[]});
  }};
  assert.equal((await searchWeb(args)).state,'completed');assert.equal(calls.length,2);
  assert.equal((await searchWeb({...args,body:{...args.body,recoverOnly:true}})).state,'completed');assert.equal(calls.length,2);
});

test('category-independent labelled tables support unregistered manufacturers and varied product genres',()=>{
  const items=[
    ['ST-123','衣類用収納ラック','本体寸法','30×40×50cm','本体外寸300×400×500mm'],
    ['TX-321','手芸用クロス','材質','綿','材質綿'],
    ['FN-321','卓上サーキュレーター','定格消費電力','24W','消費電力24W'],
    ['CL-123','書類整理クリップ','入数','12個','入数12個'],
    ['BG-321','旅行用バッグ','本体質量','1.2kg','本体重量1200g']
  ];
  for(const [model,name,label,value,expected] of items){
    const product={...item,title:'未登録メーカー '+name+' '+model};
    const lookup=webLookup(product,env,'owner');assert.ok(lookup);
    const p=JSON.parse(Buffer.from(lookup.lookup.split('.')[0],'base64url'));assert.equal(p.maker,null);
    const a={title:name+' '+model,url:'https://maker.example.com/product/'+model,content:'仕様',raw_content:'| 品番 | '+model+' |\n| '+label+' | '+value+' |'};
    const b={...a,url:'https://supplier.example.jp/product/'+model,raw_content:'<table><tr><th>品番</th><td>'+model+'</td></tr><tr><th>'+label+'</th><td>'+value+'</td></tr></table>'};
    const match=corroborate([a,b],p);assert.ok(match,model);assert.equal(match.fact,expected+'。');
    const body={provider:'yahoo',channel:'threads'};
    const out=copyResult(body,{...match,input:'C',origin:'web',assisted:true,maker:match.urls[0],sources:match.urls});
    assert.ok(out?.text,model+' review');assert.equal(threadsPlan(body,out)?.posts.length,3,model+' plan');
    assert.equal(corroborate([a],p),null);
    assert.equal(corroborate([a,{...b,url:'https://shop.maker.example.com/product/'+model}],p),null);
    assert.equal(corroborate([a,{...b,raw_content:b.raw_content.replace(model,'XX-987')}],p),null);
  }
});
test('independent series columns require an exact variant and reject disagreement and malformed layouts',()=>{
  const id={model:'BX-300'};
  const a={title:'工具収納ケース BX-200/BX-300',url:'https://maker.example.com/product/bx',content:'仕様',raw_content:'| 品番 | BX-200 | BX-300 |\n| 本体寸法 | 20×20×10cm | 30×30×20cm |'};
  const b={...a,url:'https://supplier.example.jp/product/bx'};
  // The names include an exact model and a shared Japanese product name.
  const match=corroborate([a,b],id);assert.ok(match);assert.equal(match.fact,'本体外寸300×300×200mm。');
  assert.equal(corroborate([a,{...b,raw_content:b.raw_content.replace('30×30×20cm','40×30×20cm')}],id),null);
  assert.equal(corroborate([a,{...b,raw_content:b.raw_content.replace('BX-200 | BX-300','BX-300 | BX-300')}],id),null);
  assert.equal(corroborate([a,{...b,raw_content:b.raw_content.replace('20×20×10cm | ','')}],id),null);
});
test('two independent detail pages are extracted once for arbitrary model, never after conflict, 429 or unknown result',async()=>{
  const product={...item,title:'未登録メーカー 衣類用収納ラック ST-123'};
  const lookup=webLookup(product,env,'owner');
  const row=(url)=>({url,title:'衣類用収納ラック ST-123',content:'商品仕様'});
  const sources=[row('https://example.com/products/st-123'),row('https://example.jp/details/st-123')];
  for(const mode of ['complete','429','partial','conflict']){
    const saved=new Map(),calls=[];let pending=false;
    const command=async(script,keys,args)=>{
      if(script.includes("redis.call('INCR'")){
        if(saved.has(keys[1]))return saved.get(keys[1]);
        if(args[6]==='1'||pending)return 'stopped';pending=true;return 'send';
      }
      saved.set(keys[1],args[3]);pending=false;return 1;
    };
    const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async(url,init)=>{
      const req=JSON.parse(init.body);calls.push({url,req});
      if(url.endsWith('/search'))return Response.json({results:sources});
      assert.equal(req.extract_depth,'advanced');assert.deepEqual(req.urls,sources.map(s=>s.url).sort((a,b)=>a.localeCompare(b)));
      if(mode==='429')return new Response('',{status:429});
      const rows=sources.map((s,i)=>({url:s.url,raw_content:'| 型番 | ST-123 |\n| 本体寸法 | '+(mode==='conflict'&&i===1?'30×40×60cm':'30×40×50cm')+' |'}));
      return Response.json({results:mode==='partial'?rows.slice(0,1):rows,failed_results:mode==='partial'?[{url:rows[1].url}]:[]});
    }};
    const a=await searchWeb(args);
    assert.equal(a.state,mode==='complete'?'completed':mode==='conflict'?'insufficient':'unconfirmed',mode);
    assert.equal(calls.length,2);
    const b=await searchWeb({...args,body:{...args.body,recoverOnly:true}});assert.equal(calls.length,2);
    if(mode==='complete'){
      assert.equal(b.state,'completed');
      const input={input:'C',provider:'yahoo',channel:'threads',target,webProof:a.proof};
      const copy=copyResult(input,webCopySource(input,env,'owner'));assert.ok(copy?.text);assert.equal(threadsPlan(input,copy)?.posts.length,3);
    }
    if(mode==='conflict')assert.equal(b.state,'insufficient');
  }
});

test('open specification schema accepts new literal units without adding a manufacturer, category or field, rejects claims',()=>{
  const p={model:'AB-123'};
  const a={title:'手芸用計測グッズ AB-123',url:'https://maker.example.com/products/AB-123',raw_content:'| 型番 | AB-123 |\n| ケーブル長 | 1.5m |\n| コード長 | 12m |\n| 治療効果 | 30分 |\n| 電圧 | 24W |\n| 容量 | 24W |\n| コード長さ | 3g |'};
  const b={...a,url:'https://supplier.example.jp/detail/AB-123'};
  const match=corroborate([a,b],p);assert.ok(match);assert.match(match.fact,/仕様項目ケーブル長1\.5m/);assert.match(match.fact,/仕様項目コード長12m/);assert.doesNotMatch(match.fact,/治療効果|電圧|容量|コード長さ/);
  const body={provider:'yahoo',channel:'threads'};
  const out=copyResult(body,{...match,input:'C',origin:'web',assisted:true,maker:match.urls[0],sources:match.urls});assert.ok(out?.text);assert.equal(threadsPlan(body,out)?.posts.length,3);
  assert.equal(corroborate([a],p),null);
  assert.equal(corroborate([a,{...b,raw_content:b.raw_content.replace('1.5m','2m')}],p),null);
});

test('settled official navigation shell enters independent evidence scope without resending official request',async()=>{
  const lookup=webLookup({...item,title:'象印 電気ケトル CK-DB08'},env,'owner');
  const official={title:'CK-DB08･10 ｜ 電気ケトル ｜ 象印',url:'https://www.zojirushi.co.jp/syohin/pot_kettle/kettle/ck-db/',content:'商品仕様'};
  const rows=[
    {title:'象印 電気ケトル CK-DB08',url:'https://supplier.example.com/products/ck-db08',content:'商品仕様'},
    {title:'象印 電気ケトル CK-DB08',url:'https://supplier.example.jp/detail/ck-db08',content:'商品仕様'}
  ];
  const saved=new Map(),calls=[];
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'"))return saved.get(keys[1])??(args[6]==='1'?'stopped':'send');
    saved.set(keys[1],args[3]);return 1;
  };
  const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async(url,init)=>{
    const req=JSON.parse(init.body);calls.push({url,req});
    if(url.endsWith('/search'))return Response.json({results:req.include_domains?[official]:rows});
    if(req.urls.length===1)return Response.json({results:[{url:official.url,raw_content:'ホーム\n企業情報\nご利用案内'}],failed_results:[]});
    return Response.json({results:rows.map(s=>({url:s.url,raw_content:'| 型番 | CK-DB08 |\n| 容量 | 0.8L |'})),failed_results:[]});
  }};
  const r=await searchWeb(args);assert.equal(r.state,'completed');
  assert.equal(calls.length,4);assert.deepEqual(calls.map(x=>x.url.split('/').at(-1)),['search','extract','search','extract']);
  assert.equal((await searchWeb({...args,body:{...args.body,recoverOnly:true}})).state,'completed');assert.equal(calls.length,4);
});

test('exact identified sources advance to detail extraction even when heading uses a broader category term',async()=>{
  const lookup=webLookup({...item,title:'未登録メーカー 衣類スチーマー AB-321'},env,'owner');
  const rows=[
    {title:'ハンディアイロン AB-321',url:'https://maker.example.com/products/ab-321',content:'商品情報'},
    {title:'ハンディアイロン AB-321',url:'https://supplier.example.jp/detail/ab-321',content:'商品情報'}
  ];
  const saved=new Map(),calls=[];
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'"))return saved.get(keys[1])??(args[6]==='1'?'stopped':'send');
    saved.set(keys[1],args[3]);return 1;
  };
  const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,send:async(url,init)=>{
    calls.push(url);
    if(url.endsWith('/search'))return Response.json({results:rows});
    return Response.json({results:rows.map(s=>({url:s.url,raw_content:'| 型番 | AB-321 |\n| 本体質量 | 600g |'})),failed_results:[]});
  }};
  assert.equal((await searchWeb(args)).state,'completed');assert.equal(calls.length,2);
  assert.equal((await searchWeb({...args,body:{...args.body,recoverOnly:true}})).state,'completed');assert.equal(calls.length,2);
  const wrong={...rows[0],title:'電気ケトル AB-321',raw_content:'| 型番 | AB-321 |\n| 本体質量 | 600g |'};
  assert.equal(corroborate([wrong,{...wrong,url:rows[1].url}],{model:'AB-321',category:'衣類スチーマー'}),null);
});
