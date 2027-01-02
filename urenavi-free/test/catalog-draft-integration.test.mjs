import test from 'node:test';
import assert from 'node:assert/strict';
import {personalWorker} from '../personal-worker.mjs';
import {catalogDraftProof} from '../personal/catalog-draft.mjs';

test('owner can review and copy original catalogue draft with provider link cue, no new searches or model calls',async()=>{
 const origin='https://urenavi-personal.test.workers.dev',owner='github:53428262';
 const env={PERSONAL_FIXTURES:'false',PERSONAL_ORIGIN:origin,PERSONAL_GITHUB_CLIENT_SECRET:'test-only'};
 const forbid=()=>{throw Error('no upstream calls');};
 const worker=personalWorker({auth:async()=>owner,providerFetch:forbid,redisFetch:forbid,usageFetch:forbid,bridgeFetch:forbid});
 for(const [provider,target] of [['rakuten','https://item.rakuten.co.jp/shop/x/'],['yahoo','https://store.shopping.yahoo.co.jp/shop/x.html']]){
  for(const [title,description,family] of [['収納ボックス KX-123','外寸: 幅40×奥行30×高さ20cm',false],['水筒 350ml 500ml 600ml AB-350 AB-500 AB-600',undefined,true]]){
  const selection=catalogDraftProof({source:provider,title,productUrl:target},description,env,owner);
  assert.ok(selection);assert.equal(Boolean(selection.family),family);
  const body={input:'C',provider,target,channel:'threads',catalogProof:selection.proof};
  const send=async b=>worker.fetch(new Request(origin+'/api/personal-copy',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(b)}),env);
  const response=await send(body);assert.equal(response.status,200);
  const data=await response.json();assert.ok(data.reviewKey);assert.equal(data.plan.posts.length,3);
  assert.match(data.text,provider==='rakuten'?/▼楽天市場で見る$/:/▼Yahoo!ショッピングで見る$/);
  const copy=await send({...body,edited:data.original,reviewKey:data.reviewKey,action:'copy'});assert.equal(copy.status,200);
  assert.equal((await copy.json()).text,data.text);
  assert.equal((await send({...body,edited:'未確認の改変',reviewKey:data.reviewKey,action:'copy'})).status,409);
  if(family)assert.match(data.original,/商品名には350mL・500mL・600mL/);
  }
 }
});
test('Yahoo reserved search handles an unregistered assortment with multiple models and creates copy without extra API calls',async()=>{
 const origin='https://urenavi-personal.test.workers.dev',owner='github:53428262';
 const env={PERSONAL_FIXTURES:'false',PERSONAL_ORIGIN:origin,PERSONAL_GITHUB_CLIENT_SECRET:'test-only',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true',
 URENAVI_FREE_YAHOO_APP_ID:'fixture',URENAVI_FREE_REDIS_URL:'https://fixture.upstash.io',URENAVI_FREE_REDIS_TOKEN:'fixture',PERSONAL_UPSTASH_EMAIL:'fixture@example.invalid',PERSONAL_UPSTASH_API_KEY:'fixture'};
 const now=Math.floor(Date.now()/1000);
 const target='https://store.shopping.yahoo.co.jp/shop/x.html';
 let calls=0,redis=0;
 const worker=personalWorker({auth:async()=>owner,catalogPolicy:{yahoo:{live:true,grant:{unit:'listing-test',start:now-1,end:now+60,remaining:1}}},
 usageFetch:async url=>Response.json(url.endsWith('/databases')?[{database_id:'96ad0856-03b1-4ee7-9666-e81abd0349e1',endpoint:'fixture',type:'free',state:'active',auto_upgrade:false,db_request_limit:500000}]:{total_monthly_requests:1}),
 redisFetch:async()=>Response.json({result:++redis===1?'send':1}),
 providerFetch:async()=>{calls++;return Response.json({hits:[{code:'fixture_set',name:'保存容器 7点セット 耐熱ガラス AB-123 CD-456',description:'セット内容は商品ページをご覧ください。',url:target,price:2000,condition:'new',review:{rate:4.7,count:300}}]});}});
 const response=await worker.fetch(new Request(origin+'/api/yahoo?mode=search&keyword='+encodeURIComponent('保存容器'),{headers:{'Sec-Fetch-Site':'same-origin'}}),env);
 assert.equal(response.status,200);
 const hit=(await response.json()).products[0];
 assert.equal(hit.identityState,'listing');assert.equal(hit.selection.listing,true);
 const body={input:'C',provider:'yahoo',target,channel:'threads',catalogProof:hit.selection.proof};
 const send=b=>worker.fetch(new Request(origin+'/api/personal-copy',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(b)}),env);
 const generated=await send(body);assert.equal(generated.status,200);
 const data=await generated.json();assert.equal(data.plan.posts.length,3);assert.match(data.original,/7点セット、耐熱ガラス/);
 assert.equal((await send({...body,edited:data.original,reviewKey:data.reviewKey,action:'copy'})).status,200);
 assert.equal(calls,1);
});
