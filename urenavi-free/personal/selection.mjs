import { createHmac } from 'node:crypto';
import { plan } from './scenes.mjs';

import { extract, validateGeneric } from '../public/personal-state.mjs';
import { officialLink, yahooReferralSettings } from './ledger.mjs';
function signature(secret,owner,target,{title,spec,fact}) {
  return createHmac('sha256',secret).update(JSON.stringify(['selection-v1',owner,target,title,spec,fact])).digest('base64url');
}
export function candidate(p,env,owner) {
  if (!yahooReferralSettings(env) || !officialLink('yahoo',p.productUrl,p.affiliateUrl,env) || !owner || !env.PERSONAL_GITHUB_CLIENT_SECRET || env.PERSONAL_FIXTURES !== 'false' ||
      p.source !== 'yahoo' || !/^https:\/\/store\.shopping\.yahoo\.co\.jp\/[^/?#]+\/[^/?#]+\.html$/.test(p.productUrl) ||
      typeof p.title !== 'string') return null;
  const entry = extract(p.title,p.description || '');
  if (!entry) return null;
  const draft = plan(entry.spec,entry.title);
  if (!draft) return null;
  entry.fact = draft.fact;
  return {...entry,signature:signature(env.PERSONAL_GITHUB_CLIENT_SECRET,owner,p.productUrl,entry)};
}
export function confirmedSource(body,env,owner) {
  const {selection:s,target,provider,input,channel} = body;
  if (!s || !owner || !env.PERSONAL_GITHUB_CLIENT_SECRET || env.PERSONAL_FIXTURES !== 'false' ||
      provider !== 'yahoo' || input !== 'B' || body.confirmed !== true ||
      !['threads','instagram'].includes(channel) ||
      Object.keys(body).some(k=>!['input','target','provider','channel','confirmed','selection','edited','reviewKey','action'].includes(k)) ||
      typeof target !== 'string' || !/^https:\/\/store\.shopping\.yahoo\.co\.jp\/[^/?#]+\/[^/?#]+\.html$/.test(target)) return null;
  if (s.local === true) {
    const names = new Map([['display','ディスプレイ'],['bottle','水筒'],['umbrella','折りたたみ傘']]);
    if (s.spec?.kind === 'generic' ? !validateGeneric(s.title,s.spec) : (!names.has(s.spec?.kind) || typeof s.title !== 'string' ||
        s.title.split(' ')[0] !== names.get(s.spec.kind) ||
        !/^[^ ]+ [A-Z]{1,8}-(?=[A-Z0-9-]*\d)[A-Z0-9-]{2,20}$/.test(s.title) ||
        (s.spec.kind === 'display' && typeof s.spec.pixels !== 'string'))) return null;
  } else if (!yahooReferralSettings(env) || channel !== env.PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL ||
      s.signature !== signature(env.PERSONAL_GITHUB_CLIENT_SECRET,owner,target,s)) return null;
  const draft = plan(s.spec,s.title);
  if (!draft || (s.local !== true && draft.fact !== s.fact)) return null;
  return {input,provider,target,title:s.title,origin:'owner',assisted:true,...draft};
}

