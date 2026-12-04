'use strict';

const modes = new Set(['search', 'ranking', 'realtime', 'rising', 'commission', 'budget', 'detail', 'popular', 'rate']);

function parseQuery(input) {
  const { mode = 'search', keyword = '', genre = '', code = '', maxPrice = '', minPrice = '' } = input;
  if (![mode, keyword, genre, code, maxPrice, minPrice].every(value => typeof value === 'string')) return null;
  if (!modes.has(mode) || (genre && !/^\d{1,12}$/.test(genre))) return null;
  const phrase = keyword.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (Buffer.byteLength(phrase) > 128 || /[\p{Cc}\p{Cf}]/u.test(phrase)) return null;
  if (mode === 'detail') return /^[\w-]{1,64}:[\w-]{1,80}$/.test(code) ? { mode, code } : null;
  if (['ranking', 'realtime', 'rising'].includes(mode)) return { mode, genre };
  if (!phrase && !genre) return null;
  if (maxPrice && !/^[1-9]\d{0,8}$/.test(maxPrice)) return null;
  if (minPrice && !/^[1-9]\d{0,8}$/.test(minPrice)) return null;
  if (minPrice && maxPrice && Number(minPrice) > Number(maxPrice)) return null;
  return { mode, keyword: phrase, genre, maxPrice, ...(minPrice ? { minPrice } : {}) };
}

function commission(price, rate) {
  return rate === null ? null : Math.round(Math.min(1000, price * rate / 100));
}

function productText(value) {
  return typeof value === 'string' ? value.normalize('NFKC').toLowerCase().trim() : '';
}

function matchesProductIntent(keyword, { title, category, parents = [] }) {
  const terms = productText(keyword).split(/\s+/u).filter(Boolean);
  const name = productText(title);
  const leaf = productText(category);
  if (!terms.length) return true;

  const dependent = /(?:部品|パーツ|付属品|消耗品|関連用品|周辺機器|メンテナンス用品|アクセサリー)$/u;
  const mixed = /[、・,]|(?:および|及び|と)(?:関連|周辺|付属|部品|アクセサ)/u.test(leaf) &&
    !/^[^、・,]+(?:部品|パーツ|消耗品)[、・,]/u.test(leaf);
  const partCategory = !mixed && dependent.test(leaf);
  const explicitReplacement = /^(?:交換用|補修用|詰め替え用|互換用)/u.test(name);
  const ownCategory = mixed ? '' : leaf;
  const context = parents.map(productText);
  const relation = /^(?:専用|対応|互換|用(?!途)|の(?=.{2}))/u;
  const asTarget = (text, term) => {
    const suffixes = text.split(term).slice(1);
    return suffixes.length > 0 && suffixes.every(suffix => relation.test(suffix));
  };

  // A broad parent can supply context for an explicit replacement, never the
  // identity of the item being sold.
  const namesItem = term => (name.includes(term) && !asTarget(name, term) &&
    (!partCategory || (!leaf.startsWith(term) && !context.some(parent => parent.includes(term))))) ||
    (ownCategory.includes(term) && !asTarget(ownCategory, term) &&
      (!partCategory || !leaf.startsWith(term) || dependent.test(term)));
  if (!terms.every(term => name.includes(term) || ownCategory.includes(term) ||
      (explicitReplacement && context.some(parent => parent.includes(term))))) return false;
  if (partCategory || explicitReplacement) return terms.some(namesItem);

  return terms.some(term => namesItem(term)) &&
    !terms.every(term => asTarget(name, term) || (!name.includes(term) && asTarget(ownCategory, term)));

}

function orderProducts(products, mode) {
  if (mode === 'commission') {
    return products.filter(product => product.estimatedCommission > 0)
      .sort((a, b) => b.estimatedCommission - a.estimatedCommission);
  }
  if (mode === 'popular') return products.filter(product => Number.isFinite(product.reviews))
    .sort((a, b) => b.reviews - a.reviews);
  if (mode === 'rate') return products.filter(product => product.rate > 0).sort((a, b) => b.rate - a.rate);
  if (mode === 'trend' || mode === 'ranking' || mode === 'realtime') return [...products].sort((a, b) => a.rank - b.rank);
  if (mode === 'budget') return [...products].sort((a, b) => a.price - b.price);
  return products;
}

function risingProducts(current, previous) {
  if (!current.updatedAt || !previous?.updatedAt ||
      Date.parse(current.updatedAt) - Date.parse(previous.updatedAt) < 5 * 60 * 1000) return [];
  const ranks = new Map(previous.ranks);
  return current.products.map(product => ({
    ...product,
    rankGain: ranks.has(product.code) ? ranks.get(product.code) - product.rank : 0
  })).filter(product => product.rankGain > 0)
    .sort((a, b) => b.rankGain - a.rankGain || a.rank - b.rank);
}

module.exports = { parseQuery, commission, matchesProductIntent, orderProducts, risingProducts };
