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
    clearSelection:()=>{ctx.selection=null;},generationOutcome:'stopped'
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
