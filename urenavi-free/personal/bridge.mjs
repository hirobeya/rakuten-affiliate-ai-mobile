import {verify} from 'node:crypto';
import {rakutenLinkProof} from './rakuten-link.mjs';
const key="-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAXxQ42HAbncO/Fje3j+jtOmiTqnqSgYhdAh80+zVnAGk=\n-----END PUBLIC KEY-----\n";
export const bridgeOwner='github:53428262';
export function readHandoff(ticket,env,owner,now=Date.now(),publicKey=key){
  if(env.PERSONAL_FIXTURES!=='false'||owner!==bridgeOwner||typeof ticket!=='string'||ticket.length>4000)return null;
  try{
    const [value,sig,...rest]=ticket.split('.');
    if(rest.length||!/^[-\w]+$/.test(value)||!/^[-\w]+$/.test(sig)||!verify(null,Buffer.from(value),publicKey,Buffer.from(sig,'base64url')))return null;
    const p=JSON.parse(Buffer.from(value,'base64url').toString());
    if(p.v!==1||p.aud!==env.PERSONAL_ORIGIN||p.owner!==owner||!Number.isSafeInteger(p.until)||p.until<=now||p.until>now+15*60000||typeof p.title!=='string'||!p.title.trim()||p.title.length>300)return null;
    const product={source:'rakuten',code:p.code,title:p.title,productUrl:p.target,affiliateUrl:p.affiliate};
    const proof=rakutenLinkProof(product,env,owner,now);
    return proof?{...product,rakutenLinkProof:proof}:null;
  }catch{return null;}
}
