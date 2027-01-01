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
