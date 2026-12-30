'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchesProductIntent } = require('../lib/yahoo');
const cases = [
  [
    "加湿器",
    "加湿器 大容量 フィルター付き",
    "超音波式加湿器",
    true
  ],
  [
    "加湿器",
    "交換用カートリッジ",
    "加湿器部品、アクセサリー",
    false
  ],
  [
    "加湿器",
    "加湿器のお掃除タイム",
    "掃除用品",
    false
  ],
  [
    "加湿器",
    "リフィル綿棒",
    "",
    false
  ],
  [
    "加湿器",
    "加湿器本体",
    "加湿器、アクセサリー",
    true
  ],
  [
    "掃除機",
    "交換用紙パック",
    "掃除機部品、アクセサリー",
    false
  ],
  [
    "プリンター",
    "インク",
    "プリンター用インク",
    false
  ],
  [
    "炊飯器",
    "内釜",
    "炊飯器部品",
    false
  ],
  [
    "加湿器 フィルター",
    "交換用フィルター",
    "加湿器部品、アクセサリー",
    true
  ],
  [
    "スマホ ケース",
    "スマホケース",
    "スマホアクセサリー",
    true
  ],
  [
    "電気毛布",
    "電気毛布",
    "電気毛布",
    true
  ],
  [
    "加湿器",
    "超音波式加湿器",
    "超音波式加湿器",
    true
  ]
];
for (const [keyword,name,category,expected] of cases) test('product intent: '+keyword+' / '+name, () => assert.equal(matchesProductIntent({name,genreCategory:{name:category}},keyword),expected));
test('mixed parent does not hide a product',()=>assert.equal(matchesProductIntent({name:'加湿器',genreCategory:{name:'超音波式加湿器'},parentGenreCategories:[{name:'加湿器、アクセサリー'}]},'加湿器'),true));

const crossCategory = [
  ['ソファ', '2人掛けソファ クッション付き', 'ソファ、関連用品', true],
  ['ソファ', 'ソファ用 滑り止めカバー', 'ソファ、関連用品', false],
  ['レディース スニーカー', '軽量スニーカー', 'レディーススニーカー', true],
  ['レディース スニーカー', 'メンズスニーカー', 'メンズスニーカー', false],
  ['コーヒー豆', 'コーヒー豆対応 ミル', '', false],
  ['コーヒー豆', 'コーヒー豆 深煎り ミル付き', '', true],
  ['化粧水', '化粧水用 空ボトル', '', false],
  ['化粧水 詰め替え', '化粧水 詰め替え 200ml', '化粧水', true],
  ['洗濯洗剤', '粉末洗濯洗剤 計量スプーン付き', '', true],
  ['テント', 'テント対応 補修シート', 'テント部品', false],
  ['テント 補修シート', 'テント対応 補修シート', 'テント部品', true],
  ['犬 ベッド', 'ふかふかベッド', '犬用ベッド', true],
  ['ドリル', 'ドリル用 先端ビット', 'ドリル、関連用品', false],
  ['ドリル用 先端ビット', 'ドリル用 先端ビット', 'ドリル、関連用品', true],
  ['テニスラケット', 'テニスラケット ケース付属', 'テニスラケット', true],
  ['テニスラケット', '保護ケース', '', false]
];

for (const [keyword, name, category, expected] of crossCategory) {
  test(`cross-category search: ${keyword} / ${name}`, () => {
    assert.equal(matchesProductIntent({ name, genreCategory: { name: category } }, keyword), expected);
  });
}
