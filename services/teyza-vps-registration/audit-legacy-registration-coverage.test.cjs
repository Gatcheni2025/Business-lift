'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compare,readCurrent,CORE,EXTRA}=require('./audit-legacy-registration-coverage.cjs');
const prefix='projects/business-lift-3c19c/databases/(default)/documents/';
const t='2026-12-07T11:00:00.000Z',later='2026-12-07T12:00:00.000Z';
const doc=(n,k,f={},updateTime=t)=>({name:prefix+n+'/'+k,updateTime,fields:Object.fromEntries(Object.entries(f).map(([k,v])=>[k,{stringValue:v}]))});
test('audit compares record versions, distinct owner identifiers, voucher states and prospect links without exporting identifiers',()=>{
 const core=Object.fromEntries(CORE.map(n=>[n,[]])),current={...core,...Object.fromEntries(Object.keys(EXTRA).map(n=>[n,[]]))};
 core.teyzaSellerAccounts=[doc('teyzaSellerAccounts','old-owner'),doc('teyzaSellerAccounts','removed-owner')];
 current.teyzaSellerAccounts=[doc('teyzaSellerAccounts','old-owner',{},later),doc('teyzaSellerAccounts','new-owner')];
 current.teyzaSellerIdentity=[doc('teyzaSellerIdentity','old-owner')];
 current.teyzaPaystackRenewal=[doc('teyzaPaystackRenewal','new-owner')];
 current.teyzaBusinessProspectSellerLinks=[doc('teyzaBusinessProspectSellerLinks','old-owner',{prospectId:'missing'})];
 const inv=doc('teyzaNbcRegistrationInvites','invite',{state:'issued'});inv.fields.expiresAt={integerValue:String(Date.parse(later)+10000)};
 current.teyzaNbcRegistrationInvites=[inv];
 const r=compare({snapshot:{collections:core,firestoreReadTime:t},registry:{ownerIds:['old-owner'],places:[],sourceSha256:'a'.repeat(64)},current,readTime:later});
 assert.deepEqual(r.core.teyzaSellerAccounts,{previous:2,current:2,added:1,changed:1,removed:1});
 assert.equal(r.totals.unindexedOwnerIdentifiers,1);assert.equal(r.totals.unresolvedRows,1);assert.equal(r.vouchers.issuedUnexpired,1);
 assert.equal(r.coverageAccepted,false);assert.equal(r.sourceFreezeAccepted,false);assert.equal(r.activationAuthorized,false);
 assert.ok(!JSON.stringify(r).includes('old-owner')&&!JSON.stringify(r).includes('new-owner'));
});
test('masked source rejects inaccessible collections rather than assuming empty',async()=>{
 await assert.rejects(()=>readCurrent({token:'synthetic-credential-only',readTime:t,fetchImpl:async()=>({ok:false,status:403})}),/SOURCE HTTP 403/);
 let calls=0;
 const result=await readCurrent({token:'synthetic-credential-only',readTime:t,fetchImpl:async url=>{calls++;assert.equal(url.searchParams.get('readTime'),t);assert.ok(url.searchParams.getAll('mask.fieldPaths').length);return {ok:true,json:async()=>({documents:[]})};}});
 assert.equal(calls,CORE.length+Object.keys(EXTRA).length);assert.equal(Object.keys(result).length,calls);
});
