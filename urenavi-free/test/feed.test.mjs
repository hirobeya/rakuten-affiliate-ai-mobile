import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {personalWorker} from '../personal-worker.mjs';
import {editorialProducts} from '../personal/editorial.mjs';
const origin = 'https://urenavi-personal.test-team.workers.dev';
const app = personalWorker({auth:async()=> 'test-owner'});
const make = (category,props) => {
  const model = randomUUID();
  return {'@type':'Product',brand:'検証用',model,category,name:'検証用 '+category+' '+model,
    offers:{url:'https://store.shopping.yahoo.co.jp/test/'+model+'.html'},
    url:'https://maker.example/'+model,additionalProperty:props.map(([name,value,unitText]) =>
      ({'@type':'PropertyValue',name,value,unitText}))};
};
const rows = [
  make('折りたたみ傘',[['収納時全長',23,'cm'],['重量',185,'g'],['親骨の長さ',55,'cm']]),
  make('収納ボックス',[['積み重ね',true],['積み重ね時の前開き',true],['外寸幅',38,'cm'],['外寸奥行',42,'cm'],['外寸高さ',25,'cm']])
];
function environment(products,changes={}) {
  const raw=JSON.stringify(products);
  return {PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',PERSONAL_SUPPLIER_JSON:raw,
    PERSONAL_SUPPLIER_GRANT:JSON.stringify({sha256:createHash('sha256').update(raw).digest('hex'),
      host:'maker.example', license:'test fixture', source:'independent-supplier',until:Date.now()+60000,
      analysis:true,generation:true,cache:true,storage:true,social:true,affiliate:true,threads:true,instagram:true,...changes})};
}
const post = (env,body) => app.fetch(new Request(origin+'/api/personal-copy',{method:'POST',
  headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
test('Unregistered supplier SKUs from one export reach review and copy with no product registry edits',async()=>{
  const env=environment(rows);
  const list=(await (await app.fetch(new Request(origin+'/api/personal-status'),env)).json()).editorial;
  for(const [i,row] of rows.entries()){
    const target=row.offers.url;
    assert.ok(!editorialProducts().some(x=>x.target===target));
    assert.equal(list.find(x=>x.target===target).title,row.name);
    const input={input:'C',channel:'threads',provider:'yahoo',target};
    const draft=await (await post(env,input)).json();
    assert.match(draft.text,[/通勤バッグ[\s\S]*23cm[\s\S]*185g[\s\S]*55cm/,/取りたいもの[\s\S]*上の箱[\s\S]*38×奥行42×高さ25cm/][i]);
    assert.equal(draft.maker,row.url);
    const copy={...input,action:'copy',edited:draft.original,reviewKey:draft.reviewKey};
    assert.equal((await (await post(env,copy)).json()).text,draft.text);
    assert.equal((await post(environment(rows,{until:0}),copy)).status,409);
    assert.equal((await post(env,{...copy,edited:draft.original+'使ってみた'})).status,409);
  }
});
test('Unlicensed, conflicting, ambiguous, incomplete or changed sources stay closed',()=>{
  const count=editorialProducts().length;
  const bad=patch=>environment([{...rows[0],...patch}]);
  const props=rows[0].additionalProperty;
  for(const env of [
    ...['analysis','generation','cache','storage','social','affiliate','threads','instagram'].map(k=>environment(rows,{[k]:false})),
    environment(rows,{sha256:'other'}),environment([...rows,rows[0]]),environment(rows,{license:''}),
    bad({name:'mismatch'}),bad({url:'https://maker.example.evil.example/'}),
    bad({additionalProperty:props.slice(1)}),bad({additionalProperty:[...props,props[0]]}),
    bad({additionalProperty:[{...props[0],unitText:'mm'},...props.slice(1)]}),
    bad({additionalProperty:[{...props[0],value:99},...props.slice(1)]})
  ]) assert.equal(editorialProducts(env).length,count);
});


test('licensed independent measured facts automate previously unsupported categories without manual notes', async()=>{
  const row = {'@type':'Product',brand:'検証用',model:'M650',category:'マウス',name:'検証用 マウス M650',
    url:'https://maker.example/m650',offers:{url:'https://store.shopping.yahoo.co.jp/test/m650.html'},
    additionalProperty:[{'@type':'PropertyValue',name:'重量',value:101,unitText:'g'}]};
  const env=environment([row]);
  const input={input:'C',provider:'yahoo',channel:'threads',target:row.offers.url};
  const response=await (await post(env,input)).json();
  assert.match(response.text,/101g/);
  assert.equal(response.plan.posts.length,3);
  assert.equal((await (await post(env,{...input,action:'copy',edited:response.original,reviewKey:response.reviewKey})).json()).text,response.text);
  for (const properties of [
    [...row.additionalProperty,{...row.additionalProperty[0],value:200}],
    [{...row.additionalProperty[0],unitText:'unknown'}],
    [{'@type':'PropertyValue',name:'外寸幅',value:20,unitText:'cm'}]
  ]) assert.equal((await post(environment([{...row,additionalProperty:properties}]),input)).status,400);
  assert.equal((await post(environment([row],{social:false}),input)).status,400);
});

import { independentMatch } from '../personal/editorial.mjs';
import { validGTIN } from '../personal/feed.mjs';
import { threadsDraft } from '../public/personal-state.mjs';
import yahoo from '../lib/yahoo.js';
test('GTIN join generates a new listing from independent licensed facts only, with no shop registration',async()=>{
  const gtin='4901234567894';
  assert.equal(validGTIN(gtin),true);
  const row={'@type':'Product',brand:'検証用',model:'M650',category:'マウス',name:'検証用 マウス M650',
    url:'https://maker.example/m650',gtin,additionalProperty:[{'@type':'PropertyValue',name:'重量',value:101,unitText:'g'}]};
  const env={...environment([row]),PERSONAL_GITHUB_CLIENT_SECRET:'test-only-secret'};
  const target='https://store.shopping.yahoo.co.jp/newshop/item.html';
  assert.equal(editorialProducts(env).some(p=>p.target===target),false);
  const product={source:'yahoo',title:'検証用 マウス M650',productUrl:target,lookupJAN:gtin,lookupCondition:'new',description:'販売者の未許諾説明 999g'};
  const selection=independentMatch(product,env,'test-owner');
  assert.ok(selection?.independent);
  const input={input:'C',provider:'yahoo',channel:'threads',target,match:selection.match};
  const draft=await (await post(env,input)).json();
  assert.match(draft.text,/101g/);
  assert.doesNotMatch(draft.text,/999g|未許諾/);
  assert.equal(draft.plan.posts.length,3);
  assert.equal((await post(env,{...input,action:'copy',edited:draft.original,reviewKey:draft.reviewKey})).status,200);
  assert.equal((await post(env,{...input,target:target.replace('newshop','other')})).status,400);
  assert.equal((await post(env,{...input,match:{...input.match,signature:'0'.repeat(64)}})).status,400);
  for (const change of [{lookupCondition:'used'},{lookupJAN:'4901234567895'},{title:product.title+' 専用ケース'},{title:'別ブランド マウス M650'},{title:'検証用 マウス M650L'}]) assert.equal(independentMatch({...product,...change},env,'test-owner'),null);
  for (const changed of [environment([row],{generation:false}),environment([row],{until:0}),environment([row,row]),environment([{...row,url:'https://icecat.biz/test'}],{host:'icecat.biz'})]) {
    const blocked={...changed,PERSONAL_GITHUB_CLIENT_SECRET:env.PERSONAL_GITHUB_CLIENT_SECRET};
    assert.equal(independentMatch(product,blocked,'test-owner'),null);
    assert.equal((await post(blocked,input)).status,400);
  }
  const other=independentMatch(product,env,'another-owner');
  assert.equal((await post(env,{...input,match:other.match})).status,400);
  const memory = new Map();
  const storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
  const saved=threadsDraft(storage,'test-owner',false);
  assert.equal(saved.save({...input,edited:draft.original,affiliate:'not-stored',title:row.name}),true);
  const restored=saved.load();
  assert.deepEqual(restored,input);
  assert.equal(threadsDraft(storage,'another-owner',false).load(),null);
  assert.equal((await (await post(env,restored)).json()).reviewKey,draft.reviewKey);
  assert.equal((await post({...environment([row],{until:0}),PERSONAL_GITHUB_CLIENT_SECRET:env.PERSONAL_GITHUB_CLIENT_SECRET},restored)).status,400);
  assert.equal(saved.save({...input,match:{...input.match,extra:'no'}}),false);
  assert.equal(saved.save({...input,match:{...input.match,signature:'not-signed'}}),false);
  let calls=0;
  const send=async()=>{calls++;return Response.json({hits:[{code:'newshop_item',name:product.title,price:2000,url:target,janCode:gtin,condition:'new'}]})};
  const config={URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true',URENAVI_FREE_YAHOO_APP_ID:'fixture'};
  const standard=(await yahoo.createYahoo(config,send).search({mode:'search',keyword:'マウス'})).products[0];
  assert.equal(standard.lookupJAN,undefined);
  const personal=(await yahoo.createYahoo(config,send,null,{includeIdentity:true}).search({mode:'search',keyword:'マウス'})).products[0];
  assert.equal(personal.lookupJAN,gtin);
  assert.equal(personal.lookupCondition,'new');
  assert.equal(calls,2);
});

test('reserved search to three reviewed posts strips upstream lookup metadata and prevents extra upstream calls',async()=>{
  const gtin='4901234567894';
  const row={'@type':'Product',brand:'検証用',model:'M650',category:'マウス',name:'検証用 マウス M650',
    url:'https://maker.example/m650',gtin,additionalProperty:[{'@type':'PropertyValue',name:'重量',value:101,unitText:'g'}]};
  const target='https://store.shopping.yahoo.co.jp/newshop/item.html';
  const env={...environment([row]),PERSONAL_GITHUB_CLIENT_SECRET:'fixture',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true',
    URENAVI_FREE_YAHOO_APP_ID:'fixture',URENAVI_FREE_REDIS_URL:'https://fixture.upstash.io',URENAVI_FREE_REDIS_TOKEN:'fixture',
    PERSONAL_UPSTASH_EMAIL:'fixture@example.invalid',PERSONAL_UPSTASH_API_KEY:'fixture'};
  const now=Math.floor(Date.now()/1000);
  let calls=0,redis=0;
  const worker=personalWorker({auth:async()=> 'test-owner',
    catalogPolicy:{yahoo:{live:true,grant:{unit:'gtin-test',start:now-1,end:now+60,remaining:1}}},
    usageFetch:async url=>Response.json(url.endsWith('/databases')?[{database_id:'96ad0856-03b1-4ee7-9666-e81abd0349e1',endpoint:'fixture',type:'free',state:'active',auto_upgrade:false,db_request_limit:500000}]:{total_monthly_requests:1}),
    redisFetch:async()=>Response.json({result:++redis===1?'send':1}),
    providerFetch:async()=>{calls++;return Response.json({hits:[{code:'shop_item',name:row.name,description:'未許諾 999g',url:target,price:2000,janCode:gtin,condition:'new'}]})}
  });
  const response=await worker.fetch(new Request(origin+'/api/yahoo?mode=search&keyword='+encodeURIComponent('マウス'),{headers:{'Sec-Fetch-Site':'same-origin'}}),env);
  assert.equal(response.status,200);
  const product=(await response.json()).products[0];
  assert.equal(product.lookupJAN,undefined);
  assert.equal(product.lookupCondition,undefined);
  assert.equal(product.selection.independent,true);
  const input={input:'C',match:product.selection.match,provider:'yahoo',target,channel:'threads'};
  const send=body=>worker.fetch(new Request(origin+'/api/personal-copy',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
  const draft=await (await send(input)).json();
  assert.equal(draft.plan.posts.length,3);
  assert.doesNotMatch(draft.text,/999g/);
  assert.equal((await send({...input,action:'copy',edited:draft.original,reviewKey:draft.reviewKey})).status,200);
  assert.equal(calls,1);
  assert.equal(redis,2);
});
test('licensed measured feed preserves all independent positive fractional measurements',async()=>{
  const row={'@type':'Product',brand:'検証用',model:'KT80',category:'ケトル',name:'検証用 ケトル KT80',
    url:'https://maker.example/kt80',offers:{url:'https://store.shopping.yahoo.co.jp/test/kt80.html'},
    additionalProperty:[['容量',0.8,'L'],['重量',0.99,'kg'],['外寸幅',16.5,'cm'],['外寸奥行',22.3,'cm'],['外寸高さ',21.6,'cm']].map(([name,value,unitText])=>({'@type':'PropertyValue',name,value,unitText}))};
  const env=environment([row]);
  const input={input:'C',provider:'yahoo',channel:'threads',target:row.offers.url};
  const result=await (await post(env,input)).json();
  for(const value of ['0.8L','0.99kg','16.5×奥行22.3×高さ21.6cm']) {
    assert.ok(result.evidence.includes(value),value);
    assert.ok(result.text.includes(value),value);
  }
  assert.equal(result.plan.posts.length,3);
  assert.equal((await post(env,{...input,action:'copy',reviewKey:result.reviewKey,edited:result.original})).status,200);
  assert.equal((await post(environment([row],{generation:false}),input)).status,400);
});
test('licensed independent capability leads generic product copy, invalid capability and revoked rights remain closed',async()=>{
  const row={'@type':'Product',brand:'検証用',model:'KT80',category:'ケトル',name:'検証用 ケトル KT80',
    url:'https://maker.example/kt80',offers:{url:'https://store.shopping.yahoo.co.jp/test/kt80.html'},
    additionalProperty:[{'@type':'PropertyValue',name:'機能',value:'左右どちら側からでも水量を確認できる'},{'@type':'PropertyValue',name:'容量',value:0.8,unitText:'L'}]};
  const env=environment([row]),input={input:'C',provider:'yahoo',channel:'threads',target:row.offers.url};
  const draft=await (await post(env,input)).json();
  assert.match(draft.text,/水量を確認できる[\s\S]*0.8L/);
  assert.equal(draft.plan.topic,'visibility');
  assert.equal((await post(env,{...input,action:'copy',edited:draft.original,reviewKey:draft.reviewKey})).status,200);
  assert.equal((await post(environment([row],{generation:false}),input)).status,400);
  assert.equal((await post(environment([{...row,additionalProperty:[{...row.additionalProperty[0],value:'絶対安全'}]}]),input)).status,400);
});

test('verified model evidence works at a different seller without Tavily, rejects conflicting identity and restores a signed draft',async()=>{
  const env={PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',PERSONAL_GITHUB_CLIENT_SECRET:'test-only-secret'};
  for(const [title,expected] of [
    ['サーモス 真空断熱ケータイマグ JNL-S500 500mL',/食洗機/],
    ['コクヨ ハリナックスプレス 青 SLN-MPH105B',/針を使わず/]
  ]){
    const target='https://store.shopping.yahoo.co.jp/other-shop/'+encodeURIComponent(title.includes('JNL')?'new-bottle':'new-binder')+'.html';
    assert.ok(!editorialProducts(env).some(p=>p.target===target));
    const item={source:'yahoo',productUrl:target,title,lookupCondition:'new',description:'売り文句は使わない'};
    const selection=independentMatch(item,env,'test-owner');
    assert.ok(selection?.match.modelEvidence);
    const input={input:'C',provider:'yahoo',target,channel:'threads',match:selection.match};
    const result=await (await post(env,input)).json();
    assert.match(result.text,expected);
    assert.equal(result.plan.posts.length,3);
    assert.equal(new Set(result.plan.posts.map(p=>p.text)).size,3);
    assert.equal((await post(env,{...input,action:'copy',edited:result.original,reviewKey:result.reviewKey})).status,200);
    assert.equal((await post(env,{...input,target:target.replace('other-shop','bad-shop')})).status,400);
    assert.equal((await post(env,{...input,match:{...selection.match,signature:'0'.repeat(64)}})).status,400);
    const memory=new Map();
    const saved=threadsDraft({getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},'test-owner',false);
    assert.equal(saved.save(input),true);assert.deepEqual(saved.load(),input);
    for(const changed of [{lookupCondition:'used'},{title:title+' 交換用'},{title:title+' 別売'},{title:title+' XX-999'},{title:title.replace('サーモス','別メーカー').replace('コクヨ','別メーカー')}]){
      assert.equal(independentMatch({...item,...changed},env,'test-owner'),null);
    }
    if(title.includes('500mL'))assert.equal(independentMatch({...item,title:title+' 750mL'},env,'test-owner'),null);
  }
});
test('arbitrary licensed models are found by complete identity if JAN is absent, never by partial or contradictory identifier',async()=>{
  const specs=[
    {brand:'検証メーカーA',category:'マウス',model:'M650',additionalProperty:[{'@type':'PropertyValue',name:'重量',value:101,unitText:'g'}]},
    {brand:'検証メーカーB',category:'折りたたみ傘',model:'UM-90',additionalProperty:[{'@type':'PropertyValue',name:'収納時全長',value:23,unitText:'cm'},{'@type':'PropertyValue',name:'重量',value:185,unitText:'g'},{'@type':'PropertyValue',name:'親骨の長さ',value:55,unitText:'cm'}]}
  ].map((row,i)=>({...row,'@type':'Product',name:[row.brand,row.category,row.model].join(' '),url:'https://maker.example/p'+i,gtin:['4901234567894','4901234567887'][i]}));
  const env={...environment(specs),PERSONAL_GITHUB_CLIENT_SECRET:'test-only-secret'};
  for(const [i,row] of specs.entries()){
    const item={source:'yahoo',productUrl:'https://store.shopping.yahoo.co.jp/unregistered/p'+i+'.html',title:row.name,lookupCondition:'new',lookupJAN:null};
    const selection=independentMatch(item,env,'test-owner');
    assert.ok(selection?.match.modelEvidence);
    const body={input:'C',provider:'yahoo',target:item.productUrl,channel:'threads',match:selection.match};
    const result=await (await post(env,body)).json();
    assert.equal(result.plan.posts.length,3);
    assert.match(result.text,i===0?/101g/:/185g/);
    for(const change of [{lookupJAN:'4901234567895'},{title:row.name+'X'},{title:row.name+' 交換用'}])assert.equal(independentMatch({...item,...change},env,'test-owner'),null);
    assert.equal((await post({...env,PERSONAL_SUPPLIER_GRANT:JSON.stringify({...JSON.parse(env.PERSONAL_SUPPLIER_GRANT),until:0})},body)).status,400);
  }
});

test('household capabilities from licensed unregistered products create distinct grounded three-post plans',async()=>{
  const cases=[
    ['保存容器','積み重ねて収納できる','stacking'],
    ['洗濯用品','吊り下げて収納できる','hanging'],
    ['キッチン収納用品','マグネットで固定できる','magnetic'],
    ['収納トレー','仕切りの位置を変更できる','partition'],
    ['調理用品','食器洗い乾燥機で洗える','dishwasher'],
    ['掃除用具','長さを調整できる','length']
  ];
  const rows=cases.map(([category,action],i)=>{
    const row=make(category,[['機能',action]]);
    row.model='HX-'+(101+i);row.name=[row.brand,category,row.model].join(' ');return row;
  });
  // make() supplies an undefined unit for these unitless facts; JSON omits it.
  const env=environment(rows);
  const topics=new Set();
  for(const [i,row] of rows.entries()){
    const input={input:'C',channel:'threads',provider:'yahoo',target:row.offers.url};
    const response=await post(env,input);
    assert.equal(response.status,200,cases[i][0]+' '+await response.clone().text());
    const draft=await response.json();
    assert.ok(draft.text.includes(cases[i][1]));
    assert.equal(draft.plan.topic,cases[i][2]);
    assert.equal(new Set(draft.plan.posts.map(p=>p.text)).size,3);
    topics.add(draft.plan.posts[0].text);
    assert.equal((await post(env,{...input,action:'copy',edited:draft.original,reviewKey:draft.reviewKey})).status,200);
    assert.equal((await post(environment(rows,{generation:false}),input)).status,400);
  }
  assert.equal(topics.size,cases.length);
});

test('one independent licensed model is reusable on both markets without passing the old affiliate link or contacting a source',async()=>{
  const owner='github:53428262';
  const worker=personalWorker({auth:async()=>owner,providerFetch:async()=>{throw new Error('unexpected upstream')}});
  const row={'@type':'Product',brand:'検証メーカー',model:'HX-101',category:'保存容器',name:'検証メーカー 保存容器 HX-101',
    url:'https://maker.example/hx101',gtin:'4901234567894',
    additionalProperty:[{'@type':'PropertyValue',name:'機能',value:'積み重ねて収納できる'}]};
  const env={...environment([row]),PERSONAL_GITHUB_CLIENT_SECRET:'test-only-secret'};
  const yahoo={source:'yahoo',productUrl:'https://store.shopping.yahoo.co.jp/newseller/item.html',title:row.name+' 収納用品',lookupCondition:'new',lookupJAN:row.gtin};
  const rakuten={source:'rakuten',productUrl:'https://item.rakuten.co.jp/newseller/item/',title:row.name+' 収納用品'};
  const y=independentMatch(yahoo,env,owner);
  const r=independentMatch(rakuten,env,owner,true);
  assert.ok(y?.independent);assert.ok(r?.independent);
  assert.equal(independentMatch(rakuten,env,owner),null);
  assert.equal(independentMatch(rakuten,env,'another-owner',true),null);
  assert.notEqual(y.match.signature,r.match.signature);
  const send=body=>worker.fetch(new Request(origin+'/api/personal-copy',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
  const input={input:'C',provider:'rakuten',channel:'threads',target:rakuten.productUrl,match:r.match};
  const draft=await (await send(input)).json();
  assert.match(draft.text,/積み重ねて収納できる/);assert.match(draft.text,/▼楽天市場で見る/);
  assert.equal(draft.plan.posts.length,3);
  assert.equal((await send({...input,action:'copy',edited:draft.original,reviewKey:draft.reviewKey})).status,200);
  assert.equal((await send({...input,match:y.match})).status,400);
  assert.equal((await send({...input,provider:'yahoo'})).status,400);
  assert.equal((await send({...input,target:'https://item.rakuten.co.jp/other/store/'})).status,400);
  for(const patch of [{title:row.name+' HX-102'},{title:row.name+' 交換用'},{title:row.name+' 中古'},{lookupCondition:'used'}])assert.equal(independentMatch({...rakuten,...patch},env,owner,true),null);
  const memory=new Map(),storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
  const saved=threadsDraft(storage,owner,false);
  assert.equal(saved.save(input),true);assert.deepEqual(saved.load(),input);
  assert.equal((await send(saved.load())).status,200);
  assert.equal(saved.save({...input,match:undefined}),false);
});

test('numeric household model is supported by exact identity or confirmed JAN, never a number in an ambiguous product title',async()=>{
  const row={'@type':'Product',brand:'検証メーカー',model:'3398',category:'キッチン収納用品',name:'検証メーカー キッチン収納用品 3398',
    url:'https://maker.example/3398',gtin:'4901234567894',
    additionalProperty:[{'@type':'PropertyValue',name:'機能',value:'マグネットで固定できる'}]};
  const env={...environment([row]),PERSONAL_GITHUB_CLIENT_SECRET:'test-only-secret'},owner='github:53428262';
  const product={source:'rakuten',productUrl:'https://item.rakuten.co.jp/test/3398/',title:row.name};
  assert.ok(independentMatch(product,env,owner,true));
  for(const title of [row.name+' 3399', row.name+' お買い得',row.name+' 中古',row.name.replace('3398','33980')])
    assert.equal(independentMatch({...product,title},env,owner,true),null);
  const y={...product,source:'yahoo',productUrl:'https://store.shopping.yahoo.co.jp/test/3398.html',title:row.name+' 収納',lookupCondition:'new',lookupJAN:row.gtin};
  assert.ok(independentMatch(y,env,owner));
  assert.equal(independentMatch({...y,lookupJAN:'4901234567887'},env,owner),null);
  assert.equal(independentMatch({...y,title:row.name+' 3399'},env,owner),null);
});


test('verified existing numeric model tolerates nonnumeric color and product series labels, not other models',()=>{
 const env={PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',PERSONAL_GITHUB_CLIENT_SECRET:'test-only-secret'};
 const item={source:'yahoo',productUrl:'https://store.shopping.yahoo.co.jp/other-shop/bottle.html',title:'サーモス JNL-S500 SN-WH 真空断熱ケータイマグ（JNL-S シリーズ） スノーホワイト',lookupCondition:'new'};
 assert.ok(independentMatch(item,env,'test-owner')?.match.modelEvidence);
 for(const suffix of [' JNL-S501',' APJ-500',' カバー',' 互換',' 750mL'])assert.equal(independentMatch({...item,title:item.title+suffix},env,'test-owner'),null);
 assert.equal(independentMatch({...item,title:item.title.replace('サーモス','別メーカー')},env,'test-owner'),null);
});
