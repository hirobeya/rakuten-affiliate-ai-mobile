import {catalogDraftProof,catalogDraftSource} from './personal/catalog-draft.mjs';
import {listingIdentity} from './personal/identity.mjs';
import {energySelection,energyCopySource,isEnergyToken,energyStatus} from './personal/energy-catalog.mjs';
import {readHandoff, bridgeOwner} from './personal/bridge.mjs';
import {authorizeBridge, bridgeEnabled, bridgeAccessConfigured, reservedProxyRakuten, checkBridgeAccess, checkBridgeRoundTrip} from './personal/rakuten-proxy.mjs';
import {publicDataAvailable,publicDataLookup,isPublicDataToken,searchPublicData,publicDataCopySource} from './personal/public-data.mjs';
import { webAvailable, webLookup, searchWeb, webCopySource } from './personal/web-facts.mjs';
import { apiCopyAvailable, apiCopyProof } from './personal/api-copy.mjs';
import { candidate, confirmedSource } from './personal/selection.mjs';
import { editorialProducts, independentMatcher, supplierCoverage } from './personal/editorial.mjs';
import { createHash } from 'node:crypto';
import { authenticate, githubConfigured, githubLogin } from './personal/auth.mjs';
import { fixtureCatalog, release, reservedCatalog, resolveCopySource } from './personal/providers.mjs';
import { copyResult } from './personal/copy.mjs';
import { threadsPlan } from './personal/threads-plan.mjs';
import { activeGrant, redisCommand, withReservation, reservationDetails } from './personal/reservation.mjs';
import {webUsage,webQuotaUnit,communicationMessage} from './personal/communication.mjs';
import { ledger, officialLink, yahooReferralSettings } from './personal/ledger.mjs';
import rakuten from './lib/rakuten.js';
import { rakutenLinkProof } from './personal/rakuten-link.mjs';

const privateHeaders = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://item-shopping.c.yimg.jp; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};

const json = (data, status = 200) => Response.json(data, { status, headers: { ...privateHeaders, 'Content-Type': 'application/json; charset=utf-8' } });

async function jsonBody(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json' || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let value = '';
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 16000) {
        await reader.cancel();
        return null;
      }
      value += decoder.decode(part.value, { stream: true });
    }
    const parsed = JSON.parse(value + decoder.decode());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

// Read-only account statistics; never return credentials or database metadata to the client.
export async function personalUsage(env, send = fetch) {
  const key = env.PERSONAL_UPSTASH_API_KEY;
  const email = env.PERSONAL_UPSTASH_EMAIL;
  if (typeof key !== 'string' || !key || typeof email !== 'string' || !/^[^\s:@]+@[^\s:@]+$/.test(email)) return { state: 'configuration_required' };
  let stage = 'configuration';
  let upstreamStatus;
  try {
    const target = new URL(env.URENAVI_FREE_REDIS_URL);
    if (target.protocol !== 'https:' || !/^[a-z0-9-]+\.upstash\.io$/.test(target.hostname) || target.pathname !== '/' || target.search || target.hash || target.username || target.password || target.port) return { state: 'configuration_required' };
    const headers = { Authorization: 'Basic ' + btoa(email + ':' + key), Accept: 'application/json' };
    const get = async path => {
      const response = await send('https://api.upstash.com/v2/redis/' + path, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(5000) });
      upstreamStatus = response.status;
      if (!response.ok) throw new Error('Usage unavailable');
      return response.json();
    };
    stage = 'database_list';
    const databases = await get('databases');
    if (!Array.isArray(databases)) return { state: 'unconfirmed', stage: 'database_list_schema' };
    const matches = databases.filter(db => db.endpoint === target.hostname || db.endpoint === target.hostname.slice(0, -'.upstash.io'.length));
    if (matches.length !== 1) return { state: 'unconfirmed', stage: 'database_match' };
    const db = matches[0];
    if (typeof db.database_id !== 'string' || !/^[a-f0-9-]{36}$/i.test(db.database_id) || db.state !== 'active' || (db.type !== 'free' && db.database_type !== 'free') || (db.type !== undefined && db.type !== 'free') || (db.database_type !== undefined && db.database_type !== 'free') || db.auto_upgrade !== false) return { state: 'plan_unconfirmed' };
    stage = 'database_stats';
    const stats = await get('stats/' + db.database_id);
    const used = stats?.total_monthly_requests;
    const limit = db.db_request_limit;
    if (!Number.isSafeInteger(used) || used < 0 || !Number.isSafeInteger(limit) || limit <= 0) return { state: 'unconfirmed', stage: 'usage_schema' };
    return { state: 'observed', monthlyRequests: used, reportedLimit: limit, observedAt: new Date().toISOString() };
  } catch { return { state: 'unconfirmed', stage, ...(Number.isInteger(upstreamStatus) ? { upstreamStatus } : {}) }; }
}

export function personalWorker({ auth = authenticate, oauthFetch = fetch,
  catalogPolicy = release, providerFetch = fetch, redisFetch = fetch, usageFetch = fetch, bridgeFetch = fetch } = {}) {
  const liveMode = env => env.PERSONAL_FIXTURES !== 'true' &&
    env.URENAVI_FREE_YAHOO_TERMS_CONFIRMED === 'true' &&
    Boolean(env.URENAVI_FREE_YAHOO_APP_ID) && catalogPolicy === release;
  const rakutenLive = env => catalogPolicy === release && rakuten.rakutenLiveConfigured(env);
  const approvedGrant = (provider, env) => {
    if (provider === 'rakuten' && rakutenLive(env)) {
      const start = Math.floor(Date.now() / 60000) * 60;
      return { unit: 'rakuten-personal:' + createHash('sha256').update(env.URENAVI_FREE_RAKUTEN_APP_ID).digest('hex'),
        start, end: start + 60, remaining: 60 };
    }
    if (provider === 'yahoo' && liveMode(env)) {
      const start = Math.floor(Date.now() / 60000) * 60;
      return { unit: 'yahoo-personal-first-probe:' + createHash('sha256').update(env.URENAVI_FREE_YAHOO_APP_ID).digest('hex'),
        start, end: start + 60, remaining: 30 };
    }
    const entry = catalogPolicy[provider];
    return entry?.live === true && activeGrant(entry.grant) ? entry.grant : null;
  };
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      if (url.protocol !== 'https:' || url.origin !== env.PERSONAL_ORIGIN ||
          !/^urenavi-personal\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname)) {
        return json({}, 404);
      }
      if (['/auth/github', '/auth/github/callback', '/auth/logout'].includes(url.pathname)) {
        return githubLogin(request, env, privateHeaders, oauthFetch);
      }
      if(request.method==='GET'&&url.pathname==='/handoff-login.js')return new Response("/* product-type-evidence-v2 */\ntry{const t=location.hash.match(/^#personal-handoff=([\\w-]+\\.[\\w-]+)$/);if(t){sessionStorage.setItem('urenavi-handoff',t[1]);history.replaceState(null,'',location.pathname);}}catch{}",{headers:{...privateHeaders,'Content-Type':'text/javascript; charset=utf-8'}});
      if(url.pathname==='/api/personal-rakuten-verify'&&request.method==='POST'){
        const input=await jsonBody(request);
        return input&&Object.keys(input).length===2&&authorizeBridge(input.body,input.proof,env)?json({verified:true}):json({verified:false},403);
      }
      const owner = await auth(request, env);
      if (!owner) {
        if (request.method === 'GET' && url.pathname === '/' && githubConfigured(env)) {
          return new Response('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ウレナビ</title><script src="/handoff-login.js" defer></script><main><h1>ウレナビ</h1><p><a href="/auth/github">GitHubでログイン</a></p></main></html>',
            { status: 401, headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
        }
        return json({ message: '本人認証が必要です。' }, 401);
      }
      if (url.pathname === '/api/personal-usage') {
        if (request.method !== 'GET') return json({}, 405);
        const result = await personalUsage(env, usageFetch);
        return json(result, result.state === 'observed' ? 200 : 503);
      }
      if (url.pathname === '/api/personal-redis-check') {
        if (request.method === 'GET') {
          return new Response('<!doctype html><html lang="ja"><meta charset="utf-8"><title>予約台帳の確認</title><form method="post"><button>予約台帳を確認</button></form></html>',
            { headers: { ...privateHeaders, 'Referrer-Policy': 'same-origin', 'Content-Type': 'text/html; charset=utf-8' } });
        }
        if (request.method !== 'POST') return json({}, 405);
        if (request.headers.get('Origin') !== url.origin) return json({}, 403);
        const yahooConfigured = Boolean(env.URENAVI_FREE_YAHOO_APP_ID);
        try {
          let redisStatus;
          const command = redisCommand(env.URENAVI_FREE_REDIS_URL, env.URENAVI_FREE_REDIS_TOKEN, async (endpoint, options) => {
            const response = await redisFetch(endpoint, options);
            redisStatus = response.status;
            return response;
          });
          const date = new Date();
          const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
          const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000;
          // A dedicated diagnostic quota and keyspace keep the actual provider reservations untouched.
          const result = await withReservation({ unit: 'redis-check:' + url.origin, start, end, remaining: 1,
            operation: 'reserve-and-settle', command, send: async () => true });
          return json({ yahooConfigured, reservation: result.state, redisStatus }, result.state === 'completed' ? 200 : 503);
        } catch {
          return json({ yahooConfigured, reservation: 'closed' }, 503);
        }
      }
      let body;
      if (request.method === 'POST') {
        if (request.headers.get('Origin') !== url.origin) return json({}, 403);
        body = await jsonBody(request);
        if (!body) return json({}, 400);
      }
      try {
        if (url.pathname === '/api/personal-rakuten-bridge-check' && request.method === 'GET') {
          if(!bridgeEnabled(env,owner))return json({},403);
          const access=await checkBridgeAccess(env,owner,bridgeFetch);
          let reservation={state:'unconfirmed'};
          if(env.URENAVI_FREE_REDIS_URL&&env.URENAVI_FREE_REDIS_TOKEN){
            try{reservation=await reservationDetails('rakuten-personal-bridge:'+owner,redisCommand(env.URENAVI_FREE_REDIS_URL,env.URENAVI_FREE_REDIS_TOKEN,redisFetch));}catch{}
          }
          const roundTrip=access.state==='backend_reached'?await checkBridgeRoundTrip(env,owner,bridgeFetch):{state:'not_checked'};
          return json({access,roundTrip,reservation},roundTrip.state==='round_trip_verified'?200:503);
        }
        if (url.pathname === '/api/personal-status' && request.method === 'GET') {
          return json({ owner, fixture: env.PERSONAL_FIXTURES === 'true', release: { ...release,
              ...(liveMode(env) ? { yahoo: { status: '実検索有効', live: true } } : {}),
              ...(rakutenLive(env) ? { rakuten: { status: '実検索有効', live: true } } : {}) },
            supplierCoverage: supplierCoverage(env), catalogDraft:true,
            apiCopy: apiCopyAvailable(env), webSearch: webAvailable(env), publicData:publicDataAvailable(env), rakutenHandoff: bridgeEnabled(env,owner),
            // Only booleans: the owner can identify missing prerequisites without
            // opening Cloudflare or disclosing credential values/hashes. No calls.
            rakutenReadiness: {
              applicationIdConfigured: Boolean(env.URENAVI_FREE_RAKUTEN_APP_ID),
              accessKeyConfigured: Boolean(env.URENAVI_FREE_RAKUTEN_ACCESS_KEY),
              affiliateIdConfigured: /^[\w.-]+$/.test(env.URENAVI_FREE_RAKUTEN_AFFILIATE_ID ?? ''),
              affiliateOwnerMatched: typeof env.URENAVI_FREE_RAKUTEN_AFFILIATE_ID === 'string' &&
                /^[\w.-]+$/.test(env.URENAVI_FREE_RAKUTEN_AFFILIATE_ID) &&
                createHash('sha256').update(env.URENAVI_FREE_RAKUTEN_AFFILIATE_ID).digest('hex') === env.URENAVI_FREE_APPROVED_AFFILIATE_HASH,
              originMatched: env.URENAVI_FREE_RAKUTEN_ORIGIN === env.PERSONAL_ORIGIN,
              releaseApproved: Boolean(approvedGrant('rakuten', env)),
              reservationConfigured: Boolean(env.URENAVI_FREE_REDIS_URL && env.URENAVI_FREE_REDIS_TOKEN)
            },
            rakutenBridgeServerAuthConfigured: bridgeAccessConfigured(env),
            editorial: env.PERSONAL_FIXTURES === 'false' ? editorialProducts(env) : [],
            yahooLink: Boolean(yahooReferralSettings(env)),
            approvedMedium: yahooReferralSettings(env)
              ? env.PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL : null,
            version: env.WORKER_VERSION?.id ?? null,
            sha: env.WORKER_VERSION?.tag ?? null, evidenceBuild: 'source-independent-evidence-v12', energyCatalog:energyStatus(env), communicationBuild:'separate-communication-v2' });
        }
        if (url.pathname === '/api/personal-handoff' && request.method === 'POST') {
          if (Object.keys(body).length!==1 || owner!==bridgeOwner) return json({},400);
          const product=readHandoff(body.ticket,env,owner);
          if(!product)return json({message:'引継ぎの有効期限または商品先を確認できません。'},400);
          if(listingIdentity(product)==='ambiguous')return json({message:'複数型番・使用条件の曖昧な商品は自動準備できません。'},422);
          const selection=independentMatcher(env,owner)(product,true) ?? energySelection(product,env,owner,Date.now(),true) ?? publicDataLookup(product,env,owner,Date.now(),true) ?? webLookup(product,env,owner,Date.now(),true);
          if(!selection)return json({message:'商品型番を確定できません。別の商品を選んでください。'},422);
          return json({...product,selection});
        }
        if (url.pathname === '/api/personal-public-data-status' && request.method === 'GET') {
          const command=redisCommand(env.URENAVI_FREE_REDIS_URL,env.URENAVI_FREE_REDIS_TOKEN,redisFetch);
          const details=await reservationDetails('wikidata-public-v1',command);
          return json({enabled:publicDataAvailable(env),details,canSend:publicDataAvailable(env)&&details.state==='idle'});
        }
        if (url.pathname === '/api/personal-communication-status' && request.method === 'GET') {
          // Read-only reconciliation is permitted even while the search route
          // is disabled. It cannot clear a pending operation or enable sending.
          const enabled=webAvailable(env);
          if(env.PERSONAL_FIXTURES!=='false'||env.PERSONAL_TAVILY_FREE_CONFIRMED!=='true'||!env.PERSONAL_TAVILY_KEY||!env.URENAVI_FREE_REDIS_URL||!env.URENAVI_FREE_REDIS_TOKEN)return json({state:'closed',reason:'configuration_required',enabled:false,canSend:false},503);
          const command=redisCommand(env.URENAVI_FREE_REDIS_URL,env.URENAVI_FREE_REDIS_TOKEN,redisFetch);
          const details=await reservationDetails(webQuotaUnit(env),command);
          const reservation=details.state;
          const usage=await webUsage(env,providerFetch);
          return json({enabled,reservation,details,usage,canSend:enabled&&reservation==='idle'&&usage.state==='observed'&&usage.remaining>0});
        }
        if (url.pathname === '/api/personal-web-search' && request.method === 'POST') {
          const publicRoute=isPublicDataToken(body.lookup);
          if (!(publicRoute?publicDataAvailable(env):webAvailable(env))) return json({state:'closed'},503);
          const usage = await personalUsage(env,usageFetch);
          if (usage.state !== 'observed' || usage.monthlyRequests >= usage.reportedLimit) return json({state:'closed',reason:'usage_unconfirmed',message:'予約台帳の無料枠を確認できません。'},503);
          const command = redisCommand(env.URENAVI_FREE_REDIS_URL,env.URENAVI_FREE_REDIS_TOKEN,redisFetch);
          // A previous result can be read without new provider traffic. The
          // provider usage observation is necessary only for a new operation.
          const usageCheck=async()=>webUsage(env,providerFetch);
          const result=publicRoute?await searchPublicData({body,env,owner,command,send:providerFetch}):await searchWeb({body,env,owner,command,send:providerFetch,usageCheck});
          return json({...result,...(result.reason?{message:communicationMessage(result.reason)}:{})},result.state==='completed' ? 200 : result.state==='insufficient' ? 422 : 503);
        }
        if (url.pathname === '/api/personal-copy' && request.method === 'POST') {
          const source = body.catalogProof ? catalogDraftSource(body,env,owner) : body.webProof ? (isEnergyToken(body.webProof)?energyCopySource(body,env,owner):isPublicDataToken(body.webProof)?publicDataCopySource(body,env,owner):webCopySource(body,env,owner)) : body.selection ? confirmedSource(body,env,owner) : resolveCopySource(body, env, owner);
          const output = copyResult(body, source);
          const reviewKey = output?.text ? createHash('sha256').update(JSON.stringify([
            owner, source.provider, source.origin, ...(source.grantHash ? [source.grantHash] : []), source.target, source.title, source.fact, ...(source.sources ?? []), body.channel, output.text
          ])).digest('hex') : null;
          const plan = reviewKey ? threadsPlan(body, output) : null;
          if (body.action === 'copy') {
            return reviewKey && body.reviewKey === reviewKey ? json({ text: output.text, plan }) :
              json({ message: '本文・媒体の審査結果を確認してください。' }, 409);
          }
          return output ? json({ ...output, reviewKey, plan }) : json({ message: '許可された入力と媒体を確認してください。' }, 400);
        }
        if (url.pathname === '/api/personal-link' && request.method === 'POST') {
          if (body.source === 'yahoo' && body.channel !== env.PERSONAL_YAHOO_VALUECOMMERCE_CHANNEL) return json({}, 400);
          const link = officialLink(body.source, body.target, body.affiliate, env, owner, body.rakutenLinkProof);
          return link ? json({ link }) : json({ message: '公式リンクの商品先を確認できません。' }, 400);
        }
        if (url.pathname === '/api/personal-ledger') {
          const fixture = env.PERSONAL_FIXTURES === 'true';
          const ledgerOwner = fixture ? owner + ':fixture' : owner;
          const result = await ledger(request, env, ledgerOwner, body, url, { fixtureKeys: fixture });
          return json(result.data, result.status);
        }
        if (url.pathname === '/api/catalog' || url.pathname === '/api/yahoo') {
          if (request.method !== 'GET') return json({}, 405);
          const fixture = env.PERSONAL_FIXTURES === 'true';
          const params = Object.fromEntries(url.searchParams);
          if (Object.keys(params).length !== url.searchParams.size) return json({}, 400);
          const operationId=params.operationId??null;
          if(operationId!==null&&!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId))return json({},400);
          delete params.operationId;
          const hasRedis = Boolean(env.URENAVI_FREE_REDIS_URL && env.URENAVI_FREE_REDIS_TOKEN);
          if (params.mode === 'capabilities') return json({
            rakuten: fixture || Boolean(hasRedis && approvedGrant('rakuten', env)),
            yahoo: fixture || Boolean(hasRedis && approvedGrant('yahoo', env)),
            rising: false,
            ...(bridgeEnabled(env,owner) ? {rakutenHandoff:true,rakutenProxyAvailable:hasRedis&&bridgeAccessConfigured(env)} : {})
          });
          const provider = url.pathname === '/api/catalog' ? 'rakuten' : 'yahoo';
          if (fixture) {
            const data = await fixtureCatalog(provider, params);
            return data ? json(data) : json({ message: '検索条件を確認してください。' }, 400);
          }
          const grant = approvedGrant(provider, env);
          if(provider==='rakuten'&&!grant&&bridgeEnabled(env,owner)){
            if(request.headers.get('Sec-Fetch-Site')!=='same-origin'||!operationId)return json({},403);
            if(!bridgeAccessConfigured(env))return json({message:'楽天検索先のサーバー認証が未設定です。商品APIには送信していません。'},503);
            if(!hasRedis)return json({message:'予約台帳が未設定のため楽天検索は停止中です。'},503);
            const usage=await personalUsage(env,usageFetch);
            if(usage.state!=='observed'||usage.monthlyRequests+2>usage.reportedLimit)return json({message:'予約台帳の無料枠を確認できないため停止しました。'},503);
            const command=redisCommand(env.URENAVI_FREE_REDIS_URL,env.URENAVI_FREE_REDIS_TOKEN,redisFetch);
            const result=await reservedProxyRakuten(params,operationId,env,owner,command,bridgeFetch);
            if(result.status!==200)return json(result.data,result.status);
            const matchIndependent=independentMatcher(env,owner);
            return json({...result.data,products:result.data.products.map(p=>{
              const identityState=listingIdentity(p);
              const {catalogueDraft,...publicProduct}=p;
              const selection=catalogueDraft?.family?catalogueDraft:identityState==='ambiguous'?(catalogueDraft?.listing?catalogueDraft:null):matchIndependent(p,true)??energySelection(p,env,owner,Date.now(),true)??catalogueDraft??publicDataLookup(p,env,owner,Date.now(),true)??webLookup(p,env,owner,Date.now(),true);
              return {...publicProduct,identityState:selection?.family?'family':selection?.listing?'listing':identityState,...(selection?{selection}:{})};
            })});
          }
          if (!grant || !hasRedis) return json({ message: '商品APIの実通信は停止中です。' }, 503);
          if (request.headers.get('Sec-Fetch-Site') !== 'same-origin') return json({}, 403);
          const usage = await personalUsage(env, usageFetch);
          // This observation is a necessary condition, not a reservation of shared capacity.
          // Redis's own quota enforcement and the provider grant remain independent gates.
          if (usage.state !== 'observed' || usage.monthlyRequests >= usage.reportedLimit) {
            return json({ message: '予約台帳の無料枠を確認できないため停止しました。' }, 503);
          }
          const command = redisCommand(env.URENAVI_FREE_REDIS_URL, env.URENAVI_FREE_REDIS_TOKEN, redisFetch);
          const policy = (provider === 'yahoo' && liveMode(env)) || (provider === 'rakuten' && rakutenLive(env))
            ? { [provider]: { live: true } } : catalogPolicy;
          const result = await reservedCatalog(provider, params, env, grant, command, providerFetch, policy, operationId);
          if (result.state === 'completed') {
            const data = result.result;
            if (!Array.isArray(data.products)) return json(data);
            const matchIndependent = independentMatcher(env,owner);
            if (provider === 'rakuten') return json({...data, products:data.products.map(p => {
              const proof=rakutenLinkProof(p,env,owner);
              const identityState=listingIdentity(p);
              const draft=catalogDraftProof(p,p.description,env,owner);
              const selection = draft?.family?draft:identityState==='ambiguous'?(draft?.listing?draft:null):matchIndependent(p) ?? energySelection(p,env,owner) ?? draft ?? publicDataLookup(p,env,owner) ?? webLookup(p,env,owner);
              return {...p,identityState:selection?.family?'family':selection?.listing?'listing':identityState,...(proof ? {rakutenLinkProof:proof} : {affiliateUrl:null}),...(selection ? {selection} : {})};
            })});
            const known = new Set(editorialProducts(env).map(row=>row.target));
            return json({...data, products:data.products.map(p => {
              const {lookupJAN,lookupCondition,...publicProduct} = p;
              const identityState=listingIdentity(p);
              const draft=catalogDraftProof(p,p.description,env,owner);
              if(draft?.family)return {...publicProduct,identityState:'family',selection:draft};
              if(identityState==='ambiguous')return draft?.listing?{...publicProduct,identityState:'listing',selection:draft}:{...publicProduct,identityState};
              const independent = matchIndependent(p) ?? energySelection(p,env,owner);
              const proof = independent ? null : apiCopyProof(publicProduct,env,owner);
              const selection = (known.has(p.productUrl) ? {registered:true} : null) ?? independent ?? (proof ? {api:true,proof} : draft ?? publicDataLookup(p,env,owner) ?? webLookup(p,env,owner) ?? candidate(publicProduct,env,owner));
              return selection ? {...publicProduct,identityState:selection.listing?'listing':identityState,selection} : {...publicProduct,identityState};
            })});
          }
          if (result.state === 'invalid') return json({ message: '検索条件を確認してください。' }, 400);
          return json({reason:result.reason,message:communicationMessage(result.reason)},503);
        }
        if (!['GET', 'HEAD'].includes(request.method) ||
            !['/', '/index.html', '/style.css', '/app.js', '/personal.js', '/personal-state.mjs', '/personal.css'].includes(url.pathname)) return json({}, 404);
        const asset = await env.ASSETS.fetch(request);
        const headers = new Headers(asset.headers);
        for (const [name, value] of Object.entries(privateHeaders)) headers.set(name, value);
        if ((url.pathname === '/' || url.pathname === '/index.html') && asset.ok && request.method === 'GET') {
          const page = (await asset.text())
            .replace('無料・ログイン不要', '本人専用')
            .replace('<body>', '<body data-personal-view="search" data-personal-fixture="' + (env.PERSONAL_FIXTURES === 'true') + '">')
            .replace('<h1 id="heading">', '<button type="button" id="personal-today" disabled>今日の商品をおまかせ選定</button><h1 id="heading">')
            .replace('</header>', '</header><nav id="personal-nav" class="wrap" aria-label="ウレナビの操作" hidden></nav>')
            .replace('</head>', '<link rel="stylesheet" href="/personal.css"><script src="/personal.js" type="module"></script></head>')
            // Personal mode needs one sales-ranking control, not multiple
            // provider-specific ranking buttons. Keep the shared public UI/API.
            .replace('<button type="button" data-mode="ranking" data-provider="rakuten">', '<button type="button" data-mode="ranking" data-provider="rakuten" disabled>')
            .replace('<button type="button" data-mode="realtime" data-provider="rakuten">リアルタイムランキング</button>', '')
            .replace('<button type="button" data-mode="rising" data-provider="rakuten" hidden>急上昇ランキング</button>', '')
            .replace('検索と購入導線の改善のため、表示した商品詳細と購入リンクのクリックを集計します。集計ではIPアドレスから生成した識別子を一時的に使用します。お気に入りはこの端末に保存されます。', 'お気に入りはこの端末に保存されます。')
            .replace('</main>', '<section id="personal-section" class="themes" aria-label="投稿準備"></section><form action="/auth/logout" method="post"><button type="submit">ログアウト</button></form></main>');
          for (const name of ['Content-Length', 'Content-Encoding', 'ETag']) headers.delete(name);
          return new Response(page, { status: asset.status, headers });
        }
        return new Response(asset.body, { status: asset.status, headers });
      } catch {
        return json({ message: '処理結果を確認できません。自動再送は行いません。' }, 503);
      }
    }
  };
}

export default personalWorker();



