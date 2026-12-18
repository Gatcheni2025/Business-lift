'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createTwilioVerify}=require('./twilio-verify.cjs');
const serviceSid='VA'+'1'.repeat(32),username='AC'+'2'.repeat(32),challengeId='VE'+'3'.repeat(32),number='+27712345678';
test('Twilio disabled until explicitly configured',async()=>{
 const o=createTwilioVerify({serviceSid,username,password:'fixture',fetchImpl:()=>{throw Error('must not call');}});
 assert.equal(o.ready(),false);await assert.rejects(()=>o.start({phoneNumber:number}));
});
test('Twilio SMS and verification use exact service and challenge; deny mismatches',async()=>{
 const calls=[];let response={service_sid:serviceSid,sid:challengeId,to:number,status:'pending'};
 const o=createTwilioVerify({serviceSid,username,password:'fixture',approvedConfiguration:true,fetchImpl:async(url,req)=>{calls.push({url,req});return {ok:true,json:async()=>response};}});
 assert.deepEqual(await o.start({phoneNumber:number}),{sent:true,challengeId});
 assert.equal(calls[0].req.body.get('To'),number);
 assert.equal(calls[0].req.body.get('Channel'),'sms');
 response={...response,status:'approved'};
 assert.deepEqual(await o.check({challengeId,code:'123456'}),{verified:true,challengeId,phoneNumber:number});
 assert.equal(calls[1].req.body.get('VerificationSid'),challengeId);
 response={...response,sid:'VE'+'4'.repeat(32)};
 assert.deepEqual(await o.check({challengeId,code:'123456'}),{verified:false});
});
