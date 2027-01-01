import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {personalWorker} from '../personal-worker.mjs';
import {authorizeBridge,proxyRakuten} from '../personal/rakuten-proxy.mjs';
const env={PERSONAL_ORIGIN:'https://urenavi-personal.test.workers.dev',PERSONAL_FIXTURES:'false',PERSONAL_GITHUB_CLIENT_SECRET:'fixture-secret-only'};
const owner='github:53428262',now=Date.now();
const params={mode:'search',keyword:'便利グッズ',minPrice:'1000',maxPrice:'5000'},intent=randomUUID();
const target='https://item.rakuten.co.jp/shop/abc/';
const item={itemCode:'shop:123',itemName:'生活雑貨 ABC-123',itemPrice:2000,itemUrl:target,affiliateUrl:'https://hb.afl.rakuten.co.jp/hgc/fixture/?pc='+encodeURIComponent(target),reviewCount:120,reviewAverage:4.5,affiliateRate:3,shopName:'fixture'};
test('bridge requires owner and binds proof to exact query, intent, and expiry',async()=>{
 let calls=0;
 const result=await proxyRakuten(params,intent,env,owner,async(url,init)=>{
  calls++;assert.match(url,/vercel\.app\/api\/search$/);assert.equal(init.redirect,'error');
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
test('Worker verifies proof and never contacts other provider after an unknown or limited result',async()=>{
 let calls=0;let status=429;const app=personalWorker({auth:async()=>owner,bridgeFetch:async(_url,init)=>{
   calls++;const body=JSON.parse(init.body),proof=init.headers['X-Urenavi-Personal-Proof'];
   const verify=await app.fetch(new Request(env.PERSONAL_ORIGIN+'/api/personal-rakuten-verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body,proof})}),env);
   assert.equal(verify.status,200);
   return new Response('{}',{status});
 },providerFetch:()=>{throw Error('unexpected direct provider')},usageFetch:()=>{throw Error('unexpected usage')},redisFetch:()=>{throw Error('unexpected redis')}});
 const query='/api/catalog?'+new URLSearchParams({...params,operationId:intent});
 assert.equal((await app.fetch(new Request(env.PERSONAL_ORIGIN+query),env)).status,403);
 assert.equal(calls,0);
 const req=()=>new Request(env.PERSONAL_ORIGIN+query,{headers:{'Sec-Fetch-Site':'same-origin'}});
 assert.equal((await app.fetch(req(),env)).status,429);assert.equal(calls,1);
 assert.equal(calls,1);
});
