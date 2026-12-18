'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createAgentRuntime}=require('./runtime.cjs');
const {createTwilioVerify}=require('./twilio-verify.cjs');
const VA='VA'+'a'.repeat(32),OTHER='VA'+'b'.repeat(32);
function deps(){
 const requests=[];
 return {requests,pool:{connect:async()=>{throw Error('Unexpected DB call')},query:async()=>{throw Error('Unexpected DB call')}},
 auth:{verifyIdToken:async()=>{throw Error('Unexpected auth')},getUser:async()=>{throw Error('Unexpected auth')},createCustomToken:async()=>{throw Error('Unexpected auth')}},
 projectId:'business-lift-3c19c',secret:'a'.repeat(64),directVerifyServiceSid:OTHER,ownerEligible:async()=>false,requestSource:async()=> 'fixture',
 twilio:{accountSid:'AC'+'d'.repeat(32),serviceSid:VA,username:'SK'+'c'.repeat(32),password:'fixture',fetchImpl:async(url,options)=>{requests.push([url,options.method]);return {ok:true,json:async()=>({sid:VA,account_sid:'AC'+'d'.repeat(32),code_length:6,psd2_enabled:false,custom_code_enabled:false})};}}};
}
test('runtime stays closed by default and preflight makes no SMS calls',async()=>{
 const d=deps(),r=await createAgentRuntime(d);
 assert.deepEqual(d.requests,[['https://verify.twilio.com/v2/Services/'+VA,'GET']]);
 assert.equal((await r.handle({action:'readiness'})).result.enabled,false);
 assert.equal((await r.handle({action:'owner_otp',body:{}})).status,503);
 r.server.close();
});
test('shared Verify service is rejected before contacting Twilio',async()=>{
 const d=deps();d.directVerifyServiceSid=VA;
 await assert.rejects(createAgentRuntime(d),/Separate/);assert.equal(d.requests.length,0);
});
test('metadata mismatch never enables Twilio',async()=>{
 const t=createTwilioVerify({serviceSid:VA,username:'SK'+'c'.repeat(32),password:'fixture',approvedConfiguration:true,
 fetchImpl:async()=>({ok:true,json:async()=>({sid:OTHER,code_length:6})})});
 assert.equal(await t.preflight(),false);
});
