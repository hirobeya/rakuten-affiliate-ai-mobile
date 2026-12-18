import test from 'node:test';
import assert from 'node:assert/strict';
import { candidate, confirmedSource } from '../personal/selection.mjs';
import { copyResult } from '../personal/copy.mjs';
const env = {PERSONAL_YAHOO_VALUECOMMERCE_APPROVED:'true',PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL:'instagram',PERSONAL_YAHOO_VALUECOMMERCE_SID:'123',PERSONAL_YAHOO_VALUECOMMERCE_PID:'456',PERSONAL_FIXTURES:'false',PERSONAL_GITHUB_CLIENT_SECRET:'local-test'};
const p = {affiliateUrl:'https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=123&pid=456&vc_url=https%3A%2F%2Fstore.shopping.yahoo.co.jp%2Fexample%2Fa.html',source:'yahoo',productUrl:'https://store.shopping.yahoo.co.jp/example/a.html', title:'水筒 AB-A22 0.45L シームレスせん'};
const pick = product => candidate(product,env,'local');
test('selection is bound to title facts, owner and listing, requires confirmation and exact review',()=>{
  const selection = pick(p);
  assert.ok(selection);
  const body = {selection,confirmed:true,input:'B',channel:'instagram',provider:'yahoo',target:p.productUrl};
  const source = confirmedSource(body,env,'local');
  assert.ok(source);
  assert.equal(confirmedSource({...body,channel:'threads'},env,'local'),null);
  assert.equal(candidate(p,{...env,PERSONAL_YAHOO_VALUECOMMERCE_APPROVED:'false'},'local'),null);
  assert.match(copyResult(body,source).text,/450mL/);
  assert.equal(copyResult({...body,edited:'不一致'},source),null);
  for (const change of [{confirmed:false},{input:'A'},{channel:'room'},{target:p.productUrl+'2'},{selection:{...selection,fact:'別の仕様'}}])
    assert.equal(confirmedSource({...body,...change},env,'local'),null);
  assert.equal(confirmedSource(body,env,'other'),null);
});
test('ambiguous models, capacities, accessories and conflicting resolutions are suppressed',()=>{
  for (const description of ['別型番 AB-A23','容量 500ml']) assert.equal(pick({...p,description}),null);
  assert.equal(pick({...p,title:p.title+' 交換用'}),null);
  const screen = {...p,title:'モニター XY-554 27型 2560×1440'};
  assert.ok(pick(screen));
  assert.equal(pick({...screen,description:'解像度 1920×1080'}),null);
});
test('local selection uses structured fields only and rejects mismatched identities', ()=>{
  const body={input:'B',channel:'threads',confirmed:true,provider:'yahoo',target:p.productUrl,
    selection:{local:true,title:'ディスプレイ XY-123',spec:{kind:'display',inches:27,pixels:'2560×1440'}}};
  const source = confirmedSource(body,env,'local');
  assert.match(copyResult(body,source).text,/2560×1440/);
  body.selection.title='水筒 XY-123';
  assert.equal(confirmedSource(body,env,'local'),null);
});


import { extractOwnerSpec, threadsDraft } from '../public/personal-state.mjs';
import { threadsPlan } from '../personal/threads-plan.mjs';
test('independent owner facts for previously unregistered categories flow through approved three posts',()=>{
  for (const [name,model,field] of [
    ['ワイヤレスマウス M650','M650','重量: 101g'],
    ['デスクライト DL123','DL123','外寸: 幅20×奥行15×高さ35cm'],
    ['保存容器 BOX23','BOX23','容量: 2L']
  ]) {
    const selection=extractOwnerSpec('商品名: '+name+'\n型番: '+model+'\n'+field,name);
    assert.ok(selection);
    const body={input:'B',channel:'threads',confirmed:true,provider:'yahoo',target:p.productUrl,selection:{...selection,local:true}};
    const source=confirmedSource(body,env,'local');
    assert.ok(source);
    const copy=copyResult(body,source);
    assert.ok(copy?.text,JSON.stringify(source));
    const plan=threadsPlan(body,copy);
    assert.equal(plan?.posts.length,3,JSON.stringify(copy));
    assert.ok(plan.posts.slice(0,2).every(post=>!post.text.includes(model)));
    assert.equal(confirmedSource({...body,confirmed:false},env,'local'),null);
    const map=new Map();
    const draft=threadsDraft({getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},'local',false);
    assert.ok(draft.save(body));
    assert.ok(confirmedSource(draft.load(),env,'local'));
  }
});
test('independent generic facts reject contradictory and unlabelled records',()=>{
  const base='商品名: マウス M650\n型番: M650\n重量: 101g';
  for (const note of [base+'\n重量: 200g',base+'\n説明: 軽くて快適',base.replace('101g','101g または200g'),base.replace('M650','M651')])
    assert.equal(extractOwnerSpec(note,'マウス M650'),null);
  assert.equal(extractOwnerSpec(base,'マウス M651'),null);
  assert.equal(extractOwnerSpec(base,'マウス M650 交換用'),null);
});

test('unregistered real model retains independently verified fractional and multiple measurements',()=>{
  // Tiger official specifications (PCL-N100, including base): https://www.tiger-corporation.com/ja/jpn/product/kettle-pot/pcl-n/
  const title='タイガー 電気ケトル PCL-N100';
  const note='商品名: '+title+'\n型番: PCL-N100\n容量: 1L\n重量: 約0.99kg\n外寸: 約幅16.5×奥行22.3×高さ21.6cm';
  const selection=extractOwnerSpec(note,title);
  assert.ok(selection);
  const body={input:'B',channel:'threads',confirmed:true,provider:'yahoo',target:'https://store.shopping.yahoo.co.jp/tiger-online/pcl-n100.html',selection:{...selection,local:true}};
  const source=confirmedSource(body,env,'local');
  const result=copyResult(body,source);
  assert.ok(result?.text);
  for (const value of ['1L','0.99kg','16.5×奥行22.3×高さ21.6cm']) {
    assert.ok(result.evidence.includes(value),value);
    assert.ok(result.text.includes(value),value);
  }
  assert.equal(threadsPlan(body,result)?.posts.length,3);
  const map=new Map();
  const draft=threadsDraft({getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},'local',false);
  assert.ok(draft.save(body));
  assert.ok(confirmedSource(draft.load(),env,'local'));
  assert.equal(copyResult({...body,edited:result.original.replace('0.99kg','0.5kg')},source),null);
  assert.equal(extractOwnerSpec(note.replace('0.99kg','0kg'),title),null);
  assert.equal(extractOwnerSpec(note.replace('1L','0.8L'),title)?.spec.additional[0].value,'0.8L');
  const bad={...body,selection:{...body.selection,spec:{...selection.spec,additional:[{label:'外寸',value:'幅1×奥行2×高さ3cm'}]}}};
  assert.equal(confirmedSource(bad,env,'local'),null);
});
test('independent verified functions lead the copy and the Threads topic across new real categories',()=>{
  // Manufacturer specifications: https://www.tiger-corporation.com/ja/jpn/product/kettle-pot/pcl-n/
  // https://www.elecom.co.jp/products/HA-STFD01IV.html
  for (const [title,model,functionText,topic,needle] of [
    ['タイガー 電気ケトル PCL-N100','PCL-N100','左右どちら側からでも水量を確認できる','visibility','水量'],
    ['エレコム スマホスタンド HA-STFD01IV','HA-STFD01IV','高さと角度を調整できる','adjustment','姿勢']
  ]) {
    const note='商品名: '+title+'\n型番: '+model+'\n機能: '+functionText;
    const selection=extractOwnerSpec(note,title);
    assert.ok(selection);
    const body={input:'B',channel:'threads',confirmed:true,provider:'yahoo',target:p.productUrl,selection:{...selection,local:true}};
    const source=confirmedSource(body,env,'local');
    const copy=copyResult(body,source);
    assert.ok(copy?.text,JSON.stringify(source));
    assert.ok(copy.text.includes(functionText));
    assert.ok(copy.text.includes(needle));
    assert.ok(copy.evidence.includes(functionText));
    assert.equal(threadsPlan(body,copy)?.topic,topic);
    assert.equal(confirmedSource({...body,confirmed:false},env,'local'),null);
    assert.equal(copyResult({...body,edited:copy.original+'絶対安心'},source),null);
    for (const bad of ['高さを調整できない','水量を確認できるので必ず安全','最安','高さを調整できるが別売']) {
      assert.equal(extractOwnerSpec(note.replace(functionText,bad),title),null);
    }
    const map=new Map(),draft=threadsDraft({getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},'local',false);
    assert.ok(draft.save(body));
    assert.ok(confirmedSource(draft.load(),env,'local'));
  }
});
