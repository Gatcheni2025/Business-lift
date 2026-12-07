'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {prepare}=require('./prepare-history-registry.cjs');
const {FIELDS}=require('./export-legacy-business-history.cjs');
const doc=(n,k,fields)=>({name:'projects/business-lift-3c19c/databases/(default)/documents/'+n+'/'+k,fields:Object.fromEntries(Object.entries(fields).map(([a,b])=>[a,{stringValue:b}]))});
test('prepares minimal historical review rows and match keys, never source credentials or activated accounts',()=>{
 const collections=Object.fromEntries(Object.keys(FIELDS).map(k=>[k,[]]));
 collections.teyzaSellerAccounts.push(doc('teyzaSellerAccounts','old-owner',{uid:'old-owner',shopName:'Fixture business',ownerEmail:'old@example.invalid',authorizationCode:'secret-fixture'}));
 collections.teyzaBilling.push(doc('teyzaBilling','old-owner',{ownerUid:'old-owner',paystackSubscriptionCode:'SUB_fixture'}));
 collections.teyzaAccountDeletionRequests.push(doc('teyzaAccountDeletionRequests','old-owner',{uid:'old-owner',status:'completed'}));
 const p=prepare({schema:1,project:'business-lift-3c19c',collections,users:[{localId:'old-owner',email:'old@example.invalid',emailVerified:true,disabled:false,providerUserInfo:[{providerId:'google.com',rawId:'old-subject'}]}],missingAuthIds:[],ownerCount:1,authMatchedCount:1},'a'.repeat(64));
 assert.equal(p.accounts.length,1);assert.equal(p.accounts[0].disposition,'hold_for_reconciliation');
 assert(p.accounts[0].flags.includes('deletion_request_hold'));assert.deepEqual(p.subscriptionCodes,['SUB_fixture']);
 assert.deepEqual(p.subjects,['google.com:old-subject']);assert(!JSON.stringify(p).includes('secret-fixture'));assert(!Object.hasOwn(p,'collections'));
});
