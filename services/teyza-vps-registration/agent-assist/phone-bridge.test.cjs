'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createPhoneIntakeAdapter}=require('./phone-intake-adapter.cjs');
const {createRegistrationVerifier,isPhonePrincipal}=require('./phone-principal.cjs');
const {requestFor}=require('./membership-worker-agent.cjs');
const caseId='12345678-abcd-1234-abcd-123456789abc',uid='teyza-phone-'+caseId,phone='+27790000000',secret='s'.repeat(32);
const input={caseId,claimId:'12345678-abcd-1234-abcd-123456789abd',agentUid:'agent',verifiedPhone:phone,proof:{verified:true,challengeId:'VEfixture',phoneNumber:phone}};
test('phone admission commits to existing registration SQL before token issuance',async()=>{
 const order=[];let user;
 const auth={getUserByPhoneNumber:async()=>{throw Object.assign(Error(),{code:'auth/user-not-found'})},createUser:async u=>{user=u;order.push('new');return u;}};
 const db={query:async(sql,p)=>{order.push('db');assert.match(sql,/admit_verified_phone/);assert.equal(p[2],uid);return {rows:[{r:{status:200,proofId:'proof'}}]};}};
 const identity={issueSession:async x=>{order.push('token');assert.equal(x.uid,uid);return 'token';}};
 const result=await createPhoneIntakeAdapter({auth,db,identity,secret,ready:()=>true}).resumeVerifiedPhone(input);
 assert.deepEqual(order,['new','db','token']);assert.equal(user.email,undefined);assert.equal(result.claimCommitted,true);
});
test('another Firebase phone owner cannot be adopted',async()=>{
 const auth={getUserByPhoneNumber:async()=>({uid:'different',disabled:false})};
 const adapter=createPhoneIntakeAdapter({auth,db:{query:()=>assert.fail()},identity:{issueSession:()=>assert.fail()},secret,ready:()=>true});
 assert.deepEqual(await adapter.resumeVerifiedPhone(input),{state:'assisted_review'});
});
test('existing registration verifier preserves social, permits only bound custom phone',async()=>{
 const social={provider:'google',emailVerified:true};
 const x=createRegistrationVerifier({socialVerify:async t=>{if(t==='social')return social;throw Object.assign(Error(),{status:401});},identity:{verify:async()=>({uid,signInProvider:'custom'}),accountEnabled:async()=>true}});
 assert.equal(await x('social'),social);assert.equal(isPhonePrincipal(await x('phone')),true);
 const y=createRegistrationVerifier({socialVerify:async()=>{throw Object.assign(Error(),{status:401});},identity:{verify:async()=>({uid,signInProvider:'custom'}),accountEnabled:async()=>false}});
 await assert.rejects(y('unbound'));
});
test('agent first checkout uses negotiated tier, direct still requires R0',()=>{
 const a={reference:'TZM-'+'a'.repeat(32),cycle:0,intake_id:caseId,email:'receipt@example.invalid',cents:9900,box:null};
 assert.throws(()=>requestFor(a,Buffer.alloc(32)));
 assert.equal(requestFor({...a,collection_mode:'agent_approval_first'},Buffer.alloc(32))[1].amount,9900);
 assert.equal(requestFor({...a,cents:5900,collection_mode:'agent_approval_first'},Buffer.alloc(32))[1].amount,5900);
 assert.throws(()=>requestFor({...a,cents:5900,collection_mode:'direct_r0_first'},Buffer.alloc(32)));
});
test('owner activation is bound to the authenticated UID and never calls a payment provider directly',async()=>{
 let calls=0;
 const adapter=createPhoneIntakeAdapter({auth:{},db:{query:async(sql,p)=>{
  assert.match(sql,/request_activation/);assert.deepEqual(p,[uid,'receipt@example.invalid',9900,'agent-activation-v1',true]);calls++;
  return {rows:[{r:{status:200,result:{schema:1,state:'payment_pending',cents:9900}}}]};
 }},identity:{accountEnabled:async x=>x===uid},secret,ready:()=>true});
 const billing={billingEmail:'receipt@example.invalid',cents:9900,termsVersion:'agent-activation-v1',consent:true};
 assert.equal((await adapter.activate('other',billing)).status,403);assert.equal(calls,0);
 assert.equal((await adapter.activate(uid,billing)).result.state,'payment_pending');assert.equal(calls,1);
});
