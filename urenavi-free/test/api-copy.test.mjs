import {test} from 'node:test';
import assert from 'node:assert/strict';
import {apiCopyAvailable,apiCopyProof,apiCopySource} from '../personal/api-copy.mjs';
import {personalWorker} from '../personal-worker.mjs';
import {readFileSync} from 'node:fs';
const owner='test-owner',origin='https://urenavi-personal.test.workers.dev';
const grant={provider:'yahoo',reference:'TEST ONLY: approved synthetic data',until:Date.now()+3600000,
  analysis:true,generation:true,social:true,affiliate:true,cache:false,storage:false,externalAi:false,channels:['threads']};
const env={PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true',
  PERSONAL_GITHUB_CLIENT_SECRET:'test-only-key',PERSONAL_YAHOO_COPY_GRANT:JSON.stringify(grant)};
const samples=[
  ['JIC スーパーソニックスクラバー NXHT-JP 電動お掃除ブラシ','2種のブラシと4種のパッドで汚れや場所に合わせて掃除できます。','掃除'],
  ['検証用 収納ボックス BX20','取り外せる仕切り板で収納する物に合わせて整理できます。','整理'],
  ['検証用 LEDライト LT80','角度調整アームで作業する位置に合わせて照明できます。','照明']
];
const product=(i=0)=>({source:'yahoo',productUrl:'https://store.shopping.yahoo.co.jp/test/item'+i+'.html',title:samples[i][0],description:samples[i][1]});
const input=(i=0,e=env)=>({input:'A',provider:'yahoo',target:product(i).productUrl,sourceProof:apiCopyProof(product(i),e,owner),channel:'threads'});
const app=personalWorker({auth:async()=>owner,providerFetch:async()=>{throw Error('unexpected live request')}});
const post=(body,e=env)=>app.fetch(new Request(origin+'/api/personal-copy',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),e);

test('unregistered arbitrary products generate from a server-authenticated source without user input or live request',async()=>{
  for (let i=0;i<samples.length;i++){
    const body=input(i);assert.ok(body.sourceProof);
    const response=await post(body);assert.equal(response.status,200);
    const copy=await response.json();assert.match(copy.text,/^PR\n/);
    assert.ok(copy.text.includes(samples[i][2]));assert.ok(copy.reviewKey);
    assert.equal(copy.evidence,samples[i][1]);assert.equal(copy.title,samples[i][0]);
    const verified=await post({...body,action:'copy',edited:copy.original,reviewKey:copy.reviewKey});
    assert.equal(verified.status,200);assert.equal((await verified.json()).text,copy.text);
    assert.equal((await post({...body,action:'copy',edited:copy.original+'絶対安心',reviewKey:copy.reviewKey})).status,409);
  }
});
test('no API source is opened by the search grant alone; tampered, revoked, cross-owner, cross-product, expired and different-medium proofs fail closed',async()=>{
  const closed={...env,PERSONAL_YAHOO_COPY_GRANT:undefined};
  assert.equal(apiCopyAvailable(closed),false);assert.equal(apiCopyProof(product(),closed,owner),null);
  const body=input(),token=body.sourceProof;
  for(const bad of [{...body,sourceProof:token.slice(0,-1)+(token.endsWith('0')?'1':'0')},{...body,target:product(1).productUrl},{...body,channel:'instagram'},{...body,fact:'injected'}]){
    assert.equal((await post(bad)).status,400);
  }
  assert.equal(apiCopySource(body,env,'other-owner'),null);
  assert.equal(apiCopySource(body,env,owner,Date.now()+16*60000),null);
  assert.equal((await post(body,closed)).status,400);
  assert.equal((await post(body,{...env,PERSONAL_YAHOO_COPY_GRANT:JSON.stringify({...grant,social:false})})).status,400);
  assert.equal(apiCopyProof(product(),{...env,PERSONAL_FIXTURES:'true'},owner),null);
});
test('ambiguous or unsafe data cannot pass the new generic relation path',async()=>{
  for(const caption of ['他のモデルでは2種のブラシで汚れに合わせて掃除できます。別モデルです。','専用の薬剤で症状に合わせて改善できます。','仕切りを使って用途に合わせて整理できません。','商品説明のないお買い得商品です。']){
    const p={...product(),description:caption};
    const response=await post({...input(),sourceProof:apiCopyProof(p,env,owner)});
    const copy=await response.json();
    assert.ok(!copy.text);
  }
});
test('the browser auto-selects a signed proof but does not save the API proof as a daily draft',()=>{
  const s=readFileSync(new URL('../public/personal.js',import.meta.url),'utf8');
  assert.match(s,/selection\?\.api \? \{input:'A',sourceProof:selection\.proof/);
  assert.match(s,/\(selection\?\.api \|\| selection\?\.web\) \? false : dailyDraft\.save/);
});

test('reserved search supplies the proof and copy reuses it with exactly one simulated product call',async()=>{
  const now=Math.floor(Date.now()/1000);
  let calls=0,redis=0;
  const config={...env,URENAVI_FREE_YAHOO_APP_ID:'fixture',URENAVI_FREE_REDIS_URL:'https://fixture.upstash.io',
    URENAVI_FREE_REDIS_TOKEN:'fixture',PERSONAL_UPSTASH_EMAIL:'fixture@example.invalid',PERSONAL_UPSTASH_API_KEY:'fixture'};
  const p=product();
  const worker=personalWorker({auth:async()=>owner,
    catalogPolicy:{yahoo:{live:true,grant:{unit:'api-copy-test',start:now-1,end:now+60,remaining:1}}},
    usageFetch:async url=>Response.json(url.endsWith('/databases')?[{database_id:'96ad0856-03b1-4ee7-9666-e81abd0349e1',endpoint:'fixture',type:'free',state:'active',auto_upgrade:false,db_request_limit:500000}]:{total_monthly_requests:1}),
    redisFetch:async()=>Response.json({result:++redis===1?'send':1}),
    providerFetch:async()=>{calls++;return Response.json({hits:[{code:'test_item0',name:p.title,description:p.description,url:p.productUrl,price:2000,condition:'new'}]})}
  });
  const search=await worker.fetch(new Request(origin+'/api/yahoo?mode=search&keyword='+encodeURIComponent('電動お掃除ブラシ'),{headers:{'Sec-Fetch-Site':'same-origin'}}),config);
  assert.equal(search.status,200);
  const hit=(await search.json()).products[0];
  assert.equal(hit.selection.api,true);
  const body={input:'A',provider:'yahoo',target:hit.productUrl,sourceProof:hit.selection.proof,channel:'threads'};
  const copy=await (await worker.fetch(new Request(origin+'/api/personal-copy',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),config)).json();
  assert.ok(copy.text);assert.equal(copy.plan.posts.length,3);assert.equal(calls,1);
  assert.equal(copy.evidence,p.description);
});
