'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createCompletion,makeCompletionAdmin}=require('./synthetic-completion-service.cjs');
const hash=crypto.createHash('sha256').update('owner').digest('hex'),token='a'.repeat(64);
const id='a1a1a1a1-b2b2-4c4c-8d8d-e5e5e5e5e5e5',checks={evidence:true,claim:true,membership:true,syntheticOnly:true};
test('only synthetic membership and exact allowed identity reach DB',async()=>{
 const calls=[],db={query:async(sql,params)=>{calls.push(params);return {rows:[{response:{status:200,result:{syntheticOnly:true}}}]};}};
 const svc=createCompletion({db,allowedUidHash:hash,verify:async()=>({firebaseUid:'owner',providerId:'google.com',providerSubject:'subject',email:'owner@example.invalid',emailVerified:true})});
 const input={mode:'voucher',code:'TEYZA-TEST-1188',testOnly:true,revision:0};
 await assert.rejects(()=>svc('membership',{idToken:'fixture',input:{...input,code:'real-voucher'}}),e=>e.status===400);
 await assert.rejects(()=>svc('membership',{idToken:'fixture',input:{...input,cardNumber:'1234'}}),e=>e.status===400);
 await assert.rejects(()=>svc('submit',{idToken:'fixture',input:{testOnly:false,revision:1}}),e=>e.status===400);
 await svc('membership',{idToken:'fixture',input});assert.equal(calls.length,1);assert.equal(calls[0][5],'voucher');
 const other=createCompletion({db,allowedUidHash:hash,verify:async()=>({firebaseUid:'other',emailVerified:true,providerId:'google.com',providerSubject:'sub',email:'a@example.invalid'})});
 await assert.rejects(()=>other('status',{idToken:'fixture',input:{}}),e=>e.status===403);
});
test('Admin test decisions require full role and all checks; no live approval action',async()=>{
 const calls=[],svc=makeCompletionAdmin({query:async(sql,params)=>{calls.push(params);return {rows:[{response:{status:200,result:{syntheticOnly:true}}}]};}});
 const admin={role:'admin',scope:'full'},input={id,revision:2,decision:'test_accepted',checks};
 await assert.rejects(()=>svc({role:'nbc',scope:'province'},token,'list',{}),e=>e.status===403);
 await assert.rejects(()=>svc(admin,token,'review',{...input,decision:'approve'}),e=>e.status===400);
 await assert.rejects(()=>svc(admin,token,'review',{...input,checks:{...checks,claim:false}}),e=>e.status===400);
 await svc(admin,token,'review',input);assert.equal(calls.length,1);assert.equal(calls[0][4],'test_accepted');
});
