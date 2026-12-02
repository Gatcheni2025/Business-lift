'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),C=require('./listing-credit'),P=require('./publication');
const uid='seller1',key='a'.repeat(64),now=Date.parse('2026-12-02T15:00:00+02:00'),code='Abcd1234_-efgh567890XY';
test('exact code or private invitation fragment, no lookalike host',()=>{
 assert.equal(code.length,22);assert.equal(C.parseReference(code),code);assert.equal(C.parseReference(C.LINK+code),code);
 for(const value of ['https://evil.example/claim.html#'+code,'https://teyza.co.za/claim.html?code='+code,C.LINK+code+'?x',null])assert.equal(C.parseReference(value),null);
});
test('listing grant is server-bound, expires at 12 calendar months, and never grants selling',()=>{
 const account={uid,nbcRegistrationInviteId:key,approvalStatus:'pending',listingPlan:'free',category:'spaza',shopName:'Synthetic Shop',address:'12 Test Road'};
 account.businessListingCredit=C.pending(uid,key,now,account);assert.equal(C.state(uid,account,now).status,'pending_verification');
 account.businessListingCredit=C.approved(uid,key,now,now+1000,account);account.approvalStatus='approved';
 const start=now+1000,end=C.endAt(start);
 assert.equal(C.state(uid,account,start).remainingValueCents,118800);
 assert.equal(C.state(uid,account,C.endAt(start,1)).remainingValueCents,108900);
 assert.equal(C.state(uid,account,end).status,'expired');assert.equal(C.state(uid,account,end).remainingValueCents,0);
 assert.equal(C.state('other',account,start),null);assert.equal(C.state(uid,{...account,address:'Different shop'},start),null);assert.equal(P.eligible(uid,account,null,start),false);
 assert.equal(C.state(uid,{...account,approvalStatus:'suspended'},start).status,'paused');
 assert.equal(C.state(uid,{...account,businessListingCredit:{...account.businessListingCredit,valueCents:119800}},start),null);
});
test('enhanced public introduction is bounded by expiry; no private claim data in public row',()=>{
 const start=now,end=C.endAt(start);
 const shop={sellerUid:uid,name:'Synthetic',status:'active',approvalStatus:'approved',enhancedListingUntil:end,businessListingIntroduction:'Local business',nbcRegistrationInviteId:key};
 const row=P.publicRow(uid,shop,start);assert.equal(row.businessListingIntroduction,'Local business');assert.equal(row.enhancedListingUntil,end);assert(!JSON.stringify(row).includes(key));
 assert.equal(P.publicRow(uid,shop,end).businessListingIntroduction,undefined);
});
