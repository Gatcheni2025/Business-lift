'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createNativePendingRuntime}=require('./native-pending-runtime.cjs');
const sid='VA'+'a'.repeat(32),account='AC'+'a'.repeat(32);
const twilio={accountSid:account,serviceSid:sid,directVerifyServiceSid:'VA'+'b'.repeat(32),pilotVerifyServiceSid:'VA'+'c'.repeat(32),username:account,password:'fixture-only',fetchImpl:async()=>({ok:true,json:async()=>({sid,account_sid:account,code_length:6})})};
test('upgraded private runtime fails closed until explicit pending pilot gate',async()=>{
 let calls=0;const pool={query:async()=>{calls++;throw Error('Unexpected DB call');}};
 const runtime=await createNativePendingRuntime({pool,secret:'a'.repeat(64),twilio,agentEnabled:()=>true,requestSource:async()=> 'private-loopback'});
 assert.deepEqual((await runtime.handle({action:'readiness'})).result,{schema:1,native:true,agentLoginEnabled:true,enabled:false,ownerLoginEnabled:false});
 for(const action of ['create','owner_status','owner_otp','owner_password_login'])assert.equal((await runtime.handle({action})).status,503);
 assert.equal(calls,0);
});
