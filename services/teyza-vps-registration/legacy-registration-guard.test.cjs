'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {FIELDS}=require('./export-legacy-business-history.cjs');
const {createLegacyHistoryChecker}=require('./legacy-registration-guard.cjs');
const newOwner={firebaseUid:'new-owner',providerId:'google.com',providerSubject:'new-subject',email:'new@example.invalid'};
const doc=(n,k,fields)=>({name:'projects/business-lift-3c19c/databases/(default)/documents/'+n+'/'+k,fields:Object.fromEntries(Object.entries(fields).map(([a,b])=>[a,{stringValue:b}]))});
function fixture(){
 const collections=Object.fromEntries(Object.keys(FIELDS).map(n=>[n,[]]));
 collections.teyzaSellerAccounts.push(doc('teyzaSellerAccounts','old-owner',{uid:'old-owner',ownerEmail:'old@example.invalid'}));
 collections.teyzaBilling.push(doc('teyzaBilling','old-owner',{ownerUid:'old-owner',paystackSubscriptionCode:'SUB_fixture'}));
 collections.teyzaAccountDeletionRequests.push(doc('teyzaAccountDeletionRequests','deleted-owner',{uid:'deleted-owner',status:'completed'}));
 collections.teyzaShopClaims.push(doc('teyzaShopClaims','old-owner',{ownerUid:'old-owner',placeId:'old-place'}));
 return {schema:1,project:'business-lift-3c19c',collections,counts:Object.fromEntries(Object.entries(collections).map(([k,v])=>[k,v.length])),users:[{localId:'old-owner',email:'old@example.invalid',providerUserInfo:[{providerId:'google.com',rawId:'old-subject'}]}],missingAuthIds:['deleted-owner'],ownerCount:2,authMatchedCount:1};
}
const accepted={sourceCoverageAccepted:true,sourceFreezeAccepted:true,paymentInventoryAccepted:true};
const legacySubscribers=[{subscriptionCode:'SUB_fixture',email:'legacy-paystack@example.invalid'}];
test('incomplete or missing provider inventory never authorizes a negative match',async()=>{
 for(const opts of [{},{...accepted},{...accepted,sourceFreezeAccepted:false,legacySubscribers}]){
  const check=createLegacyHistoryChecker({snapshot:fixture(),...opts});
  assert.equal((await check(newOwner)).complete,false);
 }
});
test('preserves legacy subscriber identities, unresolved deletion IDs, alternate emails, subjects and claims for manual review',async()=>{
 const check=createLegacyHistoryChecker({snapshot:fixture(),...accepted,legacySubscribers});
 assert.deepEqual(await check(newOwner),{complete:true,hasRegistration:false,identityConflict:false});
 for(const override of [{firebaseUid:'old-owner'},{firebaseUid:'deleted-owner'},{email:'OLD@example.invalid'},{email:'legacy-paystack@example.invalid'},{providerSubject:'old-subject'},{placeId:'old-place'}]){
  assert.equal((await check({...newOwner,...override})).hasRegistration,true);
 }
 assert.equal((await check({...newOwner,email:'legacy-paystack@example.invalid'})).identityConflict,true);
 assert.equal((await check({...newOwner,email:'invalid'})).complete,false);
});
