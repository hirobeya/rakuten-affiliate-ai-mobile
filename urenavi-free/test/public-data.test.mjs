import test from 'node:test';
import assert from 'node:assert/strict';
import {publicDataLookup,publicDataMatch,searchPublicData,publicDataCopySource} from '../personal/public-data.mjs';
import {copyResult} from '../personal/copy.mjs';
import {threadsDraft} from '../public/personal-state.mjs';
import {threadsPlan} from '../personal/threads-plan.mjs';
const env={PERSONAL_FIXTURES:'false',PERSONAL_WIKIDATA_ENABLED:'true',PERSONAL_GITHUB_CLIENT_SECRET:'test',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true'};
const product={title:'架空ブランド ABC-123 ディスプレイ',source:'yahoo',productUrl:'https://store.shopping.yahoo.co.jp/test/abc.html',lookupCondition:'new'};
const owner='github:test';
const field=(value)=>({type:'literal',value});
function row(name,amount,unit,extra={}){
 return Object.fromEntries(Object.entries({item:'http://www.wikidata.org/entity/Q12345',label:'架空ブランド ABC-123',brand:'架空ブランド',website:'https://example.com/',model:'ABC-123',field:name,amount,unit:'http://www.wikidata.org/entity/'+unit,ref:'https://example.com/products/abc',...extra}).map(([k,v])=>[k,field(v)]));
}
const rows=[row('P2049','40','Q174728'),row('P2048','300.5','Q174789'),row('P2067','2','Q11570')];
const identity={title:product.title,model:'ABC-123',gtin:null};
function redis(saveFails=false){const m=new Map();return async(s,k,a)=>{
 if(s.includes("redis.call('INCR'")){
   const prev=m.get(k[1]);if(prev?.startsWith('result:'))return prev;
   if(a[6]==='1')return 'stopped';if(m.has(k[0]))return 'pending';if(prev)return 'duplicate';
   m.set(k[0],a[3]);m.set(k[1],a[3]);return 'send';
 }
 if(saveFails)return 0;
 m.set(k[1],a[3]);m.delete(k[0]);return 1;
};}
test('unregistered exact manufacturer model, no Tavily, review and three posts, signed restored proof',async()=>{
 const selection=publicDataLookup(product,env,owner);assert.ok(selection?.web);
 const body={lookup:selection.lookup,target:product.productUrl};
 const command=redis();let sent=0;
 const run=(b=body)=>searchPublicData({body:b,env,owner,command,send:async(url,opts)=>{
  sent++;assert.equal(url,'https://query-next.wikidata.org/sparql');
  assert.match(opts.body.get('query'),/ABC-123/);assert.doesNotMatch(opts.body.get('query'),/架空ブランド|store.shopping/);
  return Response.json({results:{bindings:rows}});
 }});
 const r=await run();assert.equal(r.state,'completed');
 const input={input:'C',provider:'yahoo',target:product.productUrl,channel:'threads',webProof:r.proof};
 const memory=new Map();const draft=threadsDraft({getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},owner,false);
 assert.ok(draft.save(input));assert.deepEqual(draft.load(),input);
 const source=publicDataCopySource(input,env,owner);assert.ok(source);
 const copy=copyResult(input,source);assert.ok(copy?.text);assert.equal(threadsPlan(input,copy)?.posts.length,3);
 assert.equal(publicDataCopySource(input,env,'other'),null);
 assert.equal(publicDataCopySource({...input,target:'https://store.shopping.yahoo.co.jp/test/other.html'},env,owner),null);
 assert.equal((await run()).state,'completed');assert.equal(sent,1);
});
test('reject ambiguity, wrong brand, variant, qualified, unsupported, conflicting or unreferenced data',()=>{
 assert.ok(publicDataMatch(rows,identity));
 for(const bad of [
  [rows[0]], [...rows,row('P2049','41','Q174728')],
  [...rows,row('P2049','40','Q174728',{item:'http://www.wikidata.org/entity/Q999'})],
  rows.map(r=>({...r,brand:field('別ブランド')})),
  rows.map(r=>({...r,model:field('ABC-124')})),
  rows.map(r=>({...r,qualifier:field('test')})),
  rows.map(r=>({...r,ref:field('https://unrelated.example/products/a')})),
 ])assert.equal(publicDataMatch(bad,identity),null);
 assert.equal(publicDataLookup({...product,title:product.title+' 互換'},env,owner),null);
 assert.equal(publicDataLookup(product,{...env,PERSONAL_WIKIDATA_ENABLED:'false'},owner),null);
});
test('public data empty result is settled; 429, invalid receipt and failed save lock later sends',async()=>{
 for(const mode of ['empty','429','invalid','save']){
  const command=redis(mode==='save');let sends=0;
  const run=p=>searchPublicData({body:{target:p.productUrl,lookup:publicDataLookup(p,env,owner).lookup},env,owner,command,send:async()=>{
   sends++;return mode==='429'?new Response('',{status:429}):Response.json(mode==='invalid'?{}:{results:{bindings:mode==='empty'?[]:rows}});
  }});
  const one=await run(product);
  assert.equal(one.state,mode==='empty'?'insufficient':'unconfirmed');
  assert.equal(one.reason,({empty:undefined,'429':'rate_limit',invalid:'provider_result_unknown',save:'save_unconfirmed'})[mode]);
  await run(product);assert.equal(sends,1);
  const other=await run({...product,title:'架空ブランド ABC-456',productUrl:'https://store.shopping.yahoo.co.jp/test/other.html'});
  assert.equal(other.state,mode==='empty'?'insufficient':'closed');assert.equal(sends,mode==='empty'?2:1);
 }
});
