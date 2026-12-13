// Original editorial notes, never marketplace API titles, captions or reviews.
// Maker specifications checked 2026-12-13. Match individual listings, never search text.
const maker = 'https://www.thermos.jp/product/series/jnl-s00.html';
const shops = 'https://store.shopping.yahoo.co.jp/';
const records = [
  [350, '近所を散歩するだけなら、500mLもいらない。', 'そんな日に持ち歩きたいのが、この350mL。帰ったら、朝使ったマグカップと一緒に食洗機へ。', ['apworld/jnl-s350','w-w-m/jnl-s350','kaden-sakura/jnl-s350-sn-wh']],
  [500, 'お弁当箱は食洗機に入れるのに、\n水筒だけ手洗いするの、地味に面倒じゃないですか？', '仕事から帰ってきて、水筒のためだけに\nボトル用のスポンジを出さずに済む。\n毎日のことだから、この差は大きい。', ['irodorikukan/jnl504','joylight/m7269614','takuhaibin/m7257332','s-martceleble/thm-jnls500','inskagu-y/p7269614']],
  [600, '職場で夕方になると、500mLのお茶があと少し足りない。', 'そんなときにちょうどいいのが、あと100mL入るこのサイズ。帰宅後はお弁当箱と一緒に洗えます。', ['joylight/m7269620','n-chacha/jnl-s600-mlgy']],
  [750, '明日も部活で使う水筒、夜になってから出てくることありませんか？', '夕食のお皿と一緒に洗えるから、夜のうちに明日の部活の準備も進みます。', ['w-w-m/jnl-s750','s-martceleble/thm-jnls750','jerico/thm-jnls750']],
  [1000, '大きな水筒を洗うたびに、長いブラシを取り出していませんか？', 'たっぷりお茶を持って出かけた日も、帰ったらボトルごと食洗機におまかせ。', ['livingut/481144','interior-palette/481144']]
];
const index = new Map();
for (const [ml, opening, reason, paths] of records) {
  const title = 'サーモス 真空断熱ケータイマグ JNL-S' + ml;
  const identity = title + '（' + ml + 'mL）';
  const feature = 'サーモスのこの水筒、\n本体もフタもパッキンも、全部食洗機OK。';
  const fact = identity + '。' + feature;
  for (const path of paths) {
    const target = shops + path + '.html';
    index.set(target, Object.freeze({ input:'C', origin:'editorial', provider:'yahoo',
      target, title, maker, fact, identity, feature, opening, reason }));
  }
}
export function editorialSource(body, env) {
  if (env.PERSONAL_FIXTURES !== 'false' || body.provider !== 'yahoo' ||
      !['threads','instagram'].includes(body.channel) ||
      Object.keys(body).some(k => !['input','provider','target','channel','edited','action','reviewKey'].includes(k))) return null;
  return index.get(body.target) ?? null;
}
export function editorialDraft(source) {
  if (index.get(source.target) !== source) return null;
  return [source.opening, source.feature, source.reason, source.identity].join('\n\n');
}
export function editorialProducts() {
  return Array.from(index.values(), ({title,target}) => ({title,target}));
}
