import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personalWorker} from '../personal-worker.mjs';
import {threadsPlan} from '../personal/threads-plan.mjs';
import {threadsEditorialIntent, threadsHistory, threadsDraft, yahooOwnerLinkPost} from '../public/personal-state.mjs';

const origin='https://urenavi-personal.test-team.workers.dev';
const env={PERSONAL_ORIGIN:origin, PERSONAL_FIXTURES:'false'};
const app=personalWorker({auth:async()=> 'owner'});
const execute=body=>app.fetch(new Request(origin+'/api/personal-copy',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),env);

test('reviewed live listing produces three distinct posts and exact PR; copy revalidates whole set',async()=>{
  const body={input:'C',provider:'yahoo',channel:'threads',target:'https://store.shopping.yahoo.co.jp/irodorikukan/jnl504.html'};
  const preview=await (await execute(body)).json();
  assert.ok(preview.reviewKey);
  assert.equal(preview.plan.topic,'maintenance');
  assert.deepEqual(preview.plan.posts.map(p=>p.slot),['morning','midday','evening']);
  assert.equal(preview.plan.posts[2].text,preview.text);
  assert.equal(new Set(preview.plan.posts.map(p=>p.text)).size,3);
  for(const post of preview.plan.posts.slice(0,2)){
    assert.doesNotMatch(post.text,/PR|サーモス|JNL|Yahoo|https?:|愛用|使ってみた/);
    assert.ok(post.text.includes('洗'));
    assert.equal(new URL(threadsEditorialIntent(post.text,false)).searchParams.get('text'),post.text);
  }
  const replay=await execute({...body,edited:preview.original,action:'copy',reviewKey:preview.reviewKey});
  assert.equal(replay.status,200);
  assert.deepEqual((await replay.json()).plan,preview.plan);
  assert.equal((await execute({...body,action:'copy',reviewKey:'invalid'})).status,409);
  const instagram=await (await execute({...body,channel:'instagram'})).json();
  assert.equal(instagram.plan,null);
});

test('different verified topics use distinct independent messages; unsupported or unreviewed input cannot produce a plan',async()=>{
  for(const [target,topic] of [['otogizakka/nof627ed7539','handling'],['yamayuu/yj-3398','handling']]){
    const draft=await (await execute({input:'C',provider:'yahoo',channel:'threads',target:'https://store.shopping.yahoo.co.jp/'+target+'.html'})).json();
    assert.equal(draft.plan?.topic,topic);
  }
  const body={channel:'threads'};
  for(const draft of [null,{original:'食洗機',text:null},{original:'素材',text:'PR\n製品'}, {original:'食洗機',text:'PR\nhttps://example.com'}, {original:'食洗機',text:'PR\n'+'あ'.repeat(500)}]){
    assert.equal(threadsPlan(body,draft),null);
  }
  assert.equal(threadsEditorialIntent('通常投稿',true),null);
  assert.equal(threadsEditorialIntent('https://example.com',false),null);
  assert.equal(threadsEditorialIntent('PR\n商品',false),null);
});

test('day history records only explicit confirmations, separates owners and fixtures, and deduplicates slots',()=>{
  const memory=new Map();
  const storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
  const now=()=>Date.parse('2026-12-17T15:05:00Z');
  const one=threadsHistory(storage,'owner',false,now);
  assert.equal(one.date(),'2026-12-18');
  assert.deepEqual(one.list(),[]);
  assert.equal(one.confirm('x','morning','text'),false);
  assert.equal(one.confirm('a'.repeat(64),'morning','本文'),true);
  assert.equal(one.confirm('a'.repeat(64),'morning','本文'),true);
  assert.equal(one.list().length,1);
  assert.equal(one.list()[0].slot,'morning');
  assert.deepEqual(threadsHistory(storage,'another',false,now).list(),[]);
  const mock=threadsHistory(storage,'owner',true,now);
  assert.deepEqual(mock.list(),[]);
  assert.equal(mock.confirm('a'.repeat(64),'midday','本文'),false);
});

test('same feature is adapted to reviewed use context and new explicit actions are not mapped to a product category',async()=>{
  const get=async target=>(await (await execute({input:'C',provider:'yahoo',channel:'threads',target:'https://store.shopping.yahoo.co.jp/'+target+'.html'})).json()).plan;
  const [small,medium,large,binder,paper] = await Promise.all(['apworld/jnl-s350','irodorikukan/jnl504','livingut/481144','otogizakka/nof627ed7539','yamayuu/yj-3398'].map(get));
  assert.equal(new Set([small,medium,large].map(p=>p.posts[0].text)).size,3);
  assert.match(binder.posts[0].text,/会議|資料/);
  assert.match(binder.posts[1].text,/紙.*スキャン/u);
  assert.match(paper.posts[0].text,/片方の手/);
  const original='対象品名\n角度を変えることで、ライトの向きを調整できます。';
  const fallback=threadsPlan({channel:'threads'},{original,title:'対象品名',text:'PR\n'+original});
  assert.equal(fallback?.topic,'explicit-use');
  assert.match(fallback.posts[0].text,/ライトの向きを調整できるか/);
  assert.doesNotMatch(fallback.posts[1].text,/対象品名/);
  assert.equal(threadsPlan({channel:'threads'},{original:'この製品で治療できます。',text:'PR\nこの製品で治療できます。'}),null);
});

test('daily draft is owner scoped, expires at Japanese midnight and excludes provider-sourced selection',()=>{
  const memory=new Map();
  const storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
  let time=Date.parse('2026-12-18T14:59:00Z');
  const d=threadsDraft(storage,'owner',false,()=>time);
  const input={input:'C',provider:'yahoo',channel:'threads',target:'https://store.shopping.yahoo.co.jp/irodorikukan/jnl504.html',edited:'Do not persist cached publication',affiliate:'secret'};
  assert.equal(d.save(input),true);
  assert.deepEqual(d.load(),{input:'C',provider:'yahoo',channel:'threads',target:input.target});
  assert.equal(d.save({input:'B',provider:'yahoo',channel:'threads',confirmed:true,target:input.target,selection:{title:'API',signature:'external',spec:{kind:'bottle'}}}),false);
  assert.equal(threadsDraft(storage,'other',false,()=>time).load(),null);
  assert.equal(threadsDraft(storage,'owner',true,()=>time).load(),null);
  time+=120000;
  assert.equal(d.load(),null);
  assert.equal(d.save({input:'B',provider:'rakuten',channel:'threads',confirmed:true,title:'確認済み',fact:'本人確認事実',edited:'紹介文'}),true);
  assert.equal(d.load().title,'確認済み');
  d.clear();
  assert.equal(d.load(),null);
});

test('same-day independent web proof survives reload without storing publication or accepting arbitrary proof format',()=>{
  const memory=new Map();
  const storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
  let time=Date.parse('2026-12-20T08:00:00Z');
  const d=threadsDraft(storage,'owner',false,()=>time);
  const input={input:'C',provider:'yahoo',channel:'threads',target:'https://store.shopping.yahoo.co.jp/shop/item.html',webProof:'aBc-_.'.concat('a'.repeat(64)),edited:'not stored'};
  assert.ok(d.save(input));
  assert.deepEqual(d.load(),{input:'C',provider:'yahoo',channel:'threads',target:input.target,webProof:input.webProof});
  assert.equal(threadsDraft(storage,'other',false,()=>time).load(),null);
  assert.equal(d.save({...input,webProof:'not-a-proof'}),false);
  time+=86400000;assert.equal(d.load(),null);
});

test('web and API confirmations preserve only owner-local posting metadata and editorial digest',()=>{
  const memory=new Map();
  const storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
  const now=()=>Date.parse('2026-12-24T08:00:00+09:00');
  const history=threadsHistory(storage,'owner',false,now);
  const key='a'.repeat(64), editorialKey='b'.repeat(64);
  assert.equal(history.confirm(key,'morning','original must not be stored',{metadataOnly:true,editorialKey}),true);
  assert.equal(history.confirm(key,'morning','different',{metadataOnly:true,editorialKey}),true);
  assert.equal(history.confirm(key,'evening','private PR link https://example.test',{metadataOnly:true}),true);
  assert.equal(history.confirm(key,'evening',undefined,{metadataOnly:true,editorialKey}),false);
  assert.deepEqual(history.list().map(({slot,metadataOnly,text})=>({slot,metadataOnly,text})),[
    {slot:'evening',metadataOnly:true,text:undefined},{slot:'morning',metadataOnly:true,text:undefined}
  ]);
  assert.equal(history.list()[1].editorialKey,editorialKey);
  assert.doesNotMatch([...memory.values()].join(' '),/original|private PR|example\.test|different/);
  assert.deepEqual(threadsHistory(storage,'other',false,now).list(),[]);
  assert.equal(threadsHistory(storage,'owner',true,now).confirm(key,'evening',undefined,{metadataOnly:true}),false);
});
test('only neutral editorial slots receive an exact duplicate detection digest',()=>{
  const original='水筒。容量600mL。';
  const plan=threadsPlan({channel:'threads'},{original,title:'水筒',text:'PR\n'+original});
  assert.equal(plan?.posts.length,3);
  assert.match(plan.posts[0].editorialKey,/^[a-f0-9]{64}$/);
  assert.match(plan.posts[1].editorialKey,/^[a-f0-9]{64}$/);
  assert.notEqual(plan.posts[0].editorialKey,plan.posts[1].editorialKey);
  assert.equal(plan.posts[2].editorialKey,undefined);
});


test('owner-confirmed Yahoo short link only appends to a reviewed PR and never claims automatic verification',()=>{
  const text='PR\n\n収納用品の紹介\n\n▼Yahoo!ショッピングで見る';
  const url='https://yahoo.jp/Test123';
  assert.equal(yahooOwnerLinkPost(text,url,true,'threads',false),text+'\n'+url);
  assert.equal(yahooOwnerLinkPost(text,' '+url+' ',true,'threads',false),text+'\n'+url);
  for(const invalid of ['https://evil.example/test','https://yahoo.jp.evil.example/Test123','https://yahoo.jp@evil.example/Test123','http://yahoo.jp/Test123',url+'?x=1',url+'#a',url+'/x',url+'\nhttps://example.com','https://store.shopping.yahoo.co.jp/store/item.html'])
    assert.equal(yahooOwnerLinkPost(text,invalid,true,'threads',false),null);
  assert.equal(yahooOwnerLinkPost(text,url,false,'threads',false),null);
  assert.equal(yahooOwnerLinkPost(text,url,true,'room',false),null);
  assert.equal(yahooOwnerLinkPost(text,url,true,'threads',true),null);
  assert.equal(yahooOwnerLinkPost('通常の投稿',url,true,'threads',false),null);
  assert.equal(yahooOwnerLinkPost(text+'\n'+url,url,true,'threads',false),null);
  assert.equal(yahooOwnerLinkPost('PR\n'+'あ'.repeat(490),url,true,'threads',false),null);
});
