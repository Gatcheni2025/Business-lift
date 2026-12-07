'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {reconcile}=require('./reconcile-legacy-history.cjs');
const {FIELDS}=require('./export-legacy-business-history.cjs');
const make=(n,k,v)=>({name:'projects/business-lift-3c19c/databases/(default)/documents/'+n+'/'+k,fields:Object.fromEntries(Object.entries(v).map(([a,b])=>[a,{stringValue:b}]))});
test('holds deletion and payment records, distinguishes claimed-place document IDs, and never activates',()=>{
 const collections=Object.fromEntries(Object.keys(FIELDS).map(k=>[k,[]]));
 for(const uid of ['a','b','c','d'])collections.teyzaSellerAccounts.push(make('teyzaSellerAccounts',uid,{uid}));
 collections.teyzaAccountDeletionRequests.push(make('teyzaAccountDeletionRequests','b',{uid:'b',status:'completed'}));
 collections.teyzaBilling.push(make('teyzaBilling','c',{ownerUid:'c',paystackSubscriptionCode:'SUB_fixture'}));
 collections.teyzaClaimedPlaces.push(make('teyzaClaimedPlaces','hash-not-owner',{sellerUid:'a',placeId:'legacy-place'}));
 const user=uid=>({localId:uid,disabled:false,emailVerified:true,email:uid+'@example.invalid',providerUserInfo:[{providerId:'google.com',rawId:uid}]});
 const x={collections,users:['a','b','c'].map(user),missingAuthIds:['d','unreferenced'],ownerCount:5,authMatchedCount:3};
 const r=reconcile(x,'a'.repeat(64));
 assert.equal(r.totals.sellerOwners,4);assert.equal(r.totals.sellerAuthUnresolved,1);assert.equal(r.totals.deletionHoldOwners,1);assert.equal(r.totals.legacySubscriptionCodes,1);assert.equal(r.totals.manualReviewCandidates,1);
 assert.equal(r.owners.find(x=>x.uid==='a').disposition,'candidate_for_independent_review');assert(r.owners.find(x=>x.uid==='b').flags.includes('deletion_request_hold'));assert(!r.owners.some(x=>x.uid==='hash-not-owner'));assert.equal(r.activationAccepted,false);
});
