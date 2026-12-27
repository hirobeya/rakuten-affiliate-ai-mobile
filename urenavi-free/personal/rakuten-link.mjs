import { createHmac, timingSafeEqual } from 'node:crypto';
import rakuten from '../lib/rakuten.js';

const ttl = 15 * 60 * 1000;
function signature(env, owner, target, link, code, until) {
  return createHmac('sha256', env.PERSONAL_GITHUB_CLIENT_SECRET)
    .update(JSON.stringify(['rakuten-link-v1', owner, target, link, code, until])).digest('hex');
}
function enabled(env, owner) {
  return env.PERSONAL_FIXTURES === 'false' && Boolean(owner && env.PERSONAL_GITHUB_CLIENT_SECRET);
}
function matches(target, link, code) {
  try { return typeof target === 'string' && typeof link === 'string' && typeof code === 'string' &&
    rakuten.affiliateLink(link, new URL(target), code) === link; } catch { return false; }
}

// Mint only after a reserved, successful API response, never from a client request.
export function rakutenLinkProof(product, env, owner, now = Date.now()) {
  if (!enabled(env, owner) || product?.source !== 'rakuten' ||
      !matches(product.productUrl, product.affiliateUrl, product.code)) return null;
  const until = now + ttl;
  return { code:product.code, until, signature:signature(env,owner,product.productUrl,product.affiliateUrl,product.code,until) };
}

export function verifiedRakutenLink(target, link, proof, env, owner, now = Date.now()) {
  if (!enabled(env, owner) || !proof || typeof proof !== 'object' ||
      !Number.isSafeInteger(proof.until) || proof.until <= now || proof.until > now + ttl ||
      typeof proof.signature !== 'string' || !/^[a-f0-9]{64}$/.test(proof.signature) || !matches(target, link, proof.code)) return null;
  const expected = signature(env,owner,target,link,proof.code,proof.until);
  return timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(proof.signature,'hex')) ? link : null;
}
