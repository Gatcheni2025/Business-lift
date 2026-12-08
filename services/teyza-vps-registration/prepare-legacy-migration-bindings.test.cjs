'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {project}=require('./prepare-legacy-migration-bindings.cjs');
const {FIELDS}=require('./export-legacy-business-history.cjs');
test('export only independently matchable owner/provider hashes, omit conflicting and disabled owners',()=>{
 const collections=Object.fromEntries(Object.keys(FIELDS).map(k=>[k,[]]));
 const user=(id,key,disabled=false)=>({localId:id,email:id+'@example.invalid',emailVerified:true,disabled,providerUserInfo:[{providerId:'google.com',rawId:key}]});
 const users=[user('valid-owner','valid-key'),user('disabled-owner','disabled-key',true),user('duplicate-one','duplicate-key'),user('duplicate-two','duplicate-key')];
 for(const u of users)collections.teyzaSellerAccounts.push({name:'projects/business-lift-3c19c/databases/(default)/documents/teyzaSellerAccounts/'+u.localId,fields:{uid:{stringValue:u.localId},ownerEmail:{stringValue:u.email},shopName:{stringValue:'Fixture'}}});
 const p=project({schema:1,project:'business-lift-3c19c',collections,users,missingAuthIds:[],ownerCount:users.length,authMatchedCount:users.length},'a'.repeat(64));
 assert.deepEqual(p.bindings,[{historicalUid:'valid-owner',providerKeySha256:crypto.createHash('sha256').update('google.com:valid-key').digest('hex')}]);
 assert(!JSON.stringify(p).includes('valid-key'));assert(!JSON.stringify(p).includes('@example.invalid'));
});
