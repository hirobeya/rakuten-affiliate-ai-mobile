'use strict';
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const test=require('node:test');
const html=readFileSync(resolve(__dirname,'../public/app.html'),'utf8');
const guard=html.match(/<script>\n\/\/ Mark the personal search entry[\s\S]*?<\/script>/)[0].slice(8,-9);
const showApp=html.slice(html.indexOf('async function showApp(session)'),html.indexOf('function sessionTooOld'));
test('personal entry hides the old ROOM main before body paint and after auth returns',()=>{
  for(const [hostname,hash,expected] of [
    ['rakuten-affiliate-ai-mobile-git-experiment-aef504-hirobeya-6572.vercel.app','',true],
    ['preview.example','#urenavi-search=%7B%7D',true],
    ['other.example','',false]
  ]){
    const dataset={};
    vm.runInNewContext(guard,{location:{hostname,hash},document:{documentElement:{dataset}}});
    assert.equal(dataset.personalSearchEntry==='true',expected);
    assert.equal(dataset.personalSearchPhase==='loading',expected);
  }
  assert.match(html,/data-personal-search-entry="true"\] #appRoot > main\.w \{ display: none !important; \}/);
  assert.ok(html.includes('html[data-personal-search-entry="true"]:not([data-personal-search-phase="login"]) #authGate { display: none !important; }'));
});
async function simulate(enabled,owner,entry){
  const calls=[],style={},unavailable={};
  Object.defineProperty(style,'display',{set:v=>calls.push('display:'+v),get:()=>''});
  const ctx={accessGeneration:0,appRoot:{style},authGate:{style:{}},userMail:{},
    document:{documentElement:{dataset:entry?{personalSearchEntry:'true'}:{}},getElementById:()=>unavailable},
    fetch:async()=>({ok:true,status:200,json:async()=>({plan:owner?'owner':'base'})}),
    AbortController,setTimeout,clearTimeout, updateDebugExportAccess:async()=>{},personalSearchEnabled:enabled,
    restoreSearchState:()=>calls.push('restore'),mountPersonalSearchUI:()=>calls.push('mount'),
    updateUpgradeUi:()=>calls.push('legacy'),configureIntegratedPro:async()=>{},showLogin:()=>calls.push('login')};
  vm.createContext(ctx);
  await vm.runInContext(showApp+';showApp({access_token:"fixture",user:{email:"owner@example.test"}})',ctx);
  return {calls,unavailable,phase:ctx.document.documentElement.dataset.personalSearchPhase};
}
test('personal search mounts before reveal; missing runtime or owner never reveals legacy',async()=>{
  const ready=await simulate(true,true,true);assert.deepEqual(ready.calls,['restore','mount','display:block']);assert.equal(ready.phase,'ready');
  for(const [enabled,owner] of [[false,true],[true,false]]){
    const result=await simulate(enabled,owner,true);
    assert.deepEqual(result.calls,['display:none']);
    assert.equal(result.unavailable.hidden,false);assert.equal(result.phase,'unavailable');
  }
  assert.deepEqual((await simulate(false,true,false)).calls,['display:block','restore','legacy']);
});
