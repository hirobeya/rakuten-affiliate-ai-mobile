import test from 'node:test';
import assert from 'node:assert/strict';
import {withReservation,reservationStatus,reservationDetails} from '../personal/reservation.mjs';
import {webUsage} from '../personal/communication.mjs';
import {reservedCatalog} from '../personal/providers.mjs';
import {webLookup,searchWeb} from '../personal/web-facts.mjs';

const env={PERSONAL_FIXTURES:'false',URENAVI_FREE_YAHOO_TERMS_CONFIRMED:'true',URENAVI_FREE_YAHOO_APP_ID:'fixture',PERSONAL_TAVILY_FREE_CONFIRMED:'true',PERSONAL_TAVILY_KEY:'fixture',PERSONAL_GITHUB_CLIENT_SECRET:'fixture'};
const grant={unit:'catalog-fixture',start:Math.floor(Date.now()/1000)-1,end:Math.floor(Date.now()/1000)+120,remaining:5};
function redis(){
  const map=new Map();
  let clock=0;
  const command=async(script,keys,args)=>{
    if(script.includes("redis.call('INCR'")){
      const [pending,intent,count,pace]=keys;
      const prior=map.get(intent);
      if(args[5]==='1'&&prior?.startsWith('result:'))return prior;
      if(args[6]==='1')return 'stopped';
      if(map.has(pending))return 'pending';
      if(map.has(intent))return 'duplicate';
      if((map.get(pace)??0)>clock)return 'paced';
      if(Number(map.get(count)??0)>=args[2])return 'limit';
      map.set(count,Number(map.get(count)??0)+1);map.set(pending,args[3]);map.set(intent,args[3]);return 'send';
    }
    if(script.includes("redis.call('DEL'")){
      if(map.get(keys[0])!==args[0]||map.get(keys[1])!==args[0])return 0;
      map.set(keys[1],args[3]??'settled');if(args[2])map.set(keys[2],clock+args[2]);map.delete(keys[0]);return 1;
    }
    return map.has(keys[0])?'pending':'idle';
  };
  return {command,advance:n=>{clock+=n;}};
}
test('new intentional search with same conditions succeeds after pacing, same operation is never resent',async()=>{
  const {command,advance}=redis();let calls=0;
  const policy={yahoo:{live:true}};
  const run=operationId=>reservedCatalog('yahoo',{keyword:'傘'},env,grant,command,async()=>{calls++;return Response.json({hits:[]});},policy,operationId);
  assert.equal((await run('first')).state,'completed');
  assert.equal((await run('first')).reason,'duplicate_operation');
  assert.equal((await run('second')).reason,'interval');
  advance(2);
  assert.equal((await run('second')).state,'completed');
  assert.equal(calls,2);
});
test('unknown communication and failed settlement preserve provider lock; other quota units remain independent',async()=>{
  for(const mode of ['429','transport','save']){
    const {command}=redis();let sends=0;
    const first=await withReservation({...grant,operation:'a',command:mode==='save'?(s,k,a)=>s.includes("redis.call('DEL'")?0:command(s,k,a):command,send:async()=>{sends++;if(mode==='429')throw Error('TAVILY_HTTP_429');if(mode==='transport')throw Error('timeout');return true;}});
    assert.equal(first.reason,({429:'rate_limit',transport:'provider_result_unknown',save:'save_unconfirmed'})[mode]);
    assert.equal(await reservationStatus(grant.unit,command),'unresolved');
    assert.equal((await withReservation({...grant,operation:'b',command,send:async()=>{sends++;}})).reason,'pending_unresolved');
    assert.equal((await withReservation({...grant,unit:'different-api',operation:'c',command,send:async()=>{sends++;return true;}})).state,'completed');
    assert.equal(sends,2);
  }
});
test('provider account usage requires confirmed free plan and zero PAYGO; usage failure never authorizes work',async()=>{
  const data={key:{usage:30,limit:100},account:{current_plan:'Researcher',plan_usage:50,plan_limit:1000,paygo_limit:0,paygo_usage:0}};
  const run=v=>webUsage(env,async(url,opts)=>{assert.equal(url,'https://api.tavily.com/usage');assert.equal(opts.method,'GET');return Response.json(v);});
  assert.deepEqual(await run(data),{state:'observed',used:50,limit:1000,remaining:70});
  assert.equal((await run({...data,account:{...data.account,paygo_limit:10}})).state,'plan_unconfirmed');
  assert.equal((await run({...data,account:{...data.account,current_plan:'Paid'}})).state,'plan_unconfirmed');
  assert.equal((await webUsage(env,async()=>new Response('',{status:429}))).state,'rate_limit');
  assert.equal((await run({...data,key:{usage:100,limit:100}})).remaining,0);
});
test('settled partial detail result with exact credit receipt does not lock another product, unknown credit does',async()=>{
  for(const known of [true,false]){
    const {command}=redis();let sends=0,observations=0;
    const target='https://store.shopping.yahoo.co.jp/fixture/ab.html';
    const lookup=webLookup({title:'未登録メーカー 収納ラック AB-123',source:'yahoo',productUrl:target},env,'owner');
    const rows=[{title:'収納ラック AB-123',url:'https://maker.example.com/product/AB-123',content:'仕様'},{title:'収納ラック AB-123',url:'https://supplier.example.jp/product/AB-123',content:'仕様'}];
    const args={body:{target,lookup:lookup.lookup},env,owner:'owner',command,usageCheck:async()=>{observations++;return {state:'observed',remaining:50}},send:async(url)=>{sends++;if(url.endsWith('/search'))return Response.json({results:rows,usage:{credits:1}});
      return Response.json({results:[{url:rows[0].url,raw_content:'| 型番 | AB-123 |\n| 本体寸法 | 10×20×30cm |'}],failed_results:[{url:rows[1].url}],...(known?{usage:{credits:0}}:{})});}};
    const result=await searchWeb(args);
    assert.equal(result.state,known?'insufficient':'unconfirmed');
    if(!known)assert.equal(result.reason,'provider_usage_unknown');
    assert.equal(sends,2);assert.equal(observations,1);
    await searchWeb({...args,body:{...args.body,recoverOnly:true}});assert.equal(sends,2);
    const nextTarget='https://store.shopping.yahoo.co.jp/fixture/cd.html';
    const nextLookup=webLookup({title:'別メーカー 文具 CD-456',source:'yahoo',productUrl:nextTarget},env,'owner');
    const next=await searchWeb({...args,body:{target:nextTarget,lookup:nextLookup.lookup},send:async()=>{sends++;return Response.json({results:[],usage:{credits:1}});}});
    assert.equal(next.state,known?'insufficient':'closed');
    assert.equal(sends,known?3:2);
  }
});

test('read-only diagnostics preserve old locks and identify new reservations without a secret nonce',async()=>{
  const {command}=redis();
  const now=Date.now();
  let key,stored;
  const wrapped=async(s,k,a)=>{
    if(s.includes("redis.call('INCR'")){key=k[0];stored=a[3];}
    if(s.includes("string.match(pending")){
      const match=stored?.match(/^v2:(\d+):([a-f0-9]+):/);
      return match?['pending',match[1],match[2]]:['legacy_pending'];
    }
    return command(s,k,a);
  };
  await withReservation({...grant,operation:'example',now,command:wrapped,send:async()=>{throw Error('unknown');}});
  const details=await reservationDetails(grant.unit,wrapped);
  assert.equal(details.state,'unresolved');
  assert.equal(details.record,'v2');
  assert.equal(details.reservedAt,new Date(Math.floor(now/1000)*1000).toISOString());
  assert.equal(details.operationRef.length,64);
  assert.ok(!JSON.stringify(details).includes(stored));
  assert.ok(key.endsWith(':pending'));
  stored='legacy-opaque-value';
  assert.deepEqual(await reservationDetails(grant.unit,wrapped),{state:'unresolved',record:'legacy',reservedAt:null,operationRef:null});
  assert.equal(await reservationStatus(grant.unit,command),'unresolved');
});
test('unconfirmed PAYGO still reports observed aggregate usage without allowing a request',async()=>{
  const usage=await webUsage(env,async()=>Response.json({account:{current_plan:'Researcher',plan_limit:1000,paygo_limit:null,paygo_usage:0,plan_usage:12},key:{usage:12,limit:1000,search_usage:8,extract_usage:4}}));
  assert.equal(usage.state,'plan_unconfirmed');
  assert.deepEqual([usage.planUsage,usage.keyUsage,usage.keyLimit,usage.keySearchUsage,usage.keyExtractUsage],[12,12,1000,8,4]);
});
