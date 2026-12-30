'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handleYahoo}=require('../api/yahoo');
const {normalize, createYahoo}=require('../lib/yahoo');
const sha='a'.repeat(40), now=Date.parse('2026-11-27T06:00:00Z');
const env={URENAVI_FREE_YAHOO_ENABLED:'true',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true',URENAVI_FREE_YAHOO_APP_ID:'fixture',URENAVI_FREE_REDIS_URL:'https://chief-panda-222800.upstash.io',URENAVI_FREE_REDIS_TOKEN:'fixture'};
const preview={sha,isIsolatedPreview:true};
const query={keyword:'傘',mode:'search',maxPrice:''};
const hit={code:'store_item',name:'傘',price:1500,url:'https://store.shopping.yahoo.co.jp/store/item.html',review:{rate:4.5,count:100},seller:{name:'店'}};
test('Yahoo normalization rejects foreign links and retains source',()=>{
 assert.equal(normalize({...hit,url:'https://evil.example/item'}),null);
 assert.equal(normalize(hit).source,'yahoo');
 assert.equal(normalize(hit).estimatedCommission,null);
});
test('Yahoo QA blocks missing grant before any communication',async()=>{
 const fail=()=>assert.fail('unexpected communication');
 assert.equal((await handleYahoo({...env,URENAVI_FREE_YAHOO_ENABLED:''},preview,query,{client:'fixture',now:()=>now,redisFetch:fail,providerFetch:fail})).status,503);
});
test('Yahoo successful search reserves and settles independently',async()=>{
 const calls=[];
 const result=await handleYahoo(env,preview,query,{client:'fixture',now:()=>now,redisFetch:async(_,opts)=>{const args=JSON.parse(opts.body);calls.push(args);assert.equal(args[args[2] === 8 ? 4 : 3],'urenavi:free:yahoo:v1:pending');return Response.json({result:args[2]===8?['send']:1});},providerFetch:async url=>{assert.equal(url.hostname,'shopping.yahooapis.jp');return Response.json({hits:[hit]});}});
 assert.equal(result.status,200);assert.equal(result.data.products[0].price,1500);assert.equal(calls.length,2);
});
test('Yahoo failure does not settle or retry',async()=>{
 let reserve=0, sent=0;
 const result=await handleYahoo(env,preview,query,{client:'fixture',now:()=>now,redisFetch:async()=>{reserve++;return Response.json({result:reserve === 1 ? ['send'] : 1});},providerFetch:async()=>{sent++;return new Response('',{status:429});}});
 assert.equal(result.status,503);assert.equal(result.stage,'YAHOO_HTTP_429');assert.equal(reserve,2);assert.equal(sent,1);
});

test('Yahoo allows more than three sequential requests on one day while retaining atomic usage counting and rate spacing',async()=>{
 let used=0, pending=false, last=-Infinity, clock=now, sends=0;
 const redisFetch=async(_,opts)=>{
   const args=JSON.parse(opts.body);
   if(args[2]===8){
     assert.equal(args.length,16);
     assert.match(args[1],/INCR/);
     assert.match(args[1],/'EX', 2/);
     assert.equal(args[12],336);
     if(pending || clock-last<2000) return Response.json({result:['busy']});
     used++;pending=true;last=clock;
     return Response.json({result:['send']});
   } else { pending=false; }
   return Response.json({result:1});
 };
 const deps={client:'fixture',now:()=>clock,redisFetch,providerFetch:async()=>{sends++;return Response.json({hits:[hit]});}};
 for(let i=0;i<5;i++){assert.equal((await handleYahoo(env,preview,query,deps)).status,200);clock+=2000;}
 clock-=500;
 assert.equal((await handleYahoo(env,preview,query,deps)).status,429);
 assert.equal(used,5);assert.equal(sends,5);
});
test('Yahoo Redis quota or connection error blocks provider before sending',async()=>{
 const result=await handleYahoo(env,preview,query,{client:'fixture',now:()=>now,redisFetch:async()=>new Response('',{status:429}),providerFetch:()=>assert.fail('provider must not be called')});
 assert.equal(result.status,503);
});

test('Yahoo popularity ranks by documented review count, without timed grants',async()=>{
 const result=await handleYahoo(env,preview,{...query,mode:'popular'},{client:'fixture',now:()=>now+86400000,redisFetch:async(_, opts)=>Response.json({result:JSON.parse(opts.body)[2]===8?['send']:1}),providerFetch:async url=>{
 assert.equal(url.searchParams.has('sort'),false);
 assert.equal(url.searchParams.get('query'),'傘');
 return Response.json({hits:[{...hit,code:'low',review:{rate:4.8,count:1}},
   {...hit,code:'mask',name:'マスク',description:'傘と一緒に',review:{count:10000}},hit]});
 }});
 assert.equal(result.status,200);
 assert.deepEqual(result.data.products.map(item => item.reviews),[100,1]);
 assert.equal(result.data.products[0].rank,null);
});

test('Yahoo official high-rating trend preserves source rank and update date', async () => {
  const yahoo = createYahoo(env, async url => {
    assert.match(url.pathname, /highRatingTrendRanking$/);
    return Response.json({ high_rating_trend_ranking: {
      meta: { last_modified: '2026-11-28' },
      ranking_data: [{ rank: 8, item_information: { ...hit, code: 'item', regular_price: 1500 }, seller: { id: 'store' } },
        { rank: 2, item_information: { ...hit, code: 'other', regular_price: 2000 } }]
    } });
  });
  const result = await yahoo.search({ mode: 'trend' });
  assert.equal(result.updatedOn, '2026-11-28');
  assert.deepEqual(result.products.map(item => item.rank), [2, 8]);
  assert.equal(result.products[1].sourceCode, hit.code);
});

test('Yahoo detail uses the official XML endpoint and returns the exact item', async () => {
  const yahoo = createYahoo(env, async (url, options) => {
    assert.equal(url.pathname, '/ShoppingWebService/V1/itemLookup');
    assert.equal(url.searchParams.get('itemcode'), hit.code);
    assert.equal(url.searchParams.has('callback'), false);
    assert.equal(options.headers.Accept, 'application/xml, text/xml');
    assert.equal(url.searchParams.get('responsegroup'), 'large');
    return new Response(`<ResultSet xmlns="urn:yahoo:shopping"><Result>
      <Hit><Code>wrong</Code></Hit>
      <Hit><Code>${hit.code}</Code><Name>傘 &amp; ケース</Name><Url>${hit.url}</Url>
      <Price currency="JPY">1500</Price><Store><Name>店</Name></Store>
      <Description><![CDATA[サンプル説明]]></Description><Review><Count>0</Count></Review>
      <Image><Medium>https://item-shopping.c.yimg.jp/i/g/test-item</Medium></Image></Hit>
    </Result></ResultSet>`);
  });
  const { products: [item] } = await yahoo.search({ mode: 'detail', code: hit.code });
  assert.equal(item.sourceCode, hit.code);
  assert.equal(item.title, '傘 & ケース');
  assert.equal(item.description, 'サンプル説明');
  assert.equal(item.shop, '店');
  assert.equal(item.reviews, 0);
  assert.equal(item.rating, null);
  assert.equal(item.imageUrl, 'https://item-shopping.c.yimg.jp/i/g/test-item');
});

test('Yahoo detail rejects XML with a doctype, malformed data, or missing required fields', async () => {
  const query = { mode: 'detail', code: hit.code };
  for (const body of ['<ResultSet>', '<html/>', '<!DOCTYPE ResultSet><ResultSet/>']) {
    const yahoo = createYahoo(env, async () => new Response(body));
    await assert.rejects(yahoo.search(query), { message: 'YAHOO_DETAIL_XML' });
  }
  const yahoo = createYahoo(env, async () => new Response(
    `<ResultSet><Result><Hit><Code>${hit.code}</Code><Name>傘</Name></Hit></Result></ResultSet>`));
  await assert.rejects(yahoo.search(query), { message: 'YAHOO_DETAIL_FIELDS' });
});

test('all keyword modes exclude unrelated items and apply inclusive bounds before sorting', async () => {
 let requests=0;
 const yahoo=createYahoo(env, async url=>{
   requests++;
   assert.equal(url.searchParams.get('query'),'テント');
   assert.equal(url.searchParams.get('price_from'),'1000');
   assert.equal(url.searchParams.get('price_to'),'2000');
   assert.equal(url.searchParams.has('sort'),false);
   return Response.json({hits:[
     {...hit,code:'high',name:'テント 本体',price:2000,review:{count:12},affiliateRate:8},
     {...hit,code:'part',name:'テント用 補修シート',price:1500,review:{count:200},affiliateRate:50},
     {...hit,code:'above',name:'テント',price:2001,review:{count:100}},
     {...hit,code:'low',name:'テント 収納袋付き',price:1000,review:{count:3},affiliateRate:3},
     {...hit,code:'unrelated',name:'水筒',price:1100,review:{count:500}},
     {...hit,code:'below',name:'テント',price:999}
   ]});
 });
 for (const mode of ['search','budget','popular','rate']) {
   const result=await yahoo.search({keyword:'テント',mode,minPrice:'1000',maxPrice:'2000'});
   assert.deepEqual(result.products.map(item=>item.price),mode==='budget'?[1000,2000]:[2000,1000]);
 }
 assert.equal(requests,4);
});
