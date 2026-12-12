// Original editorial notes, never marketplace API titles, captions or reviews.
// Maker specifications checked 2026-12-12. Match individual listings, never search text.
const maker = 'https://www.thermos.jp/product/series/jnl-s00.html';
const shops = 'https://store.shopping.yahoo.co.jp/';
const records = [
  [350, '短い外出用に、小さめの水筒を探している方へ。', '短い外出から戻ったら、ほかの食器と一緒に洗えるのが選ぶ理由です。', ['apworld/jnl-s350','w-w-m/jnl-s350','kaden-sakura/jnl-s350-sn-wh']],
  [500, 'お弁当箱を食洗機に入れた後、水筒だけ手洗いしていませんか？', '毎日お弁当を持っていく方に。帰宅後の洗い物を一度にまとめたいときにうれしい仕様です。', ['irodorikukan/jnl504','joylight/m7269614','takuhaibin/m7257332','s-martceleble/thm-jnls500','inskagu-y/p7269614']],
  [600, '通勤用の水筒、500mLでは少し足りないと感じる方へ。', 'あと100mL持って行けて、夜はフタまで食洗機に任せられるのが魅力です。', ['joylight/m7269620','n-chacha/jnl-s600-mlgy']],
  [750, '部活用の水筒、夜に手洗いしていませんか？', '夕食の片付けと一緒に、フタまでまとめて洗いたいご家庭に。', ['w-w-m/jnl-s750','s-martceleble/thm-jnls750','jerico/thm-jnls750']],
  [1000, '長い外出に1Lの水筒を持ち歩く方へ。', '大きなボトルを毎晩手洗いするのが気になるなら、フタまで食洗機に任せられるのは魅力です。', ['livingut/481144','interior-palette/481144']]
];
const index = new Map();
for (const [ml, opening, reason, paths] of records) {
  const title = 'サーモス 真空断熱ケータイマグ JNL-S' + ml;
  const fact = title + '（' + ml + 'mL）は、全パーツを食洗機で洗えます。';
  for (const path of paths) {
    const target = shops + path + '.html';
    index.set(target, Object.freeze({ input:'C', origin:'editorial', provider:'yahoo',
      target, title, maker, fact, opening, reason }));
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
  return [source.opening, source.fact, source.reason].join('\n');
}
export function editorialProducts() {
  return Array.from(index.values(), ({title,target}) => ({title,target}));
}
