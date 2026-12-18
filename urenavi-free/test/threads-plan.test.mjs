import {test} from 'node:test';
import assert from 'node:assert/strict';
import {personalWorker} from '../personal-worker.mjs';
import {threadsPlan} from '../personal/threads-plan.mjs';
import {threadsEditorialIntent, threadsHistory} from '../public/personal-state.mjs';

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
  for(const [target,topic] of [['otogizakka/nof627ed7539','handling'],['yamayuu/yj-3398','space']]){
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
