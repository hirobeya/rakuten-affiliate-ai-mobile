import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {personalWorker} from '../personal-worker.mjs';
import {authorizeBridge,proxyRakuten,reservedProxyRakuten,checkBridgeAccess,checkBridgeRoundTrip} from '../personal/rakuten-proxy.mjs';
const env={PERSONAL_ORIGIN:'https://urenavi-personal.test.workers.dev',PERSONAL_FIXTURES:'false',PERSONAL_GITHUB_CLIENT_SECRET:'fixture-secret-only',PERSONAL_RAKUTEN_VERCEL_AUTOMATION_SECRET:'fixture-automation-secret'};
const owner='github:53428262',now=Date.now();
const params={mode:'search',keyword:'便利グッズ',minPrice:'1000',maxPrice:'5000'},intent=randomUUID();
const target='https://item.rakuten.co.jp/shop/abc/';
const item={itemCode:'shop:123',itemName:'生活雑貨 ABC-123',itemPrice:2000,itemUrl:target,affiliateUrl:'https://hb.afl.rakuten.co.jp/hgc/fixture/?pc='+encodeURIComponent(target),reviewCount:120,reviewAverage:4.5,affiliateRate:3,shopName:'fixture'};
test('bridge requires owner and binds proof to exact query, intent, and expiry',async()=>{
 let calls=0;
 const result=await proxyRakuten(params,intent,env,owner,async(url,init)=>{
  calls++;assert.match(url,/vercel\.app\/api\/search$/);assert.equal(init.redirect,'manual');assert.equal(init.headers['x-vercel-protection-bypass'],env.PERSONAL_RAKUTEN_VERCEL_AUTOMATION_SECRET);
  const body=JSON.parse(init.body),proof=init.headers['X-Urenavi-Personal-Proof'];
  assert.equal(authorizeBridge(body,proof,env,now),true);
  assert.equal(authorizeBridge({...body,keyword:'other'},proof,env,now),false);
  assert.equal(authorizeBridge({...body,intent:randomUUID()},proof,env,now),false);
  assert.equal(authorizeBridge(body,proof,env,now+60000),false);
  return Response.json({items:[item]});
 },now);
 assert.equal(calls,1);assert.equal(result.status,200);
 assert.equal(result.data.products[0].affiliateUrl,item.affiliateUrl);
 assert.ok(result.data.products[0].rakutenLinkProof);
 assert.equal((await proxyRakuten(params,intent,env,'other',()=>{throw Error('must not send');},now)).status,400);
});
test('missing server authentication stops before any backend or provider request',async()=>{
 const closed={...env,PERSONAL_RAKUTEN_VERCEL_AUTOMATION_SECRET:undefined};
 const app=personalWorker({auth:async()=>owner,bridgeFetch:()=>{throw Error('unexpected bridge')},usageFetch:()=>{throw Error('unexpected usage')},redisFetch:()=>{throw Error('unexpected redis')}});
 const query='/api/catalog?'+new URLSearchParams({...params,operationId:intent});
 const response=await app.fetch(new Request(env.PERSONAL_ORIGIN+query,{headers:{'Sec-Fetch-Site':'same-origin'}}),closed);
 assert.equal(response.status,503);assert.match((await response.json()).message,/認証が未設定/);
 let calls=0;
 assert.equal((await proxyRakuten(params,intent,closed,owner,async()=>{calls++;},now)).status,503);
 assert.equal(calls,0);
});
test('persistent pending guard blocks a new operation after unknown or 429',async()=>{
 for(const status of [429,503]){
  let calls=0,pending=false;
  const command=async(script)=>{assert.match(script,/local current/);if(pending)return 'pending';pending=true;return 'send';};
  const send=async()=>{calls++;return new Response('{}',{status});};
  const first=await reservedProxyRakuten(params,intent,env,owner,command,send,now);
  assert.equal(first.status,status);
  const second=await reservedProxyRakuten(params,randomUUID(),env,owner,command,send,now+1);
  assert.equal(second.status,503);assert.match(second.data.message,/新規送信していません/);assert.equal(calls,1);
 }
});
test('server verifies exact signed query without disclosing automation secret',async()=>{
 const app=personalWorker({auth:async()=>owner});
 let checked=0;
 const result=await proxyRakuten(params,intent,env,owner,async(_url,init)=>{
  const body=JSON.parse(init.body),proof=init.headers['X-Urenavi-Personal-Proof'];
  const verify=await app.fetch(new Request(env.PERSONAL_ORIGIN+'/api/personal-rakuten-verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body,proof})}),env);
  assert.equal(verify.status,200);assert.deepEqual(await verify.json(),{verified:true});checked++;
  return Response.json({items:[item]});
 },now);
 assert.equal(result.status,200);assert.equal(checked,1);
});

test('reservation is settled only after a successful authenticated catalog response',async()=>{
 let claims=0,settlements=0,sends=0;
 const command=async(script)=>{if(script.includes('local current')){claims++;return 'send';}settlements++;return 1;};
 const result=await reservedProxyRakuten(params,intent,env,owner,command,async()=>{sends++;return Response.json({items:[item]});},now);
 assert.equal(result.status,200);assert.equal(claims,1);assert.equal(sends,1);assert.equal(settlements,1);
});

test('bridge check deliberately rejects its proof and classifies access without calling the provider',async()=>{
 let count=0;
 const reached=await checkBridgeAccess(env,owner,async(_url,init)=>{
  count++;assert.equal(init.redirect,'manual');assert.equal(init.headers['X-Urenavi-Personal-Proof'],'diagnostic-invalid');assert.deepEqual(JSON.parse(init.body),{personal:true});
  return Response.json({message:'本人専用検索の認証を確認できません。送信はありません。'},{status:403});
 });
 assert.deepEqual(reached,{state:'backend_reached',status:403});assert.equal(count,1);
 assert.deepEqual(await checkBridgeAccess(env,owner,async()=>new Response(null,{status:302,headers:{location:'https://vercel.com/login?secret=discarded'}})),{state:'redirect',status:302,target:'vercel_login'});
 assert.deepEqual(await checkBridgeAccess(env,owner,async()=>{throw new TypeError('sensitive error');}),{state:'transport_error'});
});

test('round-trip diagnostic submits valid proof but a pre-provider invalid normalized keyword',async()=>{
 const result=await checkBridgeRoundTrip(env,owner,async(_url,init)=>{
  const body=JSON.parse(init.body);
  assert.equal(authorizeBridge(body,init.headers['X-Urenavi-Personal-Proof'],env,now),true);
  assert.ok(body.keyword.normalize('NFKC').length>128);
  return Response.json({message:'検索条件を確認してください。'},{status:400});
 },now);
 assert.deepEqual(result,{state:'round_trip_verified',status:400});
});

test('proxy explicitly ranks returned candidates without a second provider request',async()=>{
 const rows=[
  {...item,itemCode:'shop:1',reviewCount:5,itemPrice:500,affiliateRate:1},
  {...item,itemCode:'shop:2',reviewCount:200,itemPrice:3000,affiliateRate:5},
  {...item,itemCode:'shop:3',reviewCount:50,itemPrice:1000,affiliateRate:2},
  {...item,itemCode:'shop:4',reviewCount:null,itemPrice:300,affiliateRate:null}
 ];
 for(const [mode,order] of [['search',['shop:1','shop:2','shop:3','shop:4']],['popular',['shop:2','shop:3','shop:1','shop:4']],['commission',['shop:2','shop:3','shop:1','shop:4']],['budget',['shop:4','shop:1','shop:3','shop:2']]]){
  let sends=0;
  const result=await proxyRakuten({...params,mode},randomUUID(),env,owner,async()=>{sends++;return Response.json({items:rows});},now);
  assert.equal(result.status,200);assert.equal(sends,1);
  assert.deepEqual(result.data.products.map(p=>p.code),order);
 }
});
test('authenticated search keeps an explicit listing family and returns a signed draft, without extra search',async()=>{
 const configured={...env,URENAVI_FREE_REDIS_URL:'https://fixture.upstash.io',URENAVI_FREE_REDIS_TOKEN:'fixture',PERSONAL_UPSTASH_EMAIL:'fixture@example.invalid',PERSONAL_UPSTASH_API_KEY:'fixture-key'};
 let sends=0,reservations=0;
 const app=personalWorker({auth:async()=>owner,providerFetch:()=>{throw Error('no direct search');},
  usageFetch:async url=>Response.json(url.endsWith('/databases')?[{database_id:'96ad0856-03b1-4ee7-9666-e81abd0349e1',endpoint:'fixture',type:'free',state:'active',auto_upgrade:false,db_request_limit:500000}]:{total_monthly_requests:1}),
  redisFetch:async()=>Response.json({result:++reservations===1?'send':1}),
  bridgeFetch:async()=>{sends++;return Response.json({items:[{...item,itemName:'水筒 350ml 500ml 600ml AB-350 AB-500 AB-600'},{...item,itemCode:'shop:124',itemName:'水筒 AB-350 AB-500'}]});}});
 const query='/api/catalog?'+new URLSearchParams({...params,operationId:randomUUID()});
 const response=await app.fetch(new Request(env.PERSONAL_ORIGIN+query,{headers:{'Sec-Fetch-Site':'same-origin'}}),configured);
 assert.equal(response.status,200);
 const {products}=await response.json();
 assert.equal(products[0].identityState,'family');assert.equal(products[0].selection.family,true);
 assert.equal(products[1].identityState,'ambiguous');assert.equal(products[1].selection,undefined);
 assert.equal(sends,1);
});
