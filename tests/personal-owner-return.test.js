'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../public/access-guard.js'),'utf8');
const ownerFunction=source.slice(source.indexOf('  async function installPreviewOwnerAccess(){'),source.indexOf('  function installScoreCopyFix(){'));
const KEY='urenavi_personal_owner_handoff_v1';
const code='a'.repeat(64);
function fixture({response=200,unknown=false,phase='returning',initial=false}={}){
 const data=new Map(), pending=[], events={}, nodes=[];
 if(!initial)data.set(KEY,JSON.stringify({code,started:Date.now(),phase}));
 const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const create=tag=>{const el={tag,style:{},children:[],append(...children){this.children.push(...children)},addEventListener(e,f){this[e]=f},insertAdjacentElement(_,child){this.children.push(child)}};nodes.push(el);return el};
 const loginBtn=create('button');let requests=0,boots=0,next='';
 const ctx={document:{getElementById:id=>id==='loginBtn'?loginBtn:null,createElement:create},window:{addEventListener:(k,f)=>events[k]=f,open(){throw new Error('popup not allowed');}},location:{assign:v=>next=v},isPersonalEntry:()=>true,OWNER_HANDOFF_KEY:KEY,sessionStorage:storage,localStorage:storage,randomHandoff:()=>code,authDeadline:p=>p,Date,deviceAllowed:false,deviceEmail:'',authBoot:null,bootAuth:async()=>{boots++},fetch:async url=>{if(url.includes('runtime-env'))return {ok:true,json:async()=>({preview:true})};requests++;if(unknown)throw new Error('lost');return {status:response,json:async()=>({approved:true,email:'owner@example.test'})}}};
 vm.createContext(ctx);
 const setup=vm.runInContext(ownerFunction+'; installPreviewOwnerAccess()',ctx);
 return {setup,data,events,nodes,ctx,requests:()=>requests,boots:()=>boots,next:()=>next,async settle(){await new Promise(r=>setImmediate(r));}};
}
test('personal owner login navigates in the same tab without polling or automatic product search',async()=>{
 const f=fixture({initial:true});await f.setup;
 f.data.set('urenavi-personal-query',JSON.stringify({keyword:'収納ケース',fromPersonalHome:true,intent:'abc'}));
 f.nodes.find(n=>n.textContent==='本人認証を確認する').click();
 assert.match(f.next(),/^https:\/\/rakuten-affiliate-ai-mobile\.vercel\.app\/api\/access\?action=handoff-approve&code=/);
 assert.equal(f.requests(),0);
 assert.equal(JSON.parse(f.data.get(KEY)).phase,'returning');
 assert.equal(JSON.parse(f.data.get('urenavi-personal-query')).fromPersonalHome,false);
});
test('approved return consumes once even if pageshow fires twice',async()=>{
 const f=fixture();await f.setup;f.events.pageshow();f.events.pageshow();await f.settle();
 assert.equal(f.requests(),1);assert.equal(f.boots(),1);assert.equal(f.data.has(KEY),false);
});
test('unknown authentication result remains stopped, no second exchange',async()=>{
 const f=fixture({unknown:true});await f.setup;await f.settle();f.events.pageshow();await f.settle();
 assert.equal(f.requests(),1);assert.equal(f.boots(),0);
 assert.equal(JSON.parse(f.data.get(KEY)).phase,'checking');
 f.nodes.find(n=>n.textContent==='本人認証を確認する').click();assert.equal(f.next(),'');
});
test('unapproved return does not start a product search',async()=>{
 const f=fixture({response:202});await f.setup;await f.settle();assert.equal(f.requests(),1);assert.equal(f.boots(),0);
 assert.equal(f.data.has(KEY),false);
});
