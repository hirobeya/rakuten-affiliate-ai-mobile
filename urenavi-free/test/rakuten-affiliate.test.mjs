import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import rakuten from '../lib/rakuten.js';
import { officialLink } from '../personal/ledger.mjs';

const pc = 'https://item.rakuten.co.jp/example-shop/bottle-slug/';
const code = 'example-shop:12345678';
const mobile = 'http://m.rakuten.co.jp/example-shop/i/12345678/';
const aff = (target=pc, m=mobile) => 'https://hb.afl.rakuten.co.jp/hgc/fixture.owner/?pc='+encodeURIComponent(target)+(m===null?'':'&m='+encodeURIComponent(m))+'&rafcid=fixture';
const env = {
  URENAVI_FREE_RAKUTEN_APP_ID:'fixture', URENAVI_FREE_RAKUTEN_ACCESS_KEY:'fixture',
  URENAVI_FREE_RAKUTEN_AFFILIATE_ID:'fixture', URENAVI_FREE_RAKUTEN_ORIGIN:'https://fixture.invalid',
  URENAVI_FREE_APPROVED_AFFILIATE_HASH:createHash('sha256').update('fixture').digest('hex')
};

test('Rakuten API identical itemUrl and affiliateUrl with a numeric mobile item code preserves original link', async () => {
  let calls=0;
  const api=rakuten.createRakuten(env,async()=>{
    calls++;
    return Response.json({items:[{itemName:'水筒',itemCode:code,itemPrice:2500,itemUrl:aff(),affiliateUrl:aff()}]});
  });
  const result=await api.get({mode:'search',keyword:'水筒'});
  assert.equal(calls,1);
  assert.equal(result.products.length,1);
  assert.equal(result.products[0].productUrl,pc);
  assert.equal(result.products[0].affiliateUrl,aff());
});

test('mobile code and shop must exactly match API item identity; no manual bypass',()=>{
  const destination=new URL(pc);
  assert.equal(rakuten.affiliateLink(aff(),destination,code),aff());
  assert.equal(rakuten.affiliateLink(aff(pc,null),destination),aff(pc,null));
  assert.equal(rakuten.affiliateLink(aff(pc,pc),destination),aff(pc,pc));
  for(const m of [mobile.replace('12345678','87654321'),mobile.replace('example-shop','other-shop'),
      mobile.replace('m.rakuten.co.jp','other.example'),mobile+'?x=1',mobile+'#x',
      'http://user@m.rakuten.co.jp/example-shop/i/12345678/']){
    assert.equal(rakuten.affiliateLink(aff(pc,m),destination,code),null,m);
  }
  assert.equal(rakuten.affiliateLink(aff(pc.replace('bottle-slug','other')),destination,code),null);
  assert.equal(rakuten.affiliateLink(aff(),destination,'example-shop:98765432'),null);
  assert.equal(officialLink('rakuten',pc,aff()),null);
  assert.equal(officialLink('rakuten',pc,aff(pc,null)),aff(pc,null));
});

test('server-minted Rakuten link proof binds owner, original item code and exact URL with expiry', async () => {
  const {rakutenLinkProof,verifiedRakutenLink}=await import('../personal/rakuten-link.mjs');
  const e={...env,PERSONAL_FIXTURES:'false',PERSONAL_GITHUB_CLIENT_SECRET:'test-secret'};
  const product={source:'rakuten',productUrl:pc,affiliateUrl:aff(),code};
  const proof=rakutenLinkProof(product,e,'owner',1000);
  assert.ok(proof);
  assert.equal(verifiedRakutenLink(pc,aff(),proof,e,'owner',1001),aff());
  assert.equal(officialLink('rakuten',pc,aff(),e,'wrong-owner',proof),null);
  for(const [target,link,modified,owner,now] of [
    [pc,aff(),proof,'other',1001],[pc,aff(),proof,e.owner,1001],
    [pc,aff(),{...proof,code:'example-shop:87654321'},'owner',1001],
    [pc,aff()+'x',proof,'owner',1001],[pc.replace('bottle-slug','other'),aff(),proof,'owner',1001],
    [pc,aff(),proof,'owner',proof.until],[pc,aff(),{...proof,signature:'a'.repeat(64)},'owner',1001]
  ]) assert.equal(verifiedRakutenLink(target,link,modified,e,owner,now),null);
  const current=rakutenLinkProof(product,e,'owner');
  assert.equal(officialLink('rakuten',pc,aff(),e,'owner',current),aff());
  assert.equal(officialLink('rakuten',pc,aff(),e,'other',current),null);
  assert.equal(rakutenLinkProof(product,{...e,PERSONAL_FIXTURES:'true'},'owner'),null);
});
