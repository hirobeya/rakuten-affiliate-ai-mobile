// The usage endpoint is a read-only account observation, not product evidence
// or proof that a previously interrupted product request completed.
import {createHash} from 'node:crypto';
export const webQuotaUnit=env=>'tavily-free:'+createHash('sha256').update(env.PERSONAL_TAVILY_KEY).digest('hex');
export async function webUsage(env,send=fetch){
  if(env.PERSONAL_TAVILY_FREE_CONFIRMED!=='true'||!env.PERSONAL_TAVILY_KEY)return {state:'configuration_required'};
  try{
    const r=await send('https://api.tavily.com/usage',{method:'GET',redirect:'manual',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+env.PERSONAL_TAVILY_KEY,Accept:'application/json'}});
    if(!r.ok)return {state:r.status===429?'rate_limit':'unconfirmed',upstreamStatus:r.status};
    const {key,account}=await r.json();
    const integer=x=>Number.isSafeInteger(x)&&x>=0;
    // No PAYGO allowance is accepted. Do not infer a free plan from quota size alone.
    if(!account||!['researcher','free'].includes(String(account.current_plan).toLowerCase())||account.plan_limit!==1000||account.paygo_limit!==0||account.paygo_usage!==0){
      // Report only non-secret plan fields and never interpret missing/null
      // PAYGO information as permission to spend.
      const safeNumber=v=>integer(v)||v===null?v:'missing_or_invalid';
      return {state:'plan_unconfirmed',plan:typeof account?.current_plan==='string'&&/^[a-z0-9 ()_-]{1,50}$/i.test(account.current_plan)?account.current_plan:'missing_or_invalid',planLimit:safeNumber(account?.plan_limit),paygoLimit:safeNumber(account?.paygo_limit),paygoUsage:safeNumber(account?.paygo_usage),planUsage:safeNumber(account?.plan_usage),keyUsage:safeNumber(key?.usage),keyLimit:safeNumber(key?.limit),keySearchUsage:safeNumber(key?.search_usage),keyExtractUsage:safeNumber(key?.extract_usage)};
    }
    if(!integer(account.plan_usage)||!integer(key?.usage)||!(key.limit===null||integer(key.limit)))return {state:'unconfirmed'};
    return {state:'observed',used:account.plan_usage,limit:account.plan_limit,remaining:Math.max(0,Math.min(account.plan_limit-account.plan_usage,key.limit===null?Infinity:key.limit-key.usage))};
  }catch{return {state:'unconfirmed'};}
}
export function communicationMessage(reason){
  return ({grant_invalid:'無料利用枠の許可設定を確認できません。',grant_window:'通信許可の時間枠外です。',quota_limit:'利用枠の上限に達しました。',interval:'通信間隔が短すぎます。少し待ってから新しい検索を行えます。',duplicate_operation:'この操作は送信済みです。自動再送しません。',pending_unresolved:'前回の通信結果または保存結果が未確認です。このAPIへの新規通信を停止しています。',rate_limit:'APIが利用制限（429）を返したため停止しました。自動再送しません。',save_unconfirmed:'通信結果の保存を確認できません。再送せず停止しました。',provider_result_unknown:'APIの応答内容を確認できません。再送せず停止しました。',provider_usage_unknown:'APIの消費量を確認できません。再送せず停止しました。',usage_unconfirmed:'提供元の利用量を確認できません。',plan_unconfirmed:'無料プラン・従量課金無効の設定を確認できません。',receipt_only:'保存済みの結果を確認できません。自動再送しません。'})[reason]??'通信予約を確認できないため停止しました。';
}
