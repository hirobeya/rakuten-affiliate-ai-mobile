'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseQuery } = require('../lib/catalog');
const { parseYahooQuery } = require('../lib/yahoo');
for (const parse of [parseQuery, parseYahooQuery]) {
  test('price range: optional bounds, equality, invalid and reversed values', () => {
    const q = { keyword: '加湿器' };
    assert.equal(parse({...q,minPrice:'1000',maxPrice:'5000'}).minPrice,'1000');
    assert.equal(parse({...q,minPrice:'1000'}).minPrice,'1000');
    assert.equal(parse({...q,maxPrice:'5000'}).maxPrice,'5000');
    assert.ok(parse({...q,minPrice:'1000',maxPrice:'1000'}));
    assert.ok(parse({...q,minPrice:'',maxPrice:''}));
    assert.equal(parse({...q,minPrice:'5000',maxPrice:'1000'}),null);
    assert.equal(parse({...q,minPrice:'0'}),null);
    assert.equal(parse({...q,minPrice:'1.5'}),null);
    assert.equal(parse({...q,minPrice:'1000000000'}),null);
  });
}
