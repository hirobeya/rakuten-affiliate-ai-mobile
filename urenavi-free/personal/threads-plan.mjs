// No product API, category rules or external AI. Only a reviewed publication may
// select an editorial topic. The first two messages never assert product facts.
const topics = [
  { key:'maintenance', match:/食洗機|手洗い|洗い物|洗いやす|パッキン|お手入れ|掃除|洗浄/u,
    morning:'買うときは機能や見た目に目が行くけれど、毎日使うものは片付けるときの負担も気になります。\n帰宅後、あと一つだけ洗い物が残っている。そんな小さな手間、積み重なると面倒ですよね。',
    midday:'毎日使う道具を選ぶときは、使う瞬間だけでなく、洗うところまで想像してみる。\n分解する部品の数、洗い方、乾かす場所。手入れが続けられそうか、購入前に確認しておきたいポイントです。' },
  { key:'compatibility', match:/拡張表示|解像度|接続|対応機種|端子|画面|ディスプレイ|モニター/u,
    morning:'机の上で作業していると、資料を探す、別の画面に切り替える、元に戻る。その小さな中断が気になることはありませんか？\n作業環境は、道具を増やす前に普段の流れから見直したいですね。',
    midday:'PC周りの道具を買う前に確認したいこと。\n手持ちの機器で使えるか、必要な接続端子があるか、置き場所や配線に無理がないか。\nスペックだけでなく、自分の環境に合うかを確認してから選びたいですね。' },
  { key:'portability', match:/折りたた|持ち歩|通勤バッグ|携帯|収納時|持ち運/u,
    morning:'出かける前は念のために持っていくものが増えがち。帰りまで出番がなくても、その荷物はずっと持ち歩くことになります。\nバッグの中身、たまには見直してみませんか？',
    midday:'持ち歩く道具は、使うときのサイズだけでなく、しまったときのサイズも確認したいところ。\nいつものバッグの内寸やポケットの幅を測ってから選ぶと、自分の使い方に合うか判断しやすくなります。' },
  { key:'space', match:/外寸|奥行|積み重|クローゼット|収納|置き場所|幅|高さ|直径/u,
    morning:'片付けたはずなのに、いざ使おうとすると取り出すのが面倒。収納は、入るかどうかだけでなく、取り出す動きも大事だと思います。',
    midday:'収納用品を選ぶ前は、置く場所の幅・奥行き・高さを測るだけで終わらせない。\nフタを開ける、引き出す、手を入れる。この動作に必要な余白も確認しておきたいですね。' },
  { key:'handling', match:/針なし|圧着|片手|ストッパー|取り出|開閉|とじ|外す/u,
    morning:'作業の途中で両手を離せないとき、ちょっとした動作に手間取ることがあります。\n使いやすさは、機能の多さよりも普段の動作に合っているかが気になるところです。',
    midday:'道具選びで意外と見落としがちなのが、作業の前後。\n準備する、使う、戻す。その一連の動きを想像すると、必要な機能が見えてくることがあります。' },
  { key:'capacity', match:/容量|mL|リットル|枚入|何枚|入ります/u,
    morning:'大きい方が便利そうに見えても、いつもその量が必要とは限りません。\n日によって使う量や持ち物が変わるなら、普段の一日を思い出して選びたいですね。',
    midday:'容量を比べる前に、実際に一日でどれくらい使うかを考えてみる。\n必要な量を満たすことと、置き場所や持ち運びに無理がないこと。両方を基準にしたいですね。' }
];
const noLink = /https?:|www\.|yahoo\.jp\/|楽天市場|Yahoo!ショッピング|アフィリエイト|購入はこちら/u;
const lengthOK = text => typeof text === 'string' && [...text].length <= 500;
export function threadsPlan(body, approved) {
  if (body.channel !== 'threads' || !approved?.text || !/^PR\n{1,2}\S/u.test(approved.text) || !lengthOK(approved.text) || /https?:\/\/|www\./iu.test(approved.text)) return null;
  const original = approved.original;
  if (typeof original !== 'string') return null;
  const topic = topics.find(({match}) => match.test(original));
  // Do not substitute a generic unrelated marketing message when evidence is insufficient.
  if (!topic || [topic.morning, topic.midday].some(t=>!lengthOK(t) || noLink.test(t))) return null;
  return { topic:topic.key, posts:[
    { slot:'morning', text:topic.morning }, { slot:'midday', text:topic.midday },
    { slot:'evening', text:approved.text }
  ] };
}
