import {test} from 'node:test';
import assert from 'node:assert/strict';
import {energySelection,energyCopySource,energyStatus} from '../personal/energy-catalog.mjs';
import {personalWorker} from '../personal-worker.mjs';
import {threadsDraft} from '../public/personal-state.mjs';
const origin='https://urenavi-personal.test-team.workers.dev';
const env={PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',PERSONAL_ENERGY_CATALOG_ENABLED:'true',PERSONAL_GITHUB_CLIENT_SECRET:'test-only',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true'};
const owner='owner';
const target='https://store.shopping.yahoo.co.jp/example/product.html';
const items=[
 ['象印 炊飯器 NW-BC10-BA','4974305232281','rice-cooker','最大炊飯容量 1L'],
 ['SHARP 電子レンジ RE-TS177-B 17L','4550556209847','microwave','総庫内容量 17L'],
 ['東芝 冷蔵庫 GR-A36SV(ZH) 356L','4904530148354','refrigerator','定格内容積 356L'],
 ['MAXZEN LEDシーリングライト MCC-12HS01','4570216891540','light-output','全光束 5500lm'],
 ['パナソニック LED電球 LDT8D-G/S/T6 E26','4549980204276','bulb','口金 E26'],
 ['パナソニック テレビ TV-75W95B 75V型 4K','4549980896402','television','画面サイズ 75V型']
];
const product=(i=0,extra={})=>({title:items[i][0],source:'yahoo',lookupCondition:'new',lookupJAN:items[i][1],productUrl:target,...extra});
const request=(body)=>new Request(origin+'/api/personal-copy',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
test('official bulk catalog: independent reviewed copy and distinct three-slot plans across genres without provider calls',async()=>{
 const app=personalWorker({auth:async()=>owner,providerFetch:()=>{throw Error('unexpected upstream request')}});
 assert.equal(energyStatus(env).rows,24094);
 const mornings=new Set(),midday=new Set();
 for(let i=0;i<items.length;i++){
   const p=product(i), selection=energySelection(p,env,owner);
   assert.ok(selection?.proof);
   const body={input:'C',provider:'yahoo',channel:'threads',target,webProof:selection.proof};
   const resp=await app.fetch(request(body),env);
   assert.equal(resp.status,200);
   const data=await resp.json();
   assert.ok(data.reviewKey);assert.ok(data.original.includes(items[i][3]));
   assert.match(data.evidence,/省エネ型製品情報サイト/);
   assert.equal(data.plan.topic,items[i][2]);
   assert.deepEqual(data.plan.posts.map(p=>p.slot),['morning','midday','evening']);
   mornings.add(data.plan.posts[0].text);midday.add(data.plan.posts[1].text);
   const copy=await app.fetch(request({...body,edited:data.original,action:'copy',reviewKey:data.reviewKey}),env);
   assert.equal(copy.status,200);
   assert.deepEqual((await copy.json()).plan,data.plan);
   const storage=new Map();
   const saved=threadsDraft({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},owner,false);
   assert.equal(saved.save(body),true);assert.deepEqual(saved.load(),body);
 }
 assert.equal(mornings.size,items.length);assert.equal(midday.size,items.length);
});
test('catalog rejects wrong JAN, ambiguous or conflicting specs, used products and invalid signed access',()=>{
 for(const extra of [
   {lookupJAN:items[1][1]},
   {title:items[0][0]+' 交換用 内釜'},
   {title:items[0][0]+' 2L'},
   {title:items[0][0]+'X'},
   {title:items[0][0]+' NW-BC10-WA'},
   {lookupCondition:'used'},
   {lookupCondition:undefined},
   {title:'別メーカー 炊飯器 NW-BC10-BA'}
 ])assert.equal(energySelection(product(0,extra),env,owner),null,JSON.stringify(extra));
 const selected=energySelection(product(),env,owner,100);
 const body={input:'C',provider:'yahoo',channel:'threads',target,webProof:selected.proof};
 assert.ok(energyCopySource(body,env,owner,200));
 assert.equal(energyCopySource(body,env,'other',200),null);
 assert.equal(energyCopySource({...body,target:target.replace('product','other')},env,owner,200),null);
 assert.equal(energyCopySource({...body,webProof:selected.proof.slice(0,-1)+(selected.proof.endsWith('a')?'b':'a')},env,owner,200),null);
 assert.equal(energyCopySource(body,env,owner,86400200),null);
 assert.equal(energySelection(product(),{...env,PERSONAL_ENERGY_CATALOG_ENABLED:'false'},owner),null);
});

test('exact unique provider JAN identifies model-free titles without accepting incompatible models or multipacks',()=>{
 for(const [i,title] of [[0,'象印 炊飯器'],[1,'SHARP 電子レンジ 17L'],[2,'東芝 冷蔵庫 356L'],[4,'パナソニック LED電球 E26'],[5,'パナソニック テレビ 75V型 4K']]){
   assert.ok(energySelection(product(i,{title}),env,owner),title);
 }
 for(const title of ['象印 炊飯器 NW-BC10-BA-X','象印 炊飯器 2台セット','象印 炊飯器 交換用 内釜','象印 炊飯器 2L','象印 炊飯器 型番不明','別メーカー 炊飯器']){
   assert.equal(energySelection(product(0,{title}),env,owner),null,title);
 }
 assert.ok(energySelection(product(0,{title:items[0][0]+' 内釜付き'}),env,owner));
 assert.ok(energySelection(product(3,{title:items[3][0]+' リモコン付属'}),env,owner));
});
