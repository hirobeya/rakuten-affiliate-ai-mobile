import { createHash } from 'node:crypto';
// The approved PR is the sole input. Editorial facets describe decisions and
// usage situations, not products or brands. The first two posts make no
// assertion about the listed product, and never borrow its sales language.
const facets = [
  {key:'rice-cooker',match:/最大炊飯容量 [\d.]+L/u,
    morning:'朝食とお弁当のごはんを一度に炊く日もあれば、夕食だけのために炊く日もありますね。いつも一度に何合炊いているか、振り返ってみませんか？',
    midday:'炊飯器を比べるときは、最大炊飯容量だけでなく普段の炊飯量や使いたい機能を確認。年間消費電力量も選ぶ基準の一つに。'},
  {key:'microwave',match:/総庫内容量 [\d.]+L/u,
    morning:'忙しい日の食事、作り置きを一皿温めるだけでも助かりますよね。普段どんな容器を使っているか、意外と気にしていないかもしれません。',
    midday:'電子レンジを選ぶ前に、よく使うお皿の幅と高さを測ってみる。庫内容量だけでなく、庫内寸法や設置スペースも確認したいですね。'},
  {key:'refrigerator',match:/定格内容積 [\d.]+L/u,
    morning:'週末にまとめ買いする日と、少しずつ買い足す日。食材のしまい方も変わりますよね。冷蔵室と冷凍室、いつもどちらがいっぱいになりますか？',
    midday:'冷蔵庫を比べるなら、全体の容量と冷蔵室・冷凍室の内訳を確認。買い物の頻度や保存したい食材に合わせて考えてみたいところです。'},

  {key:'precision',match:/計量単位[\d.]+g/u,
    morning:'料理の途中で材料を少しずつ足すとき、どのくらい入れたか分かりにくいことがありますね。レシピによって必要な計量の細かさも違います。',
    midday:'キッチンスケールを比べるなら、計量単位と計量できる範囲を確認。普段使う容器の重さも含めて選びたいですね。'},
  {key:'brightness',match:/明るさを(?:\d+段階で)?調整できる/u,
    morning:'朝と夜では、机で読み書きするときに欲しい明るさも変わりますよね。普段どの時間帯に何をするか考えて照明を選びたいところです。',
    midday:'デスクライトを比べるときは、明るさの調整方法と照らす範囲を確認。机の広さや置き場所も合わせて考えると選びやすくなります。'},
  {key:'motion',match:/毎分\d+回|反復回転|往復運動|振動/u,
    morning:'電動の掃除道具を選ぶとき、力の強さだけでなく、普段どこを掃除したいかも大事ですよね。細かい場所と広い面では、使う道具が違ってきます。',
    midday:'電動ブラシを比較するときは、動き方、使える面、交換部品の種類を確認。掃除したい場所に合わせて選ぶと、候補を絞りやすくなります。'},
  {key:'attachments',match:/ブラシ\d+種類|パッド\d+種類/u,
    morning:'掃除する場所が変わると、使いたいブラシやパッドも変わりますよね。道具を選ぶ前に、普段どこを掃除することが多いか考えてみたいところです。',
    midday:'掃除用品の付属部品を比べるなら、種類の数だけでなく、使用できる面や交換方法も確認。必要な部品がそろっているかを見て選びたいですね。'},
  { key:'visibility', match:/左右(?:どちら側)?から(?:でも)?(?:水量|残量|温度|充電残量)を確認できる/u,
    morning:'毎日使う道具は、残りの量や状態を確かめたいときに、表示を見る方向も気になりますね。',
    midday:'置き場所を決める前に、表示をどこから確認するかも考えておく。いつもの作業の動きに合わせると、使い方をイメージしやすくなります。' },
  { key:'adjustment', match:/(?:高さ|角度|高さと角度|角度と高さ)を調整できる/u,
    morning:'同じ道具でも、座って使うときと立って使うときでは、使いやすい位置が変わることがありますね。',
    midday:'高さや角度を調整できる道具を選ぶなら、調整範囲や固定方法も確認。普段使う場所や姿勢と合わせて考えたいところです。' },
  { key:'folding', match:/折りたたんで収納できる/u,
    morning:'使う時間は短くても、道具を置いておく時間は長いもの。使わないときの置き場所まで考えて選びたいですね。',
    midday:'折りたためる道具なら、広げたときとしまったときの両方の寸法を確認。収納する場所に余裕があるかも測っておくと判断しやすくなります。' },
  { key:'detachment', match:/(?:ふた|カバー|取っ手|仕切り|トレー)を取り外せる/u,
    morning:'道具を選ぶときは、使う動作だけでなく、必要な部品を外す場面も考えておきたいですね。',
    midday:'取り外せる部品がある場合は、外す手順と戻す手順、外した部品の置き場所まで確認しておくと使い方をイメージしやすくなります。' },
  { key:'weight', match:/の重量は|の重さは|本体重量/u,
    morning:'毎日使う道具は、機能だけでなく重さも気になるところ。今使っているものが何グラムか、意外と知らないこともありますよね。',
    midday:'重さを比べるときは、付属品込みか本体だけかも確認。使用時の状態で比較すると、数字の違いを理解しやすくなります。' },
  { key:'dimensions', match:/の外寸は|本体外寸/u,
    morning:'新しい道具が届いてから、置こうと思っていた場所に入らないと困りますよね。買う前に、使う場所を測る習慣をつけたいところです。',
    midday:'幅・奥行き・高さの3つを測り、必要な余白も考えておく。数字だけで見るより、使う場所の寸法と並べて比べると判断しやすくなります。' },
  { key:'maintenance', match:/食洗機|手洗い|洗い物|洗いやす|パッキン|お手入れ|掃除|洗浄/u,
    variants:[
      {when:/お弁当|帰宅|仕事から帰/u,
        morning:'帰宅して、お弁当箱と水筒を片付けるところまでが一日の家事。疲れている日ほど、最後に残った洗い物が気になります。毎晩の片付けで、何がいちばん面倒ですか？',
        midday:'水筒を選ぶとき、食洗機対応の表示だけで判断せず、本体・フタ・パッキンのどこまで洗えるのかを確認しておきたいですね。毎日使う道具ほど、後片付けの手順も選ぶ基準に。'},
      {when:/部活|夕食/u,
        morning:'夕食の片付けが終わったあとに、家族の水筒が出てくることってありませんか？洗い物をもう一度始める小さな負担。毎日のことだから気になります。',
        midday:'水筒の洗い方を確認するときは、本体だけでなくフタやパッキンもチェック。食洗機を使うなら、入る大きさかどうかも購入前に測っておきたいところです。'},
      {when:/パッキンが一体|つけ忘れ/u,
        morning:'朝の支度中、昨日洗った小さな部品が見当たらない。出かける時間が迫っているときほど困りますよね。毎日洗うものは、しまうまでの手順もシンプルにしたいところ。',
        midday:'水筒の手入れは、洗う、乾かす、組み立てるまでが一連の作業。フタの分解方法やパッキンの数を確認しておくと、自分にとって続けやすいか考えやすくなります。'},
      {when:/散歩|マグカップ/u,
        morning:'散歩に飲み物を持っていくとき、帰宅後に洗って片付けるところまで考えたくなることがあります。気軽な外出ほど、準備も後片付けも手軽にしたいですね。',
        midday:'毎日持ち歩く飲み物の容器は、使う量と洗い方をセットで考えてみる。分解して洗う部分や乾かす場所まで確認すると、自分の暮らしに合うか判断しやすくなります。'}
    ],
    morning:'毎日使う道具、使い終わったあとに洗うものが多いと少し気が重くなることがあります。機能や見た目だけでなく、片付けの手順も気にして選びたいですね。',
    midday:'洗える範囲、分解する部品の数、乾かす場所。毎日使うものを選ぶときは、手入れの手順まで確認しておくと、自分に合うか考えやすくなります。' },
  { key:'handling', match:/スキャン|圧着|とじ部|コピー用紙|針なし|針を使わず/u,
    morning:'会議の資料はまとめておきたいけれど、あとで必要なページだけ抜き出したいこともあります。紙の整理は、とじるときより使い終わったあとのことを考えるのが大切かもしれません。',
    midday:'紙の資料を整理する前に、保管用か、あとでスキャンする用かを分けてみる。後から1枚ずつ扱う資料なら、とじた紙の外し方や一度にまとめられる枚数も確認しておきたいですね。' },
  { key:'handling', match:/片手|両手|ストッパー/u,
    morning:'料理や作業の途中で片方の手がふさがっているとき、もう片方の手で道具を取る場面があります。そこで手が止まらないよう、道具の置き方から考えてみたいですね。',
    midday:'よく使う道具は、取るときだけでなく戻すときの動作も確認。片手で操作する場面があるなら、手が届く位置や支えが必要かも、実際の使い方に合わせて考えたいところです。' },
  { key:'compatibility', match:/拡張表示|解像度|接続|対応機種|端子|画面|ディスプレイ|モニター/u,
    variants:[{when:/会議|資料/u,
      morning:'オンライン会議中に資料を探して、会議画面と行ったり来たり。話を聞きながら別の作業をするのは意外と忙しいですよね。まず普段どこで画面を切り替えているか、見直してみませんか？',
      midday:'会議と資料を同時に表示したいなら、まず手持ちのPCが拡張表示に対応しているか確認。画面の大きさだけでなく、接続端子や机の奥行きも合わせて考えたいところです。'}],
    morning:'作業の途中で何度も画面を切り替えていると、どこまで進めたか分からなくなることがあります。道具を増やす前に、普段の作業の流れを見直したいですね。',
    midday:'PC周りの道具は、手持ちの機器との接続、必要な端子、置き場所と配線を確認してから。機能や数値だけでなく自分の作業環境に合うか考えて選びたいところです。' },
  { key:'portability', match:/折りたた|持ち歩|通勤バッグ|携帯|収納時|持ち運/u,
    variants:[{when:/傘|雨/u,morning:'朝は晴れていても帰りの天気が気になる日。念のために傘を持っていくだけでも、バッグの中の余裕が変わりますよね。',midday:'折りたたんだ長さと重さ、開いたときの大きさ。雨具を持ち歩くなら、普段のバッグの内寸と合わせて確認しておきたいですね。'}],
    morning:'出かける前のバッグ、必要なものを入れていくと意外といっぱいになります。使う時間だけでなく、持ち歩く時間も考えて荷物を選びたいですね。',
    midday:'持ち歩くものを選ぶときは、使用時だけでなく収納時のサイズや重さも確認。いつものバッグの内寸とポケットの幅を測ってから考えたいですね。' },
  { key:'space', match:/外寸|奥行|積み重|クローゼット|収納|置き場所|幅|高さ|直径/u,
    morning:'片付けたはずなのに、いざ使おうとすると取り出すのが面倒。収納は、入るかどうかだけでなく、取り出す動きも大事ですよね。',
    midday:'収納用品を選ぶ前は、置く場所の幅・奥行き・高さを測るだけで終わらせない。フタを開ける、引き出す、手を入れる。この動作に必要な余白も確認したいですね。' },
  {key:'material',match:/材質/u,
    morning:'同じような形の道具でも、触った感じや素材が違うと好みが分かれますね。今使っているものの材質を確かめてみたいところです。',
    midday:'素材を比べるときは、見た目だけでなく、使用場所と手入れの条件を確認。素材名だけで性能まで判断しないようにしたいですね。'},
  {key:'power',match:/消費電力/u,
    morning:'電気を使う道具を選ぶとき、一日にどのくらい使うか意外と考えていないことがありますね。',
    midday:'電気製品を比較するなら、定格消費電力と使う時間を確認。電源や設置場所の条件も事前に確認しておきたいですね。'},
  {key:'count',match:/入数/u,
    morning:'まとめて買ったものを使い切れずに残してしまうことがありますね。普段どれくらい必要か、一度数えてみませんか。',
    midday:'セット品を比べるときは、入数と必要な個数を確認。余った分をどこに保管するかも考えると判断しやすくなります。'},
  {key:'open-spec',match:/仕様項目/u,
    morning:'似た商品を比べるとき、どの数値を優先するか迷うことがありますね。毎日どんな場面で使うのか、先に考えておきたいところです。',
    midday:'仕様の数値を比べるなら、単位と測定条件もそろえて確認。普段使っているものの数値を基準にすると自分の用途を整理できます。'},
  { key:'capacity', match:/容量|mL|リットル|枚入|何枚|入ります/u,
    variants:[{when:/電気ケトル|電気ポット/u,
      morning:'朝のコーヒーやお茶を淹れるとき、必要な分だけお湯を用意できるといいですよね。いつも何杯分を沸かしているか、意外と意識していないかもしれません。',
      midday:'ケトルを選ぶ前に、普段使うカップの容量と一度に淹れる杯数を確認。必要な湯量と置き場所の両方から考えると、容量を選ぶ基準になります。'},
      {when:/水筒|真空断熱ボトル|ステンレスボトル|マグボトル/u,
      morning:'出かける前に飲み物を用意しても、帰るころに余っていることもありますよね。普段の外出時間に合わせて水筒の容量を考えてみたいところです。',
      midday:'水筒を選ぶときは、外出先で飲み物を補充できるか、普段の荷物に収まるかを確認。いつもの使い方に合わせて容量と持ち運びやすさを比べたいですね。'}],
    morning:'大きい方が便利そうに見えても、いつもその量が必要とは限りません。普段の一日でどれくらい使うのか、実際の持ち物や使い方を振り返ってみたいですね。',
    midday:'容量を比べる前に一日でどれくらい使うかを考えてみる。必要な量を満たすことと、置き場所や持ち運びに無理がないこと。両方を基準にしたいところです。' }
];
const noLink = /https?:|www\.|yahoo\.jp\/|楽天市場|Yahoo!ショッピング|アフィリエイト|購入はこちら|(?:^|\s)PR(?:\s|$)/iu;
const risk = /使ってみた|愛用|買ってよかった|実際に使|完治|治る|絶対|最安|必ず|100%|安全|効果|予防|保証/u;
const lengthOK = text => typeof text === 'string' && [...text].length <= 500;
const actionable = /^(?<action>[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、・]{3,36}(?:調整|収納|保管|設置|充電|固定|整理|持ち運び|取り外し|取り出し|開閉|交換|移動))(?:できます|できる)$/u;

// For a new facet, turn a reviewed explicit use into a neutral selection
// question. Do not infer a use from a product name, a number or mere adjacency.
function relationFallback(original, title) {
  const sentences = original.split(/[。\n！？]/u);
  for (const sentence of sentences) {
    const causal = sentence.match(/(?:ことで|によって|により|ので)[、，]?(?<benefit>[^。]{6,50})$/u);
    const action = causal?.groups.benefit.match(actionable)?.groups.action;
    if (!action || risk.test(action) || noLink.test(action) || /これ|この|その|本品|商品|メーカー|専用|だけ|すべて|全て|簡単|自由|楽に|すぐ|いつでも|より|誰でも/u.test(action) ||
        (title && (action.includes(title) || title.includes(action)))) continue;
    return {key:'explicit-use',
      morning:'道具を使うとき、機能の多さよりも普段の作業で何をしたいかが大切ですよね。'+action+'できるかどうかも、自分の使い方に合わせて考えてみたいところです。',
      midday:action+'する場面があるなら、対応する条件や使う場所を購入前に確認。手持ちのものと一緒に使う場合は、組み合わせに無理がないかも確認しておきたいですね。'};
  }
  return null;
}
export function threadsPlan(body, approved) {
  if (body.channel !== 'threads' || !approved?.text || !/^PR\n{1,2}\S/u.test(approved.text) || !lengthOK(approved.text) || /https?:\/\/|www\./iu.test(approved.text)) return null;
  const original = approved.original;
  if (typeof original !== 'string') return null;
  // A verified distinctive maintenance feature takes precedence over incidental
  // measurements in the same PR, so the editorial posts support the main reason.
  const maintenance = /食洗機対応|食器洗い乾燥機に対応|パッキンが一体/u.test(approved.evidence??'') ? facets.find(f=>f.key==='maintenance' && f.match.test(original)) : null;
  const topic = maintenance ?? facets.find(({match}) => match.test(original)) ?? relationFallback(original,approved.title);
  if (!topic) return null;
  const variant = topic.variants?.find(({when})=>when.test(original)) ?? topic;
  const texts = [variant.morning.trim(),variant.midday.trim()];
  if (texts.some(t=>!lengthOK(t) || noLink.test(t) || risk.test(t)) || texts[0]===texts[1]) return null;
  return { topic:topic.key, posts:[
    { slot:'morning', text:texts[0], editorialKey:createHash('sha256').update(texts[0]).digest('hex') },
    { slot:'midday', text:texts[1], editorialKey:createHash('sha256').update(texts[1]).digest('hex') },
    { slot:'evening', text:approved.text }
  ] };
}

