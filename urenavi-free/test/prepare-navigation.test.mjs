import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/personal.js',import.meta.url),'utf8');
const handler=source.slice(source.indexOf("  addEventListener('urenavi-personal-select'"),source.indexOf('  async function restoreDaily()'));
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');

function simulate(automaticOnly, outcome) {
  const views=[], results=[];
  let listener, resolve;
  const pending=new Promise(r=>resolve=r);
  const ctx={
    addEventListener:(name,fn)=>{assert.equal(name,'urenavi-personal-select');listener=fn;},
    pendingBlocksChanges:()=>false, section:{hidden:false}, note:{textContent:''}, selectedSource:'',
    linkSource:{},yahooHelp:{},productUrl:{},affiliateUrl:{},setCopyFixture:()=>{},info:{fixture:false},
    approvedLink:null,itemKey:null,reintroOf:null,revision:0,channel:{},title:{},library:new Map(),
    selection:null,catalogTitle:null,fact:{},edited:{},confirmed:{},approvedText:null,persist:()=>{},
    updateProductLinks:()=>{},linkDetails:{hidden:true},showView:view=>views.push(view),
    generateCard:async()=>{ctx.note.textContent='作成中';await pending;ctx.note.textContent=outcome?'':'根拠不足';ctx.generationOutcome=outcome?'completed':'insufficient';return outcome;},
    clearSelection:()=>{ctx.selection=null;},generationOutcome:'stopped',generationBusy:false,generationFailed:false,syncCreatePosts:()=>{}
  };
  vm.runInNewContext(handler,ctx);
  const action=listener({detail:{source:'yahoo',title:'商品 A',productUrl:'https://example.test/a',selection:{web:true},automaticOnly,finish:(...args)=>results.push(args)}});
  return {views,results,ctx,resolve,action};
}
test('individual product button enters prepare immediately before provider resolves',async()=>{
  assert.match(app,/button\('投稿準備', \(\) => prepareProduct\(product\)\)/);
  for(const outcome of [true,false]){
    const h=simulate(false,outcome);
    assert.deepEqual(h.views,['prepare']);
    assert.equal(h.ctx.title.value,'商品 A');
    assert.equal(h.ctx.note.textContent,'作成中');
    h.resolve();await h.action;
    assert.deepEqual(h.views,['prepare']);
    assert.equal(h.results[0][0],outcome);
    if(!outcome) assert.equal(h.ctx.note.textContent,'根拠不足');
  }
});
test('random selection opens prepare only on a successful generation',async()=>{
  for(const outcome of [true,false]){
    const h=simulate(true,outcome);
    assert.deepEqual(h.views,[]);
    h.resolve();await h.action;
    assert.deepEqual(h.views,outcome?['prepare']:[]);
    assert.equal(h.results[0][0],outcome);
  }
});

test('post preparation always exposes a primary action until three posts exist',async()=>{
  const body=source.slice(source.indexOf('  let generationBusy=false;'),source.indexOf('  function restorePostControls()'));
  let action, tap=0, currentRuns=0;
  let control;
  const ctx={button:(label,fn)=>(action=fn,control={textContent:label}),form:{prepend:()=>{}},
    note:{},daily:{},approvedText:null,selectedSource:'yahoo',channel:{value:'threads'},library:new Map(),
    productUrl:{value:'https://example.test/a'},selection:null,pendingBlocksChanges:()=>false,
    find:()=>({disabled:false,click:()=>tap++}),showView:()=>{},generateCard:async()=>currentRuns++};
  vm.createContext(ctx);
  vm.runInContext(body,ctx);
  assert.equal(control.hidden,false);
  assert.equal(control.textContent,'別の商品でThreads投稿文を作成');
  await action();
  assert.equal(tap,1);
  ctx.selection={web:true};
  vm.runInContext('syncCreatePosts()',ctx);
  assert.equal(control.textContent,'Threads投稿文を作成');
  await action();
  assert.equal(currentRuns,1);
  vm.runInContext('generationBusy=true; syncCreatePosts()',ctx);
  assert.equal(control.disabled,true);
  await action();assert.equal(currentRuns,1);
  vm.runInContext('generationBusy=false; generationFailed=true; syncCreatePosts()',ctx);
  await action();assert.equal(tap,2);
  ctx.approvedText={plan:{posts:[1,2,3]}};
  vm.runInContext('syncCreatePosts()',ctx);
  assert.equal(control.hidden,true);
});
