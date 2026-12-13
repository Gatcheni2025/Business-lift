'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {issueQuote,acceptQuote,TTL_MS}=require('./courier-quote-policy.cjs');
const key=Buffer.alloc(32,7),now=1797150000000;
const context={registrationId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',shopperUid:'fixture-shopper',fulfilmentFingerprint:'a'.repeat(64),merchandiseCents:25000};
const rate={serviceCode:'ECO',deliveryFeeCents:14113,currency:'ZAR'};
test('live example: exact fee, zero commission and separate seller allocation',()=>{
 const result=acceptQuote(key,issueQuote(key,context,rate,now),context,rate,now+1);
 assert.equal(result.totalCents,39113);assert.equal(result.deliveryFeeCents,14113);
 assert.equal(result.platformCents,14113);assert.equal(result.sellerGrossCents,25000);assert.equal(result.commissionCents,0);
});
test('expired quote, different buyer, changed parcel, changed price or changed tariff require re-quote',()=>{
 const q=issueQuote(key,context,rate,now);
 assert.throws(()=>acceptQuote(key,q,context,rate,now+TTL_MS));
 for(const c of [{...context,shopperUid:'different'},{...context,fulfilmentFingerprint:'b'.repeat(64)},{...context,merchandiseCents:26000}])
  assert.throws(()=>acceptQuote(key,q,c,rate,now+1));
 assert.throws(()=>acceptQuote(key,q,context,{...rate,deliveryFeeCents:14114},now+1));
 assert.throws(()=>acceptQuote(key,q,context,{...rate,serviceCode:'PRI'},now+1));
 assert.throws(()=>acceptQuote(key,{...q,payload:{...q.payload,deliveryFeeCents:100}},context,{...rate,deliveryFeeCents:100},now+1));
});
test('exact R100 minimum, no free or fractional national rate',()=>{
 const c={...context,merchandiseCents:6300},r={...rate,deliveryFeeCents:3700};
 assert.equal(acceptQuote(key,issueQuote(key,c,r,now),c,r,now+1).totalCents,10000);
 const below={...c,merchandiseCents:6299};
 assert.throws(()=>acceptQuote(key,issueQuote(key,below,r,now),below,r,now+1));
 for(const fee of [0,-1,14.113,NaN])assert.throws(()=>issueQuote(key,c,{...r,deliveryFeeCents:fee},now));
});
