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
