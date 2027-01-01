// Private Worker -> existing, approved Vercel Rakuten search. No browser
// session or provider credentials are transferred; the proof binds one intent.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {bridgeOwner} from './bridge.mjs';
import {withReservation} from './reservation.mjs';
import {rakutenLinkProof} from './rakuten-link.mjs';
import rakuten from '../lib/rakuten.js';
const endpoint='https://rakuten-affiliate-ai-mobile-git-experiment-aef504-hirobeya-6572.vercel.app/api/search';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sortMap={search:'standard',popular:'-reviewCount',commission:'-affiliateRate',budget:'+itemPrice'};
export const bridgeEnabled=(env,owner)=>env.PERSONAL_FIXTURES==='false'&&owner===bridgeOwner&&Boolean(env.PERSONAL_GITHUB_CLIENT_SECRET);
// This is a server-only Vercel Automation credential, not the owner's GitHub login.
export const bridgeAccessConfigured=env=>typeof env.PERSONAL_RAKUTEN_VERCEL_AUTOMATION_SECRET==='string'&&/^[!-~]{16,512}$/.test(env.PERSONAL_RAKUTEN_VERCEL_AUTOMATION_SECRET);
const canonical=body=>JSON.stringify([body.personal,body.keyword,body.minPrice,body.maxPrice,body.sort,body.intent]);
function valid(body){
 return body&&Object.keys(body).length===6&&body.personal===true&&typeof body.keyword==='string'&&body.keyword.trim()===body.keyword&&body.keyword.length>0&&body.keyword.length<=128&&
 ['standard','-reviewCount','-affiliateRate','+itemPrice'].includes(body.sort)&&uuid.test(body.intent)&&
 [body.minPrice,body.maxPrice].every(x=>x===null||Number.isSafeInteger(x)&&x>0)&&
 !(body.minPrice!==null&&body.maxPrice!==null&&body.minPrice>body.maxPrice);
}
const signature=(env,body,until)=>createHmac('sha256',env.PERSONAL_GITHUB_CLIENT_SECRET).update(JSON.stringify(['personal-rakuten-proxy-v1',endpoint,bridgeOwner,until,canonical(body)])).digest('hex');
export function authorizeBridge(body,proof,env,now=Date.now()){
 if(!bridgeEnabled(env,bridgeOwner)||!valid(body)||typeof proof!=='string'||!/^\d{13}\.[a-f0-9]{64}$/.test(proof))return false;
 const [exp,sig]=proof.split('.'),until=Number(exp);
 return until>now&&until<=now+60000&&timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(signature(env,body,until),'hex'));
}
export function bridgeQuery(params,intent){
 if(!params||!Object.hasOwn(sortMap,params.mode)||Object.keys(params).some(k=>!['mode','keyword','minPrice','maxPrice'].includes(k)))return null;
 const price=x=>x===undefined||x===''?null:/^\d{1,12}$/.test(x)?Number(x):NaN;
 const body={personal:true,keyword:typeof params.keyword==='string'?params.keyword.trim():'',minPrice:price(params.minPrice),maxPrice:price(params.maxPrice),sort:sortMap[params.mode],intent};
 return valid(body)?body:null;
}
const safeItem=raw=>{
 try{
  const u=new URL(raw);
  return u.protocol==='https:'&&u.hostname==='item.rakuten.co.jp'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&/^\/[\w-]+\/[\w.-]+\/?$/.test(u.pathname)?u:null;
 }catch{return null;}
};
function product(item,env,owner,now){
 if(!item||typeof item.itemName!=='string'||!item.itemName.trim()||item.itemName.length>300||!/^([\w-]{1,64}):([\w-]{1,80})$/.test(item.itemCode??'')||!Number.isSafeInteger(item.itemPrice)||item.itemPrice<=0)return null;
 const direct=safeItem(item.itemUrl);
 let target=direct;
 try{const link=new URL(item.affiliateUrl);if(link.searchParams.getAll('pc').length===1){const pc=safeItem(link.searchParams.get('pc'));if(pc&&((direct&&direct.pathname.replace(/\/$/,'')===pc.pathname.replace(/\/$/,''))||(!direct&&link.href===item.itemUrl)))target=pc;}}catch{}
 if(!target||target.pathname.split('/')[1]!==item.itemCode.split(':')[0])return null;
 const affiliateUrl=rakuten.affiliateLink(item.affiliateUrl,target,item.itemCode);
 const rating=Number.isFinite(item.reviewAverage)&&item.reviewAverage>=0&&item.reviewAverage<=5?item.reviewAverage:null;
 const reviews=Number.isSafeInteger(item.reviewCount)&&item.reviewCount>=0?item.reviewCount:null;
 const rate=Number.isFinite(item.affiliateRate)&&item.affiliateRate>=0&&item.affiliateRate<=100?item.affiliateRate:null;
 const result={source:'rakuten',code:item.itemCode,title:item.itemName,productUrl:target.href,affiliateUrl,price:item.itemPrice,shop:typeof item.shopName==='string'?item.shopName.slice(0,100):item.itemCode.split(':')[0],rating,reviews,rate,estimatedCommission:rate===null?null:Math.min(1000,Math.round(item.itemPrice*rate/100)),expires:now+15*60000};
 const proof=rakutenLinkProof(result,env,owner,now);
 return {...result,...(proof?{rakutenLinkProof:proof}:{affiliateUrl:null})};
}
export async function proxyRakuten(params,intent,env,owner,send=fetch,now=Date.now()){
 const body=bridgeQuery(params,intent);
 if(!bridgeEnabled(env,owner)||!body)return {status:400,data:{message:'検索条件を確認してください。'}};
 if(!bridgeAccessConfigured(env))return {status:503,data:{message:'楽天検索先のサーバー認証が未設定です。商品APIには送信していません。'}};
 try{
  const until=now+60000,proof=until+'.'+signature(env,body,until);
  const r=await send(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json','X-Urenavi-Personal-Proof':proof,'x-vercel-protection-bypass':env.PERSONAL_RAKUTEN_VERCEL_AUTOMATION_SECRET},body:JSON.stringify(body)});
  if(r.status>=300&&r.status<400)return {status:503,data:{message:'楽天検索先から転送応答が返りました。自動再送しません。'}};
  if(r.status===401||r.status===403)return {status:503,data:{message:'楽天検索先の認証を確認できません。自動再送しません。'}};
  if(!r.ok)return {status:r.status===429?429:r.status===409?409:503,data:{message:r.status===429?'楽天市場の通信制限に達しました。自動再送しません。':r.status===409?'重複・通信間隔・利用上限により停止しました。自動再送しません。':'楽天市場との通信結果を確認できません。自動再送しません。'}};
  const data=await r.json();
  if(!Array.isArray(data.items)||data.items.length>30)return {status:503,data:{message:'楽天検索先の応答形式を確認できません。自動再送しません。'}};
  const products=data.items.map(x=>product(x,env,owner,now)).filter(Boolean);
  if(data.items.length&&!products.length)return {status:503,data:{message:'楽天検索結果の商品情報を確認できません。自動再送しません。'}};
  return {status:200,data:{products,fetchedAt:new Date(now).toISOString()}};
 }catch(error){return {status:503,data:{message:error?.name==='TimeoutError'||error?.name==='AbortError'?'楽天検索先が制限時間内に応答しませんでした。自動再送しません。':error?.name==='SyntaxError'?'楽天検索先の応答を解析できません。自動再送しません。':'楽天検索先への通信が成立しませんでした。自動再送しません。'}};}
}

// Reserve before contacting the protected backend. This independent pacing limit
// is not an estimate of Rakuten's quota; the approved backend retains its own quota.
export async function reservedProxyRakuten(params,intent,env,owner,command,send=fetch,now=Date.now()){
 if(!bridgeEnabled(env,owner)||!bridgeQuery(params,intent))return {status:400,data:{message:'検索条件を確認してください。'}};
 if(!bridgeAccessConfigured(env))return {status:503,data:{message:'楽天検索先のサーバー認証が未設定です。商品APIには送信していません。'}};
 const start=Math.floor(now/60000)*60;
 let failure;
 const result=await withReservation({unit:'rakuten-personal-bridge:'+owner,start,end:start+60,remaining:1,operation:intent,command,now,intentRetentionSeconds:86400,minimumIntervalSeconds:1,send:async()=>{
  const response=await proxyRakuten(params,intent,env,owner,send,now);
  if(response.status!==200){failure=response;throw Error(response.status===429?'rate-limited':'provider_result_unknown');}
  return response;
 }});
 if(result.state==='completed')return result.result;
 if(failure)return failure;
 return {status:503,data:{message:result.state==='unconfirmed'?'楽天検索の結果保存を確認できません。再送せず停止しました。':'楽天検索の予約または前回の通信結果を確認できません。商品APIには新規送信していません。'}};
}

// A deliberately invalid proof can never reach the provider or its reservation.
// Return only fixed diagnostic fields; never expose headers, body or redirect URLs.
export async function checkBridgeAccess(env,owner,send=fetch){
 if(!bridgeEnabled(env,owner)||!bridgeAccessConfigured(env))return {state:'configuration_required'};
 try{
  const response=await send(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json','X-Urenavi-Personal-Proof':'diagnostic-invalid','x-vercel-protection-bypass':env.PERSONAL_RAKUTEN_VERCEL_AUTOMATION_SECRET},body:'{"personal":true}'});
  const status=response.status;
  if(status>=300&&status<400){
   let target='unknown';try{const u=new URL(response.headers.get('location'),endpoint);target=u.hostname==='vercel.com'?'vercel_login':u.hostname===new URL(endpoint).hostname?'same_host':'other_host';}catch{}
   return {state:'redirect',status,target};
  }
  if(response.headers.get('content-type')?.includes('application/json')){
   const body=await response.json();
   if(status===403&&body?.message==='本人専用検索の認証を確認できません。送信はありません。')return {state:'backend_reached',status};
   if(status===405&&body?.message==='Method not allowed')return {state:'unexpected_backend_mode',status};
   return {state:'unexpected_json',status};
  }
  return {state:'unexpected_response',status};
 }catch(error){return {state:error?.name==='TimeoutError'||error?.name==='AbortError'?'timeout':'transport_error'};}
}

// The approved preview a07141ff89f11f3c0e9d8a2f81258e81fbd71ce8 rejects NFKC-normalized
// keywords longer than 128 before reading credentials or claiming an intent.
// A signed invalid query proves Worker callback authentication with no Rakuten call.
export async function checkBridgeRoundTrip(env,owner,send=fetch,now=Date.now()){
 if(!bridgeEnabled(env,owner)||!bridgeAccessConfigured(env))return {state:'configuration_required'};
 const keyword='㍿'.repeat(40);
 if(keyword.normalize('NFKC').length<=128)return {state:'invalid_diagnostic'};
 const body=bridgeQuery({mode:'search',keyword},crypto.randomUUID());
 if(!body)return {state:'invalid_diagnostic'};
 try{
  const until=now+60000,proof=until+'.'+signature(env,body,until);
  const response=await send(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json','X-Urenavi-Personal-Proof':proof,'x-vercel-protection-bypass':env.PERSONAL_RAKUTEN_VERCEL_AUTOMATION_SECRET},body:JSON.stringify(body)});
  const status=response.status;
  if(response.headers.get('content-type')?.includes('application/json')){
   const result=await response.json();
   if(status===400&&result.message==='検索条件を確認してください。')return {state:'round_trip_verified',status};
   if(status===403&&result.message==='本人専用検索の認証を確認できません。送信はありません。')return {state:'proof_rejected',status};
  }
  return {state:'unexpected_response',status};
 }catch(error){return {state:error?.name==='TimeoutError'||error?.name==='AbortError'?'timeout':'transport_error'};}
}

// Reconciliation record: isolated Supabase ledger read 2027-01-01 02:33:09Z
// confirmed 0 personal attempts today and 0 personal/preview pending attempts.
// Only this exact previously reserved operation is eligible. Never clear any
// different reservation, quota counter, operation receipt or general stop.
const incident={reservedAt:'2027-01-01T02:28:26.000Z',operationRef:'ea78f5f290af5d2104a46d37b8018cb1f0295f874df637459e6605631e0ac914',checkedAt:'2027-01-01T02:33:09.396Z'};
const reconcileIncidentScript=`
local record=redis.call('GET',KEYS[1])
if not record or string.sub(record,1,string.len(ARGV[1]))~=ARGV[1] then return 'not_matched' end
if redis.call('GET',KEYS[2])~=record or redis.call('EXISTS',KEYS[3])~=0 then return 'not_matched' end
redis.call('SET',KEYS[3],ARGV[2])
redis.call('SET',KEYS[2],'reconciled_no_provider_claim','EX',86400)
redis.call('DEL',KEYS[1])
return 'reconciled'
`;
export async function reconcileBridgeIncident(env,owner,command){
 if(!bridgeEnabled(env,owner)||!bridgeAccessConfigured(env))return {state:'closed'};
 const scope='urenavi:personal:v1:'+createHash('sha256').update('rakuten-personal-bridge:'+owner).digest('hex');
 const prefix='v2:'+Math.floor(Date.parse(incident.reservedAt)/1000)+':'+incident.operationRef+':';
 try{
  const result=await command(reconcileIncidentScript,[scope+':pending',scope+':intent:'+incident.operationRef,scope+':reconciliation:'+incident.operationRef],[prefix,JSON.stringify({...incident,classification:'no_provider_claim',personalAttempts:0,personalPending:0,previewPending:0})]);
  return {state:result==='reconciled'?'reconciled':result==='not_matched'?'not_matched':'unconfirmed'};
 }catch{return {state:'unconfirmed'};}
}
