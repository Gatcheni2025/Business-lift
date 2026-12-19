'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPgPendingRegistration}=require('./native-case-repository.cjs');
const {phoneDigest}=require('./case-contract.cjs');
const secret='a'.repeat(64),phone='+27712345678',hash=phoneDigest(secret,phone);
const ci='00000000-0000-0000-0000-000000000001',claimId='00000000-0000-0000-0000-000000000002',proofId='00000000-0000-0000-0000-000000000003';
const challenge='VE'+'a'.repeat(32),claim={id:ci,claimId,challengeId:challenge,phoneHash:hash};
test('private owner admission validates Twilio proof and uses distinct UID and parameterized SQL',async()=>{
 let n=0;const db={query:async(s,p)=>{
  n++;assert.match(s,/native_admit_verified_phone\(\$1,\$2,\$3,\$4,\$5,\$6\)/);
  assert.deepEqual(p,[ci,claimId,'teyza-vps-phone-'+ci,phone,hash,challenge]);return {rows:[{response:{status:200,proofId}}]};
 }};
 const p=createPgPendingRegistration(db,secret,{ready:()=>true});
 await assert.rejects(p.ownerAdmission.admit({claim,proof:{verified:true,challengeId:challenge,phoneNumber:'+27711111111'},verifiedPhone:phone}),{status:403});
 assert.equal(n,0);
 assert.deepEqual(await p.ownerAdmission.admit({claim,proof:{verified:true,challengeId:challenge,phoneNumber:phone},verifiedPhone:phone}),{state:'draft',uid:'teyza-vps-phone-'+ci,proofId});
 assert.equal(n,1);
});
test('private case acknowledges the provider only if database wrote the verified challenge',async()=>{
 let n=0;const p=createPgPendingRegistration({query:async()=>{n++;return {rows:[{response:false}]};}},secret);
 await assert.rejects(p.repository.recordOtpSent({id:ci,challengeId:challenge}),{status:503});
 await assert.rejects(p.repository.create({id:ci,agentUid:'a',phoneHash:hash,last4:'5678',tokenHash:'a'.repeat(64),details:{}}),{status:429});
 assert.equal(n,2);
});
