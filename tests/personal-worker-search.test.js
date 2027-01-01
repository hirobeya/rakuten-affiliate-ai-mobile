'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createHandler}=require('../api/search');
test('worker proof allows only approved personal search, never regular login or duplicate provider send',async()=>{
 const saved={...process.env};
 Object.assign(process.env,{VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'experiment/urenavi-groq-room-copy-20261122',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),URENAVI_MODE_A_PREVIEW:'enabled',URENAVI_PERSONAL_SEARCH_ENABLED:'true',URENAVI_MODE_A_APPROVED_SHA:'a'.repeat(40),RAKUTEN_AFFILIATE_ID:'fixture',RAKUTEN_APP_ID:'fixture',RAKUTEN_ACCESS_KEY:'fixture',URENAVI_MODE_A_AFFILIATE_HASH:createHash('sha256').update('fixture').digest('hex')});
 try{
  const proof='1700000000000.'+'a'.repeat(64),body={personal:true,keyword:'収納ケース',minPrice:null,maxPrice:null,sort:'standard',intent:'11111111-1111-4111-8111-111111111111'};
  let authenticated=false,claims=0,sends=0,finished=0;
  const seen=new Set();
  const handler=createHandler({authorize:async()=>{throw Error('not legacy auth')},bridgeVerify:async(b,p)=>authenticated&&b.keyword===body.keyword&&p===proof,attemptDb:async(path,{body})=>{const data=JSON.parse(body);if(path.includes('claim')){claims++;if(seen.has(data.p_nonce))return false;seen.add(data.p_nonce);return true;}finished++;return true;},fetch:async()=>{sends++;return {ok:true,status:200,json:async()=>({items:[{itemName:'収納ケース',itemCode:'shop:1',itemCaption:'ふた付き。',genreId:1,itemPrice:2000,itemUrl:'https://item.rakuten.co.jp/shop/1/',reviewCount:100,reviewAverage:4.3}]})};}});
  const request=async(b=body,p=proof)=>{const res={setHeader(){},status(c){this.code=c;return this;},json(b){this.body=b;}};await handler({method:'POST',headers:{'x-urenavi-personal-proof':p},body:b,query:{}},res);return res;};
  assert.equal((await request()).code,403);assert.equal(claims,0);
  authenticated=true;
  assert.equal((await request({...body,keyword:'other'})).code,403);assert.equal(claims,0);
  process.env.URENAVI_MODE_A_APPROVED_SHA='b'.repeat(40);assert.equal((await request()).code,403);assert.equal(claims,0);
  process.env.URENAVI_MODE_A_APPROVED_SHA='a'.repeat(40);
  assert.equal((await request()).code,200);assert.equal(sends,1);assert.equal(finished,1);
  assert.equal((await request()).code,409);assert.equal(sends,1);
  process.env.VERCEL_ENV='production';assert.equal((await request()).code,405);assert.equal(sends,1);
 }finally{for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);}
});
