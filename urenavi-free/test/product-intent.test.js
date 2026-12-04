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
