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
