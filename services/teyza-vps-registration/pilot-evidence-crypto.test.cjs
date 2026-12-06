'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {sealNormalizedImage,openEvidence}=require('./pilot-evidence-crypto.cjs');
const c={intakeId:crypto.randomUUID(),assetId:crypto.randomUUID(),contextHash:'a'.repeat(64),kind:'selfie',keyVersion:1};
const key=crypto.randomBytes(32),synthetic=Buffer.concat([Buffer.from([255,216,255]),Buffer.from('synthetic only'),Buffer.from([255,217])]);
test('authenticated private envelopes use unique nonces and reject context mismatch',()=>{
 const a=sealNormalizedImage(synthetic,c,key),b=sealNormalizedImage(synthetic,c,key);
 assert(!a.iv.equals(b.iv));assert(!a.ciphertext.equals(synthetic));assert.deepEqual(openEvidence(a,c,key),synthetic);
 for(const patch of [{intakeId:crypto.randomUUID()},{assetId:crypto.randomUUID()},{contextHash:'b'.repeat(64)},{kind:'shop_front'},{keyVersion:2}])
  assert.throws(()=>openEvidence(a,{...c,...patch},key));
 const changed=Buffer.from(a.ciphertext);changed[0]^=1;
 assert.throws(()=>openEvidence({...a,ciphertext:changed},c,key));
 assert.throws(()=>openEvidence(a,c,crypto.randomBytes(32)));
 assert.throws(()=>sealNormalizedImage(Buffer.from('not image'),c,key));
});
