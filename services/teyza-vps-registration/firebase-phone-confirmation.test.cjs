'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createPhoneConfirmation}=require('./firebase-phone-confirmation.cjs');
const now=Date.now(),apiKey='AIza'+'a'.repeat(35);
function fixture(){
 const ownerId='owner-1',id='business-1';
 const actor={kind:'owner',ownerId,provider:'google',providerSubject:'subject-1',identityIssuer:'firebase:project:google.com',sessionVerified:true,disabled:false};
 const record={id,ownerId,revision:3,evidenceRevision:1,status:'draft',
  account:{ownerId,businessId:id,revision:1,recordedAt:now,provider:'google',subject:'subject-1',email:'owner@example.invalid',emailVerified:true,disabled:false}};
 const verified={firebaseUid:'uid-1',provider:'google',providerSubject:'subject-1',linkedPhone:null};
 const challenge={id:'challenge-1',purpose:'primary_phone',state:'claimed_for_confirmation',ownerId,businessId:id,
  revision:3,evidenceRevision:1,number:'+27712345678',firebaseUid:'uid-1',provider:'google',providerSubject:'subject-1',
  createdAt:now-1000,expiresAt:now+60000,sessionInfo:'fixture-session-info'};
 const provider={localId:'uid-1',phoneNumber:challenge.number,isNewUser:false,idToken:'private-provider-token',refreshToken:'private-refresh-token'};
 const calls=[],writes=[];
 const confirm=createPhoneConfirmation({apiKey,clock:()=>now,verify:async token=>{assert.equal(token,'original-social-token');return verified;},
  resolveOwner:async()=>actor,writeStep:async(pool,a,request,ts)=>{writes.push({a,request,ts});return {currentStep:'whatsapp',canFinish:false};},
  fetchImpl:async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify(provider));}});
 return {confirm,record,challenge,verified,actor,provider,calls,writes,args:{pool:{},record,challenge,idToken:'original-social-token',code:'123456'}};
}
test('Fresh Firebase OTP links to original account and stores only a bound proof',async()=>{
 const f=fixture();const result=await f.confirm(f.args);assert.equal(result.currentStep,'whatsapp');
 assert.equal(f.calls.length,1);assert.equal(f.writes.length,1);
 const call=f.calls[0];assert.equal(new URL(call.url).pathname,'/v1/accounts:signInWithPhoneNumber');
 assert.deepEqual(JSON.parse(call.init.body),{idToken:f.args.idToken,sessionInfo:f.challenge.sessionInfo,code:f.args.code});
 const proof=f.writes[0].request.proofs.phone;
 assert.equal(proof.number,f.challenge.number);assert.equal(proof.providerConfirmed,true);
 assert.equal(proof.ownerId,f.record.ownerId);assert.equal(proof.businessId,f.record.id);
 assert.equal(proof.verifiedAt,now);assert.equal(proof.revision,1);
 // Compare the complete allowed proof rather than searching for six digits
 // that may also occur in a valid phone number or timestamp.
 assert.deepEqual(f.writes,[{a:f.actor,ts:now,request:{
  id:f.record.id,step:'phone',expected:f.challenge.revision,
  proofs:{phone:{ownerId:f.record.ownerId,businessId:f.record.id,
   revision:f.record.evidenceRevision,recordedAt:now,verifiedAt:now,
   channel:'sms',number:f.challenge.number,providerConfirmed:true,
   provider:'firebase',challengeId:f.challenge.id}}
 }}]);
 assert.deepEqual(result,{currentStep:'whatsapp',canFinish:false});
});
test('Invalid, expired, foreign, stale, unclaimed and non-SA challenges cannot call Firebase',async()=>{
 for(const patch of [{purpose:'whatsapp'},{state:'issued'},{number:'+447123456789'},{expiresAt:now},
  {ownerId:'other'},{businessId:'other'},{revision:2},{evidenceRevision:2},{firebaseUid:'other'},{provider:'apple'}]){
  const f=fixture();Object.assign(f.challenge,patch);await assert.rejects(()=>f.confirm(f.args));assert.equal(f.calls.length,0);assert.equal(f.writes.length,0);
 }
 const f=fixture();f.verified.linkedPhone='+27821234567';await assert.rejects(()=>f.confirm(f.args),e=>e.status===409);assert.equal(f.calls.length,0);
});
test('Firebase mismatched uid/phone, newly created account or temporary proof cannot complete registration',async()=>{
 for(const patch of [{localId:'other'},{phoneNumber:'+27821234567'},{isNewUser:true},{temporaryProof:'conflict'},{idToken:''}]){
  const f=fixture();Object.assign(f.provider,patch);await assert.rejects(()=>f.confirm(f.args),e=>e.status===409);assert.equal(f.writes.length,0);
 }
});
test('Existing linked phone still requires OTP confirmation; another account is denied',async()=>{
 const f=fixture();f.verified.linkedPhone=f.challenge.number;
 await f.confirm(f.args);assert.equal(f.calls.length,1);
 const g=fixture();g.actor.providerSubject='different';await assert.rejects(()=>g.confirm(g.args),e=>e.status===403);assert.equal(g.calls.length,0);
});
