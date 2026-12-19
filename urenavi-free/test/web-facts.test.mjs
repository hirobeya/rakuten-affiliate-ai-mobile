import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webLookup,webAvailable,searchWeb,webCopySource,corroborate} from '../personal/web-facts.mjs';
import {copyResult} from '../personal/copy.mjs';
import {threadsPlan} from '../personal/threads-plan.mjs';
const env={PERSONAL_FIXTURES:'false',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true',PERSONAL_TAVILY_FREE_CONFIRMED:'true',PERSONAL_TAVILY_KEY:'test-key',PERSONAL_GITHUB_CLIENT_SECRET:'test-secret'};
const target='https://store.shopping.yahoo.co.jp/test/item.html';
const item={source:'yahoo',productUrl:target,title:'JIC スーパーソニックスクラバー NXHT-JP 電動',lookupCondition:'new',description:'NEVER SEND THIS'};
const result=(url,content,title='スーパーソニックスクラバー NXHT-JP')=>({url,title,content});
const facts=[result('https://maker.example.com/a','毎分8000回反復回転。2種類のブラシ。4種類のパッド。'),
  result('https://supplier.example.jp/b','1分間に8,000回の反復回転。ブラシは2種のブラシ。4種のパッド。')];
test('gates, identifiers and independent source corroboration',()=>{
  assert.equal(webAvailable({...env,PERSONAL_TAVILY_FREE_CONFIRMED:'false'}),false);
  assert.equal(webLookup({...item,title:'型番なし'},env,'owner'),null);
  assert.equal(webLookup({...item,title:'NXHT-JP 交換用'},env,'owner'),null);
  assert.equal(webLookup({...item,lookupCondition:'used'},env,'owner'),null);
  const identity={model:'NXHT-JP'};
  const r=corroborate(facts,identity); assert.ok(r); assert.match(r.fact,/毎分8000回/);
  assert.equal(corroborate([facts[0]],identity),null);
  assert.equal(corroborate([facts[0],{...facts[1],url:'https://shop.maker.example.com/b'}],identity),null);
  assert.equal(corroborate([facts[0],{...facts[1],title:'別モデル NXHT-JP2'}],identity),null);
  assert.equal(corroborate([facts[0],result('https://supplier.example.jp/b','毎分9000回反復回転。')],identity),null);
  assert.equal(corroborate([facts[0],{...facts[1],url:'https://store.shopping.yahoo.co.jp/shop/a'}],identity),null);
});
test('one reserved basic search; no raw listing text; signed proof bound to owner and target',async()=>{
  const selection=webLookup(item,env,'owner'); assert.ok(selection);
  let calls=0;let reserved=false;
  const body={lookup:selection.lookup,target};
  const command=async(script)=>script.includes("redis.call('INCR'")?(reserved?'stopped':(reserved=true,'send')):1;
  const send=async(url,init)=>{
    calls++; assert.equal(url,'https://api.tavily.com/search'); const req=JSON.parse(init.body);
    assert.equal(req.query,'"NXHT-JP" 商品 仕様 メーカー'); assert.equal(req.search_depth,'basic');
    assert.equal(req.include_answer,false); assert.equal(req.auto_parameters,false);
    assert.ok(!init.body.includes(item.description)); return Response.json({results:facts});
  };
  const r=await searchWeb({body,env,owner:'owner',command,send});
  assert.equal(r.state,'completed'); assert.equal(calls,1);
  const input={input:'C',provider:'yahoo',channel:'threads',target,webProof:r.proof};
  const s=webCopySource(input,env,'owner'); assert.ok(s);
  const copy=copyResult(input,s); assert.ok(copy?.text); assert.equal(copy.sources.length,2); assert.equal(threadsPlan(input,copy)?.posts.length,3);
  assert.equal(webCopySource(input,env,'other'),null);
  assert.equal(webCopySource({...input,target:target+'x'},env,'owner'),null);
  assert.equal(webCopySource({...input,webProof:r.proof+'0'},env,'owner'),null);
  assert.equal(webCopySource(input,env,'owner',Date.now()+61*60000),null);
  assert.equal((await searchWeb({body,env,owner:'owner',command,send})).state,'closed'); assert.equal(calls,1);
});
test('other categories, capacity and weight preserve factual units',()=>{
  const a='https://maker.example.com/a',b='https://supplier.example.jp/b';
  for(const [id,name,content,expected] of [['BT-123','携帯ボトル','容量500mL。','容量500mL'],['MR-123','携帯工具','本体重量250g。','本体重量250g']]){
    const rs=[result(a,content,name+' '+id),result(b,content,name+' '+id)];
    const r=corroborate(rs,{model:id});assert.ok(r);assert.match(r.fact,new RegExp(expected));
  }
});
