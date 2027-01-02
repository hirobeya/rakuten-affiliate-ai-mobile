import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogueFacts,catalogDraftProof,catalogDraftSource} from '../personal/catalog-draft.mjs';
import quality from '../../public/purchase-copy-quality.js';
import safety from '../../public/fact-safety.js';
import {threadsPlan} from '../personal/threads-plan.mjs';
const env={PERSONAL_FIXTURES:'false',PERSONAL_GITHUB_CLIENT_SECRET:'test-key'},owner='test-owner',now=Date.now();
const product=(source,title)=>({source,title,productUrl:source==='rakuten'?'https://item.rakuten.co.jp/shop/x/':'https://store.shopping.yahoo.co.jp/shop/x.html'});
test('both providers produce original three-post drafts from explicit structured facts without merchant sentences',()=>{
 for(const [source,title,description] of [
  ['rakuten','収納ボックス ABC-123','今だけお買得！\n外寸: 幅30×奥行20×高さ15cm\n重量: 約500g'],
  ['yahoo','水筒','【容量】500mL'],
  ['yahoo','収納ラック DA-123','機能: 仕切りの位置を変更できる'],
  ['rakuten','折りたたみ傘 ABC-123','機能: 折りたたんで収納できる']
 ]){
  const p=product(source,title), selection=catalogDraftProof(p,description,env,owner,now);
  assert.ok(selection,title);assert.equal(selection.catalog,true);
  const body={input:'C',channel:'threads',provider:source,target:p.productUrl,catalogProof:selection.proof};
  const result=catalogDraftSource(body,env,owner,now);
  assert.ok(result);assert.equal(quality.catalogueOnly(result.text),false);
  assert.equal(safety.guardUnsupportedBenefitCopy({itemName:result.title,itemCaption:result.fact},result.text),result.text);
  assert.equal(threadsPlan(body,{text:'PR\n\n'+result.text,original:result.text,title:result.title,evidence:result.fact})?.posts.length,3);
  assert.doesNotMatch(JSON.stringify(selection),/今だけお買得/);
  assert.equal(catalogDraftSource(body,env,'another',now),null);
  assert.equal(catalogDraftSource({...body,target:product(source,title).productUrl.replace('/x','/y')},env,owner,now),null);
  assert.equal(catalogDraftSource({...body,channel:'room'},env,owner,now),null);
  assert.equal(catalogDraftSource({...body,catalogProof:selection.proof.slice(0,-1)+(selection.proof.endsWith('0')?'1':'0')},env,owner,now),null);
  assert.equal(catalogDraftSource(body,env,owner,now+15*60000),null);
 }
});
test('conflicting values, variants, ambiguous models, guesses, ranges and zero cannot create facts',()=>{
 const p=product('rakuten','収納ボックス ABC-123');
 for(const desc of ['重量: 500g\n重量: 700g','重量: 500g〜700g','重量: 0.00g','500g','互換品。重量: 500g','重量: 500g。別商品: XYZ-125','梱包重量: 500g']) assert.equal(catalogueFacts(p,desc),null,desc);
 assert.equal(catalogueFacts({...p,title:'収納ボックス ABC-123 DEF-456'},'重量: 500g'),null);
 assert.equal(catalogueFacts({...p,title:'収納ボックス 2個セット'},'重量: 500g'),null);
 assert.equal(catalogDraftProof(p,'重量: 500g',{...env,PERSONAL_FIXTURES:'true'},owner,now),null);
 assert.equal(catalogueFacts(p,'重量: 約500g').measures[0].value,'約500g');
});
test('a multi-capacity listing is described as a listing, never a single SKU',()=>{
 for(const source of ['rakuten','yahoo']){
  const p=product(source,'水筒 350ml 500ml 600ml AB-350 AB-500 AB-600 食洗機対応');
  const desc='AB-350 重量: 170g。AB-500 重量: 230g。AB-600 重量: 270g。';
  const selection=catalogDraftProof(p,desc,env,owner,now);
  assert.equal(selection?.family,true);
  const body={input:'C',provider:source,channel:'threads',target:p.productUrl,catalogProof:selection.proof};
  const result=catalogDraftSource(body,env,owner,now);
  assert.match(result.text,/商品名には350mL・500mL・600mL/);
  assert.doesNotMatch(result.text,/食洗機|重量|170g|230g|270g|AB-/);
  assert.equal(threadsPlan(body,{text:'PR\n\n'+result.text,original:result.text,title:result.title,evidence:result.fact})?.posts.length,3);
 }
 for(const title of ['水筒 350ml 500ml 交換用','水筒 350ml 500ml 対応機種','中古 水筒 350ml 500ml','水筒 350ml 500ml セット','水筒 350ml 500ml用','水筒 350ml ABC-350 500ml ABC-500','水筒 350ml 0.35L','水筒 350ml 500ml 600ml 1L 700ml用']){
  assert.equal(catalogueFacts(product('rakuten',title),'重量: 200g'),null,title);
 }
});
test('sets and explicitly advertised materials can be described at listing level without guessing component specifications',()=>{
 for(const source of ['rakuten','yahoo']){
  for(const [title,pattern] of [
   ['保存容器 耐熱ガラス 7点セット 食洗器対応 AB-123 CD-456',/7点セット、耐熱ガラス、食洗器対応/],
   ['保存容器 耐熱ガラス システムセット AB-123',/耐熱ガラス/],
   ['保存容器 角型300ml 6個セット',/6個セット、300mL/],
   ['収納ボックス 2個セット',/2個セット/],
   ['掃除ブラシ 3本セット',/3本セット/],
   ['保存容器 容量480ml 4コ入',/4コ入、480mL/]
  ]){
   const p=product(source,title),selection=catalogDraftProof(p,undefined,env,owner,now);
   assert.equal(selection?.listing,true,title);
   const body={input:'C',provider:source,channel:'threads',target:p.productUrl,catalogProof:selection.proof};
   const result=catalogDraftSource(body,env,owner,now);assert.match(result.text,pattern);
   assert.match(result.text,/商品名には/);assert.doesNotMatch(result.text,/7個の容器|全て食洗|AB-123|CD-456/);
   assert.equal(threadsPlan(body,{text:'PR\n\n'+result.text,original:result.text,title:result.title,evidence:result.fact})?.posts.length,3);
  }
 }
 for(const title of ['中古 保存容器 耐熱ガラス 7点セット','保存容器 交換用 耐熱ガラス','保存容器 耐熱ガラス風','保存容器 7点セットではない','保存容器 7点セット 4点セット','保存容器 7点セット用'])assert.equal(catalogDraftProof(product('yahoo',title),undefined,env,owner,now),null,title);
 const p=product('yahoo','保存容器 耐熱ガラス 食洗機対応 7点セット');
 const selection=catalogDraftProof(p,'食洗機は使用不可',env,owner,now);
 const result=catalogDraftSource({input:'C',provider:'yahoo',channel:'threads',target:p.productUrl,catalogProof:selection.proof},env,owner,now);
 assert.doesNotMatch(result.text,/食洗機/);
});
