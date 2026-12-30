'use strict';
const {sign}=require('node:crypto');
const origin='https://urenavi-personal.hirobeya.workers.dev';
const owner='github:53428262';
const safe=u=>u.protocol==='https:'&&!u.username&&!u.password&&!u.port;
function signPersonalHandoff(item, env=process.env, now=Date.now()){
  if(!env.URENAVI_PERSONAL_HANDOFF_SIGNING_KEY||!item?.affiliateUrl||!item.itemUrl)return null;
  try{
    const link=new URL(item.affiliateUrl), source=new URL(item.itemUrl);
    if(!safe(link)||link.hostname!=='hb.afl.rakuten.co.jp'||!/^\/hgc\/[\w.-]+\/?$/.test(link.pathname))return null;
    const pc=link.searchParams.getAll('pc');
    if(pc.length!==1)return null;
    const target=new URL(pc[0]);
    if(!safe(target)||target.hostname!=='item.rakuten.co.jp'||!/^\/[\w-]+\/[\w.-]+\/?$/.test(target.pathname)||target.search||target.hash)return null;
    if(source.href!==link.href&&source.href.replace(/\/$/,'')!==target.href.replace(/\/$/,''))return null;
    const code=String(item.itemCode||'');
    if(!/^[\w-]{1,64}:[\w-]{1,80}$/.test(code)||target.pathname.split('/')[1]!==code.split(':')[0])return null;
    const title=String(item.itemName||'').normalize('NFKC').trim();
    if(!title||title.length>300||!Number.isSafeInteger(Number(item.reviewCount))||Number(item.reviewCount)<100||!Number.isFinite(Number(item.reviewAverage))||Number(item.reviewAverage)<4.3||Number(item.reviewAverage)>5||!Number.isFinite(Number(item.itemPrice))||Number(item.itemPrice)<=0)return null;
    if(!target.pathname.endsWith('/'))target.pathname+='/';
    const value=Buffer.from(JSON.stringify({v:1,aud:origin,owner,code,title,target:target.href,affiliate:link.href,until:now+15*60000})).toString('base64url');
    return value+'.'+sign(null,Buffer.from(value),env.URENAVI_PERSONAL_HANDOFF_SIGNING_KEY).toString('base64url');
  }catch{return null;}
}
module.exports={signPersonalHandoff};
