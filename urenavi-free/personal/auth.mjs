const callback = '/auth/github/callback';
const sessionCookie = '__Host-urenavi-session';
const flowCookie = '__Host-urenavi-oauth';
const ownerId = 53428262;
const owner = 'github:' + ownerId;
const flowLifetime = 600;
const sessionLifetime = 3600;
const encoder = new TextEncoder();
const base64 = data => Buffer.from(data).toString('base64url');
const random = () => base64(crypto.getRandomValues(new Uint8Array(32)));

function cookieValue(request, name) {
  const matches = (request.headers.get('Cookie') ?? '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(name + '='));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : '';
}

function cookie(name, value, age) {
  return name + '=' + value + '; Path=/; Max-Age=' + age + '; Secure; HttpOnly; SameSite=Lax';
}

export function githubConfigured(env) {
  return /^[A-Za-z0-9_]{12,100}$/.test(env.PERSONAL_GITHUB_CLIENT_ID ?? '') &&
    typeof env.PERSONAL_GITHUB_CLIENT_SECRET === 'string' && env.PERSONAL_GITHUB_CLIENT_SECRET.length >= 32;
}

async function key(env, origin, purpose) {
  const secret = await crypto.subtle.importKey('raw', encoder.encode(env.PERSONAL_GITHUB_CLIENT_SECRET),
    'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(origin),
    info: encoder.encode('urenavi-personal:' + env.PERSONAL_GITHUB_CLIENT_ID + ':' + purpose)
  }, secret, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
}

async function seal(env, origin, name, value) {
  const payload = base64(JSON.stringify(value));
  const signature = await crypto.subtle.sign('HMAC', await key(env, origin, name), encoder.encode(payload));
  return payload + '.' + base64(new Uint8Array(signature));
}

async function unseal(request, env, name, now, lifetime) {
  const value = cookieValue(request, name);
  if (!/^[A-Za-z0-9_-]{1,1500}\.[A-Za-z0-9_-]{43}$/.test(value)) return null;
  try {
    const [payload, signature] = value.split('.');
    const valid = await crypto.subtle.verify('HMAC', await key(env, new URL(request.url).origin, name),
      Buffer.from(signature, 'base64url'), encoder.encode(payload));
    if (!valid) return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isInteger(claims.exp) && claims.exp > now && claims.exp <= now + lifetime ? claims : null;
  } catch {
    return null;
  }
}

export async function authenticate(request, env, now = Math.floor(Date.now() / 1000)) {
  if (!githubConfigured(env)) return null;
  const session = await unseal(request, env, sessionCookie, now, sessionLifetime);
  return session?.owner === owner ? owner : null;
}

export async function githubLogin(request, env, privateHeaders, send = fetch, now = Math.floor(Date.now() / 1000)) {
  const url = new URL(request.url);
  const headers = new Headers(privateHeaders);
  const fail = (status, message) => {
    headers.set('Content-Type', 'application/json; charset=utf-8');
    return Response.json({ message }, { status, headers });
  };
  const redirect = location => {
    headers.set('Location', location);
    return new Response(null, { status: 303, headers });
  };
  if (url.pathname === '/auth/logout') {
    if (request.method !== 'POST') return fail(405, 'POSTが必要です。');
    if (request.headers.get('Origin') !== url.origin) return fail(403, 'ログアウトを確認できません。');
    headers.append('Set-Cookie', cookie(sessionCookie, '', 0));
    headers.append('Set-Cookie', cookie(flowCookie, '', 0));
    return redirect('/');
  }
  if (request.method !== 'GET') return fail(405, 'GETが必要です。');
  if (!githubConfigured(env)) return fail(503, 'GitHub本人認証の準備中です。');
  const redirectUri = url.origin + callback;
  if (url.pathname === '/auth/github') {
    const state = random(), verifier = random();
    const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
    const authorize = new URL('https://github.com/login/oauth/authorize');
    authorize.search = new URLSearchParams({ client_id: env.PERSONAL_GITHUB_CLIENT_ID, redirect_uri: redirectUri,
      scope: '', state, code_challenge: challenge, code_challenge_method: 'S256', allow_signup: 'false' });
    headers.append('Set-Cookie', cookie(flowCookie,
      await seal(env, url.origin, flowCookie, { state, verifier, exp: now + flowLifetime }), flowLifetime));
    return redirect(authorize.href);
  }

  headers.append('Set-Cookie', cookie(flowCookie, '', 0));
  const flow = await unseal(request, env, flowCookie, now, flowLifetime);
  const code = url.searchParams.get('code');
  if (!flow || url.searchParams.getAll('state').length !== 1 || url.searchParams.get('state') !== flow.state ||
      url.searchParams.getAll('code').length !== 1 || !/^[A-Za-z0-9_-]{8,256}$/.test(code ?? '') || url.searchParams.has('error')) {
    return fail(400, 'ログインを確認できません。トップからやり直してください。');
  }
  let failure = 'GitHubとのトークン交換で通信に失敗しました。';
  try {
    const exchange = await send('https://github.com/login/oauth/access_token', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: env.PERSONAL_GITHUB_CLIENT_ID, client_secret: env.PERSONAL_GITHUB_CLIENT_SECRET,
        code, redirect_uri: redirectUri, code_verifier: flow.verifier })
    });
    // A rejected exchange is never retried and can never create a session.
    // Inspect only allowlisted OAuth error codes, not upstream error text or secrets.
    if (exchange.status === 429) return fail(503, 'GitHubの認証通信が制限されています（HTTP 429）。自動再試行は行いません。');
    failure = 'GitHubのトークン応答を読み取れませんでした。';
    let token;
    if (exchange.ok) {
      token = await exchange.json();
    } else if (exchange.status >= 400 && exchange.status < 500 &&
        exchange.headers.get('Content-Type')?.toLowerCase().includes('application/json')) {
      try { token = await exchange.json(); } catch { /* report the status only */ }
    }
    if (token?.error === 'incorrect_client_credentials') {
      return fail(503, 'GitHubがアプリの認証情報を拒否しました。個人専用WorkerのClient IDとClient Secretの組み合わせを確認してください。');
    }
    if (token?.error === 'bad_verification_code') {
      return fail(400, 'GitHubの認証コードが無効です。ウレナビのトップからログインし直してください。');
    }
    if (token?.error === 'redirect_uri_mismatch') {
      return fail(503, 'GitHubに登録されたOAuthコールバックURLがウレナビと一致しません。');
    }
    if (!exchange.ok) return fail(502, 'GitHubとのトークン交換が拒否されました（HTTP ' + exchange.status + '）。自動再試行は行いません。');
    if (token?.token_type !== 'bearer' || token.scope !== '' ||
        !/^[A-Za-z0-9_]{16,256}$/.test(token.access_token ?? '')) return fail(403, 'GitHubの認証を確認できません。');
    failure = 'GitHubの本人情報取得で通信に失敗しました。';
    const identity = await send('https://api.github.com/user', {
      redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token.access_token, 'User-Agent': 'urenavi-personal' }
    });
    if (!identity.ok) return fail(502, 'GitHubの本人情報を確認できません。');
    failure = 'GitHubの本人情報の応答を読み取れませんでした。';
    if ((await identity.json()).id !== ownerId) return fail(403, 'ウレナビを使えるのは登録済みの本人のみです。');
    failure = 'ウレナビのログインセッションを作成できませんでした。';
    headers.append('Set-Cookie', cookie(sessionCookie,
      await seal(env, url.origin, sessionCookie, { owner, exp: now + sessionLifetime }), sessionLifetime));
    return redirect('/');
  } catch {
    return fail(503, failure);
  }
}
