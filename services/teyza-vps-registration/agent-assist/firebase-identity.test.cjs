'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createFirebaseIdentity}=require('./firebase-identity.cjs');
const {phoneDigest}=require('./case-contract.cjs');
const secret='x'.repeat(32),uid='existing-owner',number='+27790000000',project='business-lift-3c19c',proof='12345678-abcd-1234-abcd-123456789abc';
function fixture(){
 let binding={uid,phoneHash:phoneDigest(secret,number),credentialVersion:2},user={uid,disabled:false,phoneNumber:number},eligible=true,valid=true,verifiedRevocation=false;
 const decoded={aud:project,iss:'https://securetoken.google.com/'+project,sub:uid,uid,firebase:{sign_in_provider:'custom'},auth_time:1000,teyza_agent_otp:proof};
 const auth={getUser:async()=>user,verifyIdToken:async(t,r)=>{verifiedRevocation=r;return decoded;},createCustomToken:async(u,c)=>({u,c})};
 const repository={ownerSessionBinding:async()=>binding,validSessionProof:async(u,p,kind)=>valid&&u===uid&&p===proof&&(!kind||kind==='initial_password')};
 const adapter=createFirebaseIdentity({auth,projectId:project,repository,ownerEligible:async()=>eligible,secret,now:()=>1000000});
 return {adapter,decoded,setBinding:x=>binding=x,setUser:x=>user=x,disable:()=>eligible=false,expire:()=>valid=false,revoked:()=>verifiedRevocation};
}
test('only current verified Firebase project and fresh OTP proof permit password setup',async()=>{
 const f=fixture();
 assert.deepEqual(await f.adapter.verifyRecentOwnerOtp('signed'),{uid,otpProofId:proof,phoneNumber:number});
 assert.equal(f.revoked(),true);
 f.decoded.aud='other-project';await assert.rejects(f.adapter.verifyRecentOwnerOtp('signed'));
});
test('never mint for a missing, changed, disabled or ineligible owner binding',async()=>{
 for(const change of [f=>f.setBinding(null),f=>f.setBinding({uid,phoneHash:'other'}),f=>f.setUser({uid,disabled:true,phoneNumber:number}),f=>f.disable()]){
  const f=fixture();change(f);assert.equal(await f.adapter.accountEnabled(uid),false);await assert.rejects(f.adapter.issueSession({uid,otpProofId:proof}));
 }
});
test('only one current session proof or credential version can mint for the same uid',async()=>{
 const f=fixture();assert.deepEqual(await f.adapter.issueSession({uid,otpProofId:proof}),{u:uid,c:{teyza_agent_otp:proof}});
 assert.deepEqual(await f.adapter.issueSession({uid,credentialVersion:2}),{u:uid,c:{teyza_agent_password:true}});
 await assert.rejects(f.adapter.issueSession({uid,credentialVersion:1}));
 await assert.rejects(f.adapter.issueSession({uid,credentialVersion:2,otpProofId:proof}));
 f.expire();await assert.rejects(f.adapter.issueSession({uid,otpProofId:proof}));
});
test('password setup cannot take a password session, stale token or expired proof',async()=>{
 const f=fixture();f.decoded.firebase.sign_in_provider='password';await assert.rejects(f.adapter.verifyRecentOwnerOtp('signed'));
 f.decoded.firebase.sign_in_provider='custom';f.decoded.auth_time=1;await assert.rejects(f.adapter.verifyRecentOwnerOtp('signed'));
 f.decoded.auth_time=1000;f.expire();await assert.rejects(f.adapter.verifyRecentOwnerOtp('signed'));
});
