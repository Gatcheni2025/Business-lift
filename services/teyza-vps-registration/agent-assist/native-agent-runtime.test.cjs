'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createNativeAgentRuntime}=require('./native-agent-runtime.cjs');
const VA='VA'+'a'.repeat(32),AC='AC'+'b'.repeat(32);
function fixture(){
 let calls=[];
 return {calls,pool:{query:async(q,p)=>{calls.push(['db',q,p]);return {rows:[{response:null}]};}},secret:'a'.repeat(64),
 requestSource:async()=> 'fixture',
 twilio:{accountSid:AC,serviceSid:VA,directVerifyServiceSid:'VA'+'c'.repeat(32),pilotVerifyServiceSid:'VA'+'d'.repeat(32),username:'SK'+'e'.repeat(32),password:'fixture',
 fetchImpl:async(url,options)=>{calls.push([options.method,url]);return {ok:true,json:async()=>({sid:VA,account_sid:AC,code_length:6,psd2_enabled:false,custom_code_enabled:false})};}}};
}
test('private runtime preflights dedicated Twilio without SMS and closes registration',async()=>{
 const d=fixture(),runtime=await createNativeAgentRuntime({...d,agentEnabled:()=>true});
 assert.deepEqual(d.calls,[['GET','https://verify.twilio.com/v2/Services/'+VA]]);
 const r=await runtime.handle({action:'readiness'});
 assert.deepEqual(r.result,{schema:1,native:true,agentLoginEnabled:true,enabled:false,ownerLoginEnabled:false});
 assert.equal((await runtime.handle({action:'create',body:{}})).status,503);
 assert.equal((await runtime.handle({action:'owner_otp',body:{}})).status,503);
 assert.equal(d.calls.length,1);
 runtime.server.close();
});
test('shared pilot or direct Verify service rejected without call',async()=>{
 const d=fixture();d.twilio.pilotVerifyServiceSid=VA;
 await assert.rejects(createNativeAgentRuntime(d),/Dedicated/);assert.equal(d.calls.length,0);
});
