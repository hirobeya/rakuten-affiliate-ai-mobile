import {validGTIN} from './feed.mjs';

// Listing identity is a screening signal, not a source of product facts.
// Never infer specifications from the marketplace title or a model token.
export function listingIdentity(product) {
  const title = typeof product?.title === 'string' ? product.title.normalize('NFKC').toUpperCase() : '';
  if (!title.trim()) return 'unidentified';
  if ((product.lookupCondition != null && product.lookupCondition !== 'new') ||
      /中古|ジャンク|展示品|アウトレット|レンタル|未使用品|互換|交換用|対応機種|専用ケース|部品のみ|いずれか|選べる/u.test(title)) return 'ambiguous';
  const tokens = [...new Set((title.match(/(?<![A-Z0-9-])(?:[A-Z]{1,8}-[A-Z0-9]{2,20}(?:-[A-Z0-9]{1,8})?|[A-Z]{1,8}\d{2,8}[A-Z]{0,3})(?![A-Z0-9-])/gu) ?? [])
    .filter(token => /\d/.test(token)))];
  if (tokens.length > 1) return 'ambiguous';
  if (tokens.length === 1 || validGTIN(product.lookupJAN)) return 'identified';
  return 'unidentified';
}
