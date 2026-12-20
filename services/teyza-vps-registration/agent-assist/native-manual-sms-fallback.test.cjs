'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createNativeRegistration}=require('./native-registration.cjs');
const {phoneDigest,tokenDigest}=require('./case-contract.cjs');
const {createOwnerPilotGate}=require('./native-owner-pilot-gate.cjs');
const {createOwnerReleaseGate}=require('./native-owner-release-gate.cjs');
const {createTwilioVerify}=require('./twilio-verify.cjs');
const secret='a'.repeat(64),mobile='+27710000001',token='A'.repeat(43),id='11111111-1111-4111-8111-111111111111',claimId='22222222-2222-4222-8222-222222222222',challengeId='VE'+'b'.repeat(32);
function fixture({uncertain=false}={}){
 let reserved=false,sent=0,finished=0,enabled=true;
 const h=createNativeRegistration({sessions:{},agentAuth:{ready:()=>true},agentProfile:async()=>null,agentRepository:{
  async reserveSmsFallback({tokenHash,phoneHash}){if(reserved||tokenHash!==tokenDigest(token)||phoneHash!==phoneDigest(secret,mobile))return null;reserved=true;return {id,claimId};},
  async finishSmsFallback(c){assert.deepEqual(c,{id,claimId,challengeId});finished++;}
 },ownerLogin:{ready:()=>true},ownerAdmission:{ready:()=>true},otp:{ready:()=>true,async start(x){assert.deepEqual(x,{caseId:id,phoneNumber:mobile,channel:'sms'});sent++;if(uncertain)throw Error('network');return {sent:true,challengeId};}},secret,agentReady:()=>true,registrationReady:()=>enabled});
 return {h,counts:()=>[sent,finished],close:()=>{enabled=false;}};
}
const req=(body={},bearer=null)=>({action:'owner_otp',bearer,body:{token,mobile,consent:true,delivery:'sms',...body}});
test('manual fallback demands exact consent, invitation and phone, is one-shot and does not bypass closed gate',async()=>{
 const f=fixture();
 assert.equal((await f.h(req({consent:false}))).status,400);
 assert.equal((await f.h(req({extra:true}))).status,400);
 assert.equal((await f.h(req({},'vps1.'+'A'.repeat(43)))).status,400);
 assert.equal((await f.h(req({mobile:'+27710000002'}))).status,429);
 assert.equal((await f.h(req({token:'B'.repeat(43)}))).status,429);
 assert.deepEqual(f.counts(),[0,0]);
 const results=await Promise.all([f.h(req()),f.h(req())]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,429]);
 assert.deepEqual(f.counts(),[1,1]);
 assert.deepEqual(results.find(r=>r.status===200).result,{schema:1,state:'sms_requested'});
 const closed=fixture();closed.close();assert.equal((await closed.h(req())).status,503);assert.deepEqual(closed.counts(),[0,0]);
});
test('uncertain provider response consumes reservation and cannot automatically resend',async()=>{
 const f=fixture({uncertain:true});
 assert.equal((await f.h(req())).status,503);
 assert.equal((await f.h(req())).status,429);assert.deepEqual(f.counts(),[1,0]);
});
test('pilot dispatch checks invitation binding on the same owner_otp action; closed public gate cannot bypass it',async()=>{
 const f=fixture();
 const gate=createOwnerPilotGate({handle:f.h,pool:{query:async()=>({rows:[{response:false}]})},secret,config:{agentUid:'teyza-native-agent-'+id,phoneHash:phoneDigest(secret,mobile),expiresAt:Date.now()+60000}});
 const release=createOwnerReleaseGate({handle:f.h,pilot:gate.handle,releaseReady:async()=>false});
 assert.equal((await release(req())).status,404);assert.deepEqual(f.counts(),[0,0]);
});
test('WhatsApp first requests only WhatsApp; explicit SMS is a separate Verify request, no retry loop',async()=>{
 const serviceSid='VA'+'1'.repeat(32),accountSid='AC'+'2'.repeat(32),channels=[];
 const otp=createTwilioVerify({serviceSid,accountSid,username:accountSid,password:'fixture',approvedConfiguration:true,fetchImpl:async(_url,opt)=>{
  channels.push(opt.body.get('Channel'));
  return {ok:true,json:async()=>({sid:challengeId,service_sid:serviceSid,account_sid:accountSid,to:mobile,status:'pending'})};
 }});
 await otp.start({phoneNumber:mobile,channel:'whatsapp'});assert.deepEqual(channels,['whatsapp']);
 await otp.start({phoneNumber:mobile,channel:'sms'});assert.deepEqual(channels,['whatsapp','sms']);
});
