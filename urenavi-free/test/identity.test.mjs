import test from 'node:test';
import assert from 'node:assert/strict';
import {listingIdentity} from '../personal/identity.mjs';
test('listing identity rejects explicit model conflicts without deriving facts',()=>{
 assert.equal(listingIdentity({title:'EPEIOS 電動掃除ブラシ SC001 HM115P'}),'ambiguous');
 assert.equal(listingIdentity({title:'メーカー ABC-123 DEF-456'}),'ambiguous');
 assert.equal(listingIdentity({title:'サーモス JNL-S500 SN-WH JNL-S'}),'identified');
 assert.equal(listingIdentity({title:'収納ラック 高評価'}),'unidentified');
 assert.equal(listingIdentity({title:'ABC-123 交換用部品'}),'ambiguous');
 assert.equal(listingIdentity({title:'ABC-123',lookupCondition:'used'}),'ambiguous');
});
