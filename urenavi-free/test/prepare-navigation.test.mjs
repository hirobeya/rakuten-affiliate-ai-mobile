import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/personal.js',import.meta.url),'utf8');
const handler=source.slice(source.indexOf("  addEventListener('urenavi-personal-select'"),source.indexOf('  async function restoreDaily()'));
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');

function simulate(automaticOnly, outcome, selection={web:true}, identityState) {
  const views=[], results=[];
  let listener, resolve;
  const pending=new Promise(r=>resolve=r);
  const ctx={
    addEventListener:(name,fn)=>{assert.equal(name,'urenavi-personal-select');listener=fn;},
    pendingBlocksChanges:()=>false, section:{hidden:false}, note:{textContent:''}, selectedSource:'',
    linkSource:{},yahooHelp:{},productUrl:{},affiliateUrl:{},setCopyFixture:()=>{},info:{fixture:false},
    approvedLink:null,itemKey:null,reintroOf:null,revision:0,channel:{},title:{},library:new Map(),
    selection:null,catalogTitle:null,fact:{},edited:{},confirmed:{},approvedText:null,persist:()=>{},
    updateProductLinks:()=>{},resetCard:()=>{ctx.resetCount=(ctx.resetCount??0)+1;ctx.approvedText=null;},candidatePanel:{},localFacts:{},linkDetails:{hidden:true},showView:view=>views.push(view),
    generateCard:async()=>{ctx.note.textContent='作成中';await pending;ctx.note.textContent=outcome?'':'根拠不足';ctx.generationOutcome=outcome==='partial'?'partial':outcome?'completed':'insufficient';return outcome===true;},
    clearSelection:()=>{ctx.selection=null;},generationOutcome:'stopped',generationBusy:false,generationFailed:false,syncCreatePosts:()=>{}
  };
  vm.runInNewContext(handler,ctx);
  const action=listener({detail:{source:'yahoo',title:'商品 A',productUrl:'https://example.test/a',selection,identityState,automaticOnly,finish:(...args)=>results.push(args)}});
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
test('random selection shows preparation immediately and keeps the selected product on failure',async()=>{
  for(const outcome of [true,false]){
    const h=simulate(true,outcome);
    assert.deepEqual(h.views,['prepare']);
    h.resolve();await h.action;
    assert.deepEqual(h.views,['prepare']);
    assert.equal(h.ctx.selection.web,true);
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

test('random selection returns partial review without requesting another product',async()=>{
  const h=simulate(true,'partial');
  h.resolve();await h.action;
  assert.deepEqual(h.views,['prepare']);
  assert.equal(h.results[0][0],false);
  assert.equal(h.results[0][2],'partial');
  assert.equal(h.ctx.selection.web,true);
  assert.doesNotMatch(app,/for\(let attempt=/);
});
test('reviewed introduction remains when Threads plan is insufficient',()=>{
  const block=source.slice(source.indexOf("      if (channel.value === 'threads' && result.plan"),source.indexOf("      generationOutcome='completed';return true;"));
  assert.ok(block.includes("generationOutcome='partial'"));
  assert.doesNotMatch(block,/resetCard\(|clearSelection\(|approvedText\s*=/);
});
test('random selection accepts a signed JAN-only web route and retains review thresholds',async()=>{
  const block=app.slice(app.indexOf('if (todayButton) todayButton.addEventListener'),app.indexOf('Promise.all([capabilities'));
  const item={source:'yahoo',rating:4.4,reviews:110,code:'qualified',receivedAt:Date.now(),selection:{web:true,autoModel:false,modelKey:'jan'}};
  const chosen=[]; let action;
  const ctx={leavingForRakuten:false,rakutenHandoff:false,selectedProvider:()=>null,todayButton:{disabled:false,addEventListener:(_,fn)=>action=fn},todayProgress:{},status:{},
    personalCandidates:[{...item,code:'weak',rating:4.2,selection:{web:true,modelKey:'weak'}}, {...item,code:'unverified',selection:null},{...item,code:'expired',receivedAt:Date.now()-16*60000,selection:{web:true,modelKey:'expired'}},item],
    randomUsed:new Set(),available:{yahoo:true},prepareProduct:async(p)=>{chosen.push(p.code);return {ok:true,outcome:'completed'};}};
  vm.runInNewContext(block,ctx);await action();
  assert.deepEqual(chosen,['qualified']);
});

test('web-derived Threads drafts offer confirmation on all slots without storing text or a link',()=>{
  const block=source.slice(source.indexOf('  function crossMarketAction()'),source.indexOf('  async function copyDaily('));
  const nodes=(tag,text)=>({tag,textContent:text,children:[],style:{},dataset:{},hidden:false,
    append(...children){this.children.push(...children);},replaceChildren(){this.children=[];}});
  const posts=['morning','midday','evening'].map(slot=>({slot,text:'draft '+slot}));
  const calls=[], approval={key:'a'.repeat(64),value:'PR',plan:{posts},input:'{}',original:'intro'};
  const ctx={approvedText:approval,channel:{value:'threads'}, selection:{web:true},daily:nodes('section'),
    card:nodes('div'),editorialTarget:'https://example.test/product',section:{hidden:false},document:{hidden:false},
    info:{fixture:false,approvedMedium:'instagram'},dailyDraft:{save:()=>true},syncResume:()=>{},
    note:{},restorePostControls:()=>{},element:nodes,button:(label,fn)=>({...nodes('button',label),fn}),
    dailyHistory:{list:()=>[],date:()=>'2026-12-24',confirm:(...args)=>{calls.push(args);return true;}},
    renderDailyHistory:()=>{},approvedLink:null,selectedSource:'yahoo',rakutenLinkProof:null,officialProduct:{hidden:false},linkState:nodes('p'),
    direct:nodes('details'),yahooHelp:nodes('a'),makerEvidence:nodes('details'),ownerYahooLinkControl:()=>nodes('div','手動リンク入力')};
  const combine=source.slice(source.indexOf('  function canCombineLink()'),source.indexOf('  function syncCombined()'));
  vm.createContext(ctx);vm.runInContext(combine+block+'\nsyncDaily()',ctx);
  const rows=ctx.daily.children.filter(n=>n.tag==='div');
  assert.equal(rows.length,3);
  for(const row of rows){
    const confirm=row.children.find(n=>n.textContent==='投稿済みにする');
    assert.ok(confirm);confirm.fn();
  }
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c[2]===undefined && c[3].metadataOnly===true));
  assert.equal(rows[2].children.find(n=>n.dataset?.dailyLink!==undefined).hidden,true);
  assert.ok(rows[2].children.some(n=>n.children?.includes(ctx.linkState)));
});

test('automatic discovery varies genres and remembers only static search topics across reload',()=>{
  const block=app.slice(app.indexOf('const discoveryKeywords'),app.indexOf('const available ='));
  const memory=new Map();
  const ctx={localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)}};
  vm.createContext(ctx);vm.runInContext(block,ctx);
  const first=vm.runInContext('nextDiscoveryTopic()',ctx);
  const second=vm.runInContext('nextDiscoveryTopic()',ctx);
  assert.notEqual(first,second);
  const reload={localStorage:ctx.localStorage};
  vm.createContext(reload);vm.runInContext(block,reload);
  const third=vm.runInContext('nextDiscoveryTopic()',reload);
  assert.notEqual(third,first);assert.notEqual(third,second);
  const groups=vm.runInContext('discoveryGroups',reload);
  const fourth=vm.runInContext('nextDiscoveryTopic()',reload);
  const fifth=vm.runInContext('nextDiscoveryTopic()',reload);
  assert.ok(groups[0].includes(first));assert.ok(groups[1].includes(second));
  assert.ok(groups[2].includes(third));assert.ok(groups[3].includes(fourth));assert.ok(groups[4].includes(fifth));
  const total=groups.flat().length;
  for(let i=5;i<total;i++) assert.ok(vm.runInContext('nextDiscoveryTopic()',reload));
  assert.equal(vm.runInContext('nextDiscoveryTopic()',reload),null);
  const history=JSON.parse([...memory.values()][0]).topics;
  assert.equal(history.length,total);assert.equal(new Set(history).size,total);
});

test('one random action selects exactly one unregistered candidate even on insufficient evidence',async()=>{
  const block=app.slice(app.indexOf('if (todayButton) todayButton.addEventListener'),app.indexOf('Promise.all([capabilities'));
  let action;const chosen=[];
  const item=id=>({source:'yahoo',rating:4.5,reviews:101,code:id,receivedAt:Date.now(),selection:{web:true,modelKey:id}});
  const ctx={leavingForRakuten:false,rakutenHandoff:false,selectedProvider:()=>null,todayButton:{disabled:false,addEventListener:(_,fn)=>action=fn},todayProgress:{},status:{textContent:'根拠不足'},
    personalCandidates:[item('unregistered-a'),item('unregistered-b')],randomUsed:new Set(),available:{yahoo:true},
    prepareProduct:async(p)=>{chosen.push(p.code);return {ok:false,outcome:'insufficient'};}};
  vm.runInNewContext(block,ctx);await action();
  assert.equal(chosen.length,1);
  assert.equal(ctx.todayProgress.textContent,'根拠不足');
  await action();assert.equal(chosen.length,2);assert.notEqual(chosen[0],chosen[1]);
});

test('introduction copy uses the reviewed text and preserves PR, rejects mismatched copy',async()=>{
  const body=source.slice(source.indexOf('  async function copyReviewed('),source.indexOf('  let approvedLink = null;'));
  const copied=[];
  const input={target:'https://example.test/a',channel:'threads'};
  const approval={key:'review',value:'PR\n\n紹介文\n\n▼Yahoo!ショッピングで見る',original:'紹介文',input:JSON.stringify(input)};
  let response={status:200,text:approval.value};
  const ctx={approvedText:approval,section:{hidden:false},document:{body:{dataset:{personalView:'prepare'}}},
    editorialTarget:input.target,revision:1,productUrl:{value:input.target},channel:{value:'threads'},note:{},direct:{hidden:true},
    request:async()=>response,navigator:{clipboard:{writeText:async text=>copied.push(text)}}};
  vm.createContext(ctx);vm.runInContext(body,ctx);
  await vm.runInContext('copyReviewed(false,false,true)',ctx);
  assert.deepEqual(copied,['PR\n\n紹介文']);
  response={status:200,text:'PR\n\n別商品'};
  await vm.runInContext('copyReviewed(false,false,true)',ctx);
  assert.equal(copied.length,1);
  ctx.approvedText={...approval,original:'別商品'};
  response={status:200,text:approval.value};
  await vm.runInContext('copyReviewed(false,false,true)',ctx);
  assert.equal(copied.length,1);
});


test('automatic selection prefers explicit model while retaining JAN-only fallback',async()=>{
  const block=app.slice(app.indexOf('if (todayButton) todayButton.addEventListener'),app.indexOf('Promise.all([capabilities'));
  let action;const chosen=[];
  const item=(id,autoModel)=>({source:'yahoo',rating:4.5,reviews:101,code:id,receivedAt:Date.now(),selection:{web:true,autoModel,modelKey:id}});
  const ctx={leavingForRakuten:false,rakutenHandoff:false,selectedProvider:()=>null,todayButton:{disabled:false,addEventListener:(_,fn)=>action=fn},todayProgress:{},status:{textContent:'根拠不足'},
    personalCandidates:[item('jan',false),item('model',true)],randomUsed:new Set(),available:{yahoo:true},
    prepareProduct:async(p)=>{chosen.push(p.code);return {ok:false,outcome:'insufficient'};}};
  vm.runInNewContext(block,ctx);await action();assert.deepEqual(chosen,['model']);
  await action();assert.deepEqual(chosen,['model','jan']);
});

test('Rakuten combined copying requires an approved text, link and unexpired API proof',()=>{
  const block=source.slice(source.indexOf('  function canCombineLink()'),source.indexOf('  function syncCombined()'));
  const ctx={approvedLink:'verified',approvedText:{value:'PR'},selectedSource:'rakuten',rakutenLinkProof:{until:Date.now()+60000},channel:{value:'threads'},info:{}};
  vm.createContext(ctx);
  assert.equal(vm.runInContext(block+'\ncanCombineLink()',ctx),true);
  ctx.rakutenLinkProof.until=Date.now()-1;
  assert.equal(vm.runInContext('canCombineLink()',ctx),false);
  ctx.rakutenLinkProof.until=Date.now()+60000;ctx.approvedText=null;
  assert.equal(vm.runInContext('canCombineLink()',ctx),false);
});

test('personal Rakuten search remains in the original view and uses the same-origin reserved catalog',()=>{
  const helper=app.slice(app.indexOf('let rakutenHandoff='),app.indexOf('let personalCandidates'));
  const ctx={personalMode:'false',available:{rakuten:false,yahoo:true},find:()=>({value:'rakuten'})};
  vm.createContext(ctx);vm.runInContext(helper+'\nrakutenHandoff=true',ctx);
  assert.equal(vm.runInContext("useRakutenHandoff({keyword:'デスクライト',mode:'popular'},'rakuten')",ctx),true);
  assert.equal(vm.runInContext("useRakutenHandoff({mode:'ranking'},'rakuten')",ctx),false);
  const load=app.slice(app.indexOf('async function load('),app.indexOf('function searchOtherMarket('));
  assert.doesNotMatch(load,/vercel\.app|link\.click\(/);
  assert.match(load,/\/api\/catalog\?/);
  assert.match(load,/operationId:crypto\.randomUUID\(\)/);
});

test('a settled insufficient web lookup can explicitly continue official-source discovery once without another product search',async()=>{
  const body=source.slice(source.indexOf('  let generationBusy=false;'),source.indexOf('  function restorePostControls()'));
  let action,searches=0,runs=0;let control;
  const selection={web:true,attempted:true,officialContinuation:true};
  const ctx={button:(label,fn)=>(action=fn,control={textContent:label}),form:{prepend:()=>{}},note:{},daily:{},
    approvedText:null,selectedSource:'rakuten',channel:{value:'threads'},library:new Map(),productUrl:{value:'https://item.rakuten.co.jp/shop/item/'},
    selection,pendingBlocksChanges:()=>false,find:()=>({disabled:false,click:()=>searches++}),showView:()=>{},
    generateCard:async()=>{runs++;assert.equal(selection.attempted,false);return false;},linkDetails:{hidden:true}};
  vm.createContext(ctx);vm.runInContext(body+'\ngenerationFailed=true;syncCreatePosts()',ctx);
  assert.equal(control.textContent,'この商品の公式情報を確認');
  await action();assert.equal(runs,1);assert.equal(searches,0);assert.equal(selection.officialContinuationUsed,true);
  vm.runInContext('syncCreatePosts()',ctx);
  assert.equal(control.textContent,'別の商品でThreads投稿文を作成');
});

test('automatic search never hands off to an unavailable Rakuten API, but explicit Rakuten selection can',()=>{
  const helper=app.slice(app.indexOf('let rakutenHandoff='),app.indexOf('let personalCandidates'));
  let choice='';
  const ctx={available:{rakuten:false,yahoo:true},find:id=>({value:choice}),query:{keyword:'収納ラック',mode:'search'}};
  vm.createContext(ctx);vm.runInContext(helper+'\nrakutenHandoff=true;',ctx);
  assert.equal(Boolean(vm.runInContext('useRakutenHandoff(query,null)',ctx)),false);
  choice='yahoo';
  assert.equal(Boolean(vm.runInContext('useRakutenHandoff(query,null)',ctx)),false);
  choice='rakuten';
  assert.equal(Boolean(vm.runInContext('useRakutenHandoff(query,null)',ctx)),true);
  assert.equal(Boolean(vm.runInContext("useRakutenHandoff(query,'yahoo')",ctx)),false);
});

test('one automatic selection prioritizes verified evidence over a new external discovery without changing score rules',async()=>{
  const block=app.slice(app.indexOf('if (todayButton) todayButton.addEventListener'),app.indexOf('Promise.all([capabilities'));
  let action;const chosen=[];
  const item=(id,selection,rating=4.5)=>({source:'yahoo',rating,reviews:101,code:id,receivedAt:Date.now(),selection});
  const ctx={leavingForRakuten:false,rakutenHandoff:false,selectedProvider:()=>null,todayButton:{disabled:false,addEventListener:(_,fn)=>action=fn},todayProgress:{},status:{textContent:''},
    personalCandidates:[item('new',{web:true,autoModel:true}),item('known',{independent:true}),item('weak',{registered:true},4.2)],
    randomUsed:new Set(),available:{yahoo:true},prepareProduct:async(p)=>{chosen.push(p.code);return {ok:false,outcome:'insufficient'};}};
  vm.runInNewContext(block,ctx);await action();assert.deepEqual(chosen,['known']);
  await action();assert.deepEqual(chosen,['known','new']);
});

test('personal sales ranking remains usable without sending to an unavailable API; shared mode unchanged',()=>{
 const block=app.slice(app.indexOf('const personalRankingFallback'),app.indexOf("for (const [id, getMode]"));
 for(const [personalMode,rakuten,expected] of [['false',false,'official'],['true',false,'official'],['false',true,'api'],[undefined,false,'api']]){
   let tap;
   const calls=[];
   const node={dataset:{mode:'ranking',provider:'rakuten'},textContent:'売れ筋ランキング',disabled:false,addEventListener:(_,fn)=>tap=fn};
   const context={personalMode,available:{rakuten},document:{querySelectorAll:()=>[node]},
      window:{open:(...args)=>calls.push(['official',...args])},load:(...args)=>calls.push(['api',...args])};
   vm.runInNewContext(block,context);
   tap();
   assert.equal(calls.length,1);assert.equal(calls[0][0],expected);
   if(expected==='official') assert.equal(calls[0][1],'https://ranking.rakuten.co.jp/');
   node.disabled=true;tap();assert.equal(calls.length,1);
 }
});

test('other market uses only the approved independent identity, explicit user tap, and no existing link',()=>{
 const block=source.slice(source.indexOf('  function crossMarketAction()'),source.indexOf('  function syncDaily()'));
 const calls=[];
 const ctx={info:{fixture:false},approvedText:{value:'reviewed PR'},editorialTarget:'https://store.shopping.yahoo.co.jp/shop/item.html',
   selection:{web:true,proof:'signed',title:'メーカー 保存容器 ABC-123'},title:{value:'メーカー 保存容器 ABC-123'},selectedSource:'yahoo',library:new Map([['https://store.shopping.yahoo.co.jp/shop/item.html','メーカー 保存容器 ABC-123']]),
   generationBusy:false,pendingBlocksChanges:()=>false,section:{hidden:false},button:(label,fn)=>({label,fn}),
   showView:(...args)=>calls.push(['view',...args]),searchOtherMarket:(...args)=>calls.push(['search',...args])};
 vm.createContext(ctx);vm.runInContext(block,ctx);
 const btn=vm.runInContext('crossMarketAction()',ctx);
 assert.equal(btn.label,'同じ商品を楽天市場で探す');assert.deepEqual(calls,[]);
 btn.fn();assert.deepEqual(calls,[['view','search',true],['search','rakuten','メーカー 保存容器 ABC-123']]);
 ctx.approvedText={value:'changed'};btn.fn();assert.equal(calls.length,2);
 ctx.selection={api:true,title:ctx.title.value};assert.equal(vm.runInContext('crossMarketAction()',ctx),null);
 ctx.selection={web:true,title:ctx.title.value};assert.equal(vm.runInContext('crossMarketAction()',ctx),null);
 ctx.selection={web:true,proof:'signed',title:'別商品'};assert.equal(vm.runInContext('crossMarketAction()',ctx),null);
 ctx.selection=null;assert.equal(vm.runInContext('crossMarketAction()',ctx).label,'同じ商品を楽天市場で探す');
 ctx.library.clear();assert.equal(vm.runInContext('crossMarketAction()',ctx),null);
});

test('cross-market handoff uses the canonical query once and refuses an unavailable provider',()=>{
 const block=app.slice(app.indexOf('function searchOtherMarket('),app.indexOf('function search(mode)'));
 const calls=[], fields=Object.fromEntries(['personal-provider','keyword','mode','min-price','price'].map(k=>[k,{value:'old',options:[{value:'rakuten'},{value:'yahoo'}],setCustomValidity:()=>{}}]));
 const ctx={personalMode:'false',personalSearchBusy:false,leavingForRakuten:false,available:{yahoo:true,rakuten:false},rakutenHandoff:true,status:{textContent:''},find:k=>fields[k],sourceName:s=>s,load:(...args)=>{calls.push(args);return true;}};
 vm.createContext(ctx);vm.runInContext(block,ctx);
 assert.equal(vm.runInContext("searchOtherMarket('rakuten','メーカー HX-101')",ctx),true);
 assert.equal(calls.length,1);assert.equal(calls[0][0].keyword,'HX-101');assert.equal(calls[0][2],'rakuten');assert.equal(calls[0][4],'HX-101');
 assert.equal(fields.keyword.value,'HX-101');
 assert.equal(fields['price'].value,'');assert.equal(fields['min-price'].value,'');
 ctx.rakutenHandoff=false;
 assert.equal(vm.runInContext("searchOtherMarket('rakuten','メーカー HX-101')",ctx),false);
 assert.equal(calls.length,1);assert.match(ctx.status.textContent,/通信は行っていません/);
});


test('cross-market search narrows only unique explicit model and filters exact candidate tokens',()=>{
 const block=app.slice(app.indexOf('function searchOtherMarket('),app.indexOf('function search(mode)'));
 const calls=[],fields=Object.fromEntries(['personal-provider','keyword','mode','min-price','price'].map(k=>[k,{value:'old',options:[{value:'rakuten'}],setCustomValidity:()=>{}}]));
 const ctx={personalMode:'false',personalSearchBusy:false,leavingForRakuten:false,available:{rakuten:true},rakutenHandoff:false,status:{},find:k=>fields[k],sourceName:s=>s,load:(...args)=>{calls.push(args);return true;}};
 vm.createContext(ctx);vm.runInContext(block,ctx);
 vm.runInContext("searchOtherMarket('rakuten','コクヨ ハリナックスプレス 青 SLN-MPH105B')",ctx);
 assert.equal(calls[0][0].keyword,'SLN-MPH105B');assert.equal(calls[0][4],'SLN-MPH105B');
 vm.runInContext("searchOtherMarket('rakuten','メーカー ABC-123 XYZ-456')",ctx);
 assert.equal(calls[1][0].keyword,'メーカー ABC-123 XYZ-456');assert.equal(calls[1][4],null);
 const filter=app.slice(app.indexOf('    const matched = expectedModel'),app.indexOf('    const candidates = rankedMode'));
 const products=[{title:'コクヨ SLN-MPH105B 青'},{title:'SLN-MPH105B2'},{title:'SLN-MPH105P'},{title:'SLN-MPH105B SLN-MPH105P'},{title:'SLN-MPH105B 専用ケース'},{title:'SLN-MPH105B 名入れ'}];
 const matched=vm.runInNewContext(filter+';matched',{expectedModel:'SLN-MPH105B',data:{products}});
 assert.equal(matched.length,1);assert.equal(matched[0],products[0]);
 const color={title:'サーモス JNL-S500 SN-WH 真空断熱ケータイマグ（JNL-S シリーズ）'};
 assert.equal(vm.runInNewContext(filter+';matched',{expectedModel:'JNL-S500',data:{products:[color]}})[0],color);
});


test('missing evidence keeps the selected product and clears the previous draft display without generating',async()=>{
 const h=simulate(true,false,null);
 await h.action;
 assert.deepEqual(h.views,['prepare']);
 assert.equal(h.ctx.resetCount,1);
 assert.equal(h.ctx.candidatePanel.hidden,true);
 assert.equal(h.ctx.localFacts.hidden,true);
 assert.equal(h.ctx.approvedText,null);
 assert.equal(h.results[0][0],false);
 assert.equal(h.results[0][2],'insufficient');
});
test('a configured Rakuten proxy is used for a single new automatic search; an unconfigured proxy falls back to Yahoo before any send',async()=>{
 const block=app.slice(app.indexOf('if (todayButton) todayButton.addEventListener'),app.indexOf('Promise.all([capabilities'));
 for(const rakutenProxyAvailable of [true,false]){
  let action;const calls=[],selected=[];
  const item={source:rakutenProxyAvailable?'rakuten':'yahoo',rating:4.5,reviews:120,code:'candidate',identityState:'identified',receivedAt:Date.now()};
  const ctx={leavingForRakuten:false,rakutenHandoff:true,rakutenProxyAvailable,selectedProvider:()=>null,
   todayButton:{disabled:false,addEventListener:(_,fn)=>action=fn},todayProgress:{},status:{textContent:'根拠未確認'},
   personalCandidates:[],randomUsed:new Set(),available:{yahoo:true,rakuten:false},
   nextDiscoveryTopic:()=> '収納ラック',find:()=>({value:''}),
   load:async(...args)=>{calls.push(args);ctx.personalCandidates=[item];return true;},
   prepareProduct:async(p,auto)=>{selected.push([p.code,auto]);return {ok:false,outcome:'insufficient'};}};
  vm.runInNewContext(block,ctx);await action();
  assert.equal(calls.length,1);
  assert.equal(calls[0][2],rakutenProxyAvailable?'rakuten':'yahoo');
  assert.equal(calls[0][0].mode,'popular');
  assert.deepEqual(selected,[['candidate',true]]);
  assert.equal(ctx.todayProgress.textContent,'根拠未確認');
 }
});

test('ambiguous listing never generates even with a stale evidence selection',async()=>{
 const h=simulate(true,true,{web:true},'ambiguous');
 await h.action;
 assert.equal(h.ctx.selection,null);assert.equal(h.results[0][2],'ambiguous');
 assert.equal(h.ctx.approvedText,null);assert.equal(h.ctx.resetCount,1);
});
test('automatic selection excludes conflicting models even if a signed source is present',async()=>{
 const block=app.slice(app.indexOf('if (todayButton) todayButton.addEventListener'),app.indexOf('Promise.all([capabilities'));
 let action;const chosen=[];
 const item={source:'rakuten',rating:4.5,reviews:101,receivedAt:Date.now()};
 const ctx={leavingForRakuten:false,rakutenHandoff:false,selectedProvider:()=>null,todayButton:{disabled:false,addEventListener:(_,fn)=>action=fn},todayProgress:{},status:{},
 personalCandidates:[{...item,code:'conflict',identityState:'ambiguous',selection:{independent:true}},{...item,code:'valid',identityState:'identified',selection:{independent:true}}],randomUsed:new Set(),available:{rakuten:true},
 prepareProduct:async p=>{chosen.push(p.code);return {ok:true};}};
 vm.runInNewContext(block,ctx);await action();assert.deepEqual(chosen,['valid']);
});
test('automatic search stops rather than select an ambiguous or unidentified product',async()=>{
 const block=app.slice(app.indexOf('if (todayButton) todayButton.addEventListener'),app.indexOf('Promise.all([capabilities'));
 let action;let searches=0;
 const item={source:'rakuten',rating:4.5,reviews:101,receivedAt:Date.now()};
 const ctx={leavingForRakuten:false,rakutenHandoff:false,rakutenProxyAvailable:true,selectedProvider:()=>null,todayButton:{disabled:false,addEventListener:(_,fn)=>action=fn},todayProgress:{},status:{},
 personalCandidates:[],randomUsed:new Set(),available:{rakuten:true},nextDiscoveryTopic:()=> '掃除ブラシ',find:()=>({}),
 load:async()=>{searches++;ctx.personalCandidates=[{...item,code:'conflict',identityState:'ambiguous'},{...item,code:'unknown',identityState:'unidentified'}];return true;},
 prepareProduct:async()=>{throw Error('must not generate');}};
 vm.runInNewContext(block,ctx);await action();assert.equal(searches,1);
 assert.match(ctx.todayProgress.textContent,/2件.*仕様確認済み0件.*条件不明1件.*型番未確定1件/);
});
test('signed listing-family draft is eligible without a single-SKU identity or a second search',async()=>{
 const block=app.slice(app.indexOf('if (todayButton) todayButton.addEventListener'),app.indexOf('Promise.all([capabilities'));
 let action;const chosen=[];
 const item={source:'rakuten',rating:4.5,reviews:101,receivedAt:Date.now()};
 const ctx={leavingForRakuten:false,rakutenHandoff:false,selectedProvider:()=>null,todayButton:{disabled:false,addEventListener:(_,fn)=>action=fn},todayProgress:{},status:{},
 personalCandidates:[{...item,code:'conflict',identityState:'ambiguous',selection:{independent:true}},{...item,code:'family',identityState:'family',selection:{api:true,catalog:true,family:true}}],randomUsed:new Set(),available:{rakuten:true},
 load:async()=>{throw Error('no extra search');},prepareProduct:async p=>{chosen.push(p.code);return {ok:true};}};
 vm.runInNewContext(block,ctx);await action();assert.deepEqual(chosen,['family']);
});

test('Yahoo owner pasted link combines only with current reviewed PR; changing product rejects a pending copy',async()=>{
  const block=source.slice(source.indexOf('  function ownerYahooLinkControl('),source.indexOf('  function syncTransfer()'));
  const {yahooOwnerLinkPost}=await import('../public/personal-state.mjs');
  const node=(tag,textContent='')=>({tag,textContent,children:[],isConnected:true,value:'',checked:false,
    append(...children){this.children.push(...children);},prepend(child){this.children.unshift(child);},
    addEventListener(name,fn){this[name]=fn;}});
  const approval={value:'PR\n\n商品紹介\n\n▼Yahoo!ショッピングで見る',input:'{"target":"https://store.shopping.yahoo.co.jp/store/item.html"}',key:'review'};
  const copied=[], requests=[];
  const ctx={productUrl:{value:'https://store.shopping.yahoo.co.jp/store/item.html'},revision:1,element:node,info:{fixture:false},approvedText:approval,selectedSource:'yahoo',channel:{value:'threads'},section:{hidden:false},daily:{hidden:false},note:{},
    document:{hidden:false,body:{dataset:{personalView:'prepare'}},createElement:node},
    navigator:{clipboard:{writeText:async text=>copied.push(text)}},
    button:(label,fn)=>({...node('button',label),fn}),yahooOwnerLinkPost,
    request:async (path,body)=>{requests.push({path,body});return {status:200,text:approval.value};}};
  vm.createContext(ctx);vm.runInContext(block+'\nvar panel=ownerYahooLinkControl(approvedText)',ctx);
  const [label,check,copy]=ctx.panel.children;const input=label.children[0],confirm=check.children[0];
  assert.equal(copy.disabled,true);
  input.value='https://yahoo.jp/Test123';input.input();
  assert.equal(copy.disabled,true);
  confirm.checked=true;confirm.change();assert.equal(copy.disabled,false);
  await copy.fn();assert.deepEqual(copied,[approval.value+'\nhttps://yahoo.jp/Test123']);
  assert.equal(requests.length,1);assert.equal(requests[0].path,'/api/personal-copy');
  assert.doesNotMatch(JSON.stringify(requests),/yahoo\.jp\/Test123/);
  input.value='https://example.com/test';input.input();assert.equal(confirm.checked,false);
  confirm.checked=true;confirm.change();assert.equal(copy.disabled,true);await copy.fn();assert.equal(copied.length,1);
  input.value='https://yahoo.jp/Test456';input.input();confirm.checked=true;confirm.change();
  let resolve;ctx.request=()=>new Promise(r=>resolve=r);const pending=copy.fn();
  ctx.revision++;resolve({status:200,text:approval.value});await pending;
  assert.equal(copied.length,1);assert.equal(copy.disabled,true);
});
