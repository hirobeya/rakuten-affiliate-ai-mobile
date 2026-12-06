const cache = new Map();
const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

function decode(segment) {
  if (!/^[\w-]+$/.test(segment)) throw new Error('Invalid JWT segment');
  return Uint8Array.from(atob(segment.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

export async function authenticate(request, env, fetchKeys = fetch, now = Date.now()) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  const issuer = env.PERSONAL_ACCESS_ISSUER;
  if (!token || token.length > 8192 || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer || '') ||
      !env.PERSONAL_ACCESS_AUD || !env.PERSONAL_OWNER_SUB) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const decoder = new TextDecoder();
    const header = JSON.parse(decoder.decode(decode(parts[0])));
    const claims = JSON.parse(decoder.decode(decode(parts[1])));
    const seconds = now / 1000;
    if (header.alg !== 'RS256' || !/^[\w-]{1,128}$/.test(header.kid ?? '') ||
        claims.iss !== issuer || claims.sub !== env.PERSONAL_OWNER_SUB ||
        !Array.isArray(claims.aud) || !claims.aud.includes(env.PERSONAL_ACCESS_AUD) ||
        !Number.isFinite(claims.exp) || claims.exp <= seconds ||
        (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > seconds))) return null;
    let entry = cache.get(issuer);
    if ((!entry || entry.expires <= now || !entry.keys.has(header.kid)) && (!entry || entry.refreshAfter <= now)) {
      const response = await fetchKeys(issuer + '/cdn-cgi/access/certs', {
        redirect: 'error', signal: AbortSignal.timeout(3000)
      });
      if (!response.ok) return null;
      const body = await response.json();
      const keys = new Map();
      for (const jwk of body.keys.slice(0, 8)) {
        if (jwk.kty !== 'RSA' || jwk.alg !== 'RS256' || jwk.use !== 'sig') continue;
        keys.set(jwk.kid, await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']));
      }
      entry = { keys, expires: now + 300000, refreshAfter: now + 15000 };
      cache.set(issuer, entry);
    }
    const key = entry?.expires > now && entry.keys.get(header.kid);
    if (!key) return null;
    const valid = await crypto.subtle.verify(algorithm, key, decode(parts[2]),
      new TextEncoder().encode(parts[0] + '.' + parts[1]));
    return valid ? claims.sub : null;
  } catch {
    return null;
  }
}
