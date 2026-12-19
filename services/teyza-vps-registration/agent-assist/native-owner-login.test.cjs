'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createNativeSessions}=require('./native-session.cjs');
const {createNativeOwnerLogin,createVerifiedPhoneLookup}=require('./native-owner-login.cjs');
const {phoneDigest}=require('./case-contract.cjs');
test('isolated phone proof to private password, password login and later OTP all use the same native UID',async()=>{
 const secret='a'.repeat(64),mobile='+27710000001',uid='teyza-phone-fixture',phoneHash=phoneDigest(secret,mobile),proofId=randomUUID();
 const active=new Map(),proofs=new Set([proofId]);let credential=null,setupConsumed=false,enabled=true,loginProof=null,challengeHash=null,attempt=0;
 const sessions=createNativeSessions({ownerEligible:async()=>enabled,agentEligible:async()=>false,store:{
  async issue(s){if(s.proofId&&(!proofs.has(s.proofId)||[...active.values()].some(x=>x.proofId===s.proofId)))return false;if(s.credentialVersion&&s.credentialVersion!==credential?.version)return false;active.set(s.tokenHash,{...s,authTimeMs:Date.now()});return true;},
  find:async h=>active.get(h),revoke:async h=>active.delete(h)
 }});
 const otp={ready:()=>true,start:async()=>({sent:true,challengeId:'VE-fixture'}),check:async({code})=>({verified:code==='123456',challengeId:'VE-fixture',phoneNumber:mobile})};
 const repository={
  validSessionProof:async(u,p,purpose)=>u===uid&&p===proofId&&purpose==='initial_password'&&!setupConsumed,
  ownerSessionBinding:async()=>({uid,phoneHash}),
  insertInitial:async s=>{if(setupConsumed||s.uid!==uid||s.phoneHash!==phoneHash)return false;credential={uid,version:1,stored:s.stored};setupConsumed=true;return true;},
  reserveLoginAttempt:async()=>++attempt<=5,findByPhoneHash:async h=>h===phoneHash?credential:null,
  reserveOwnerLoginOtp:async x=>{challengeHash=x.tokenHash;return {id:'login-fixture',uid};},
  recordOwnerLoginOtp:async()=>{},reserveOwnerLoginCheck:async x=>x.tokenHash===challengeHash&&!loginProof?{id:'login-fixture',uid,phoneHash,challengeId:'VE-fixture',claimId:'claim'}:null,
  releaseOwnerLoginCheck:async()=>{},consumeOwnerLoginOtp:async()=>{loginProof=randomUUID();proofs.add(loginProof);return {proofId:loginProof};}
 };
 let ready=false;const auth=await createNativeOwnerLogin({sessions,repository,otp,secret,ownerEligible:async()=>enabled,verifiedPhone:async()=>mobile,ready:()=>ready});
 assert.equal((await auth.startOtp({mobile,requestKey:'fixture'})).status,503);
 ready=true;
 const session=await sessions.issue({kind:'owner',uid,proofId});
 const password='fixture-password-125';
 assert.equal((await auth.setup({bearer:session,password})).result.state,'password_created');
 assert.notEqual(credential.stored.hash,password);
 assert.notEqual((await auth.setup({bearer:session,password})).status,200);
 assert.equal((await auth.password({mobile,password:'wrong-password',requestKey:'fixture'})).status,401);
 const pass=await auth.password({mobile,password,requestKey:'fixture'});
 assert.equal(pass.status,200);assert.equal(pass.result.customToken,undefined);assert.equal((await sessions.verify(pass.result.sessionToken,'owner')).uid,uid);
 const challenge=(await auth.startOtp({mobile,requestKey:'fixture'})).result.challenge;
 assert.equal((await auth.confirmOtp({challenge,code:'000000'})).status,401);
 const later=await auth.confirmOtp({challenge,code:'123456'});
 assert.equal(later.status,200);assert.equal(later.result.customToken,undefined);assert.equal((await sessions.verify(later.result.sessionToken,'owner')).uid,uid);
 assert.equal((await auth.confirmOtp({challenge,code:'123456'})).status,401);
 enabled=false;await assert.rejects(sessions.verify(later.result.sessionToken,'owner'));
});
test('phone lookup refuses conflicting or duplicated verified evidence',async()=>{
 const secret='a'.repeat(64),phone='+27710000001',good={phone,phone_hash:phoneDigest(secret,phone)};
 assert.equal(await createVerifiedPhoneLookup({query:async()=>({rows:[good]})},secret)('uid'),phone);
 await assert.rejects(createVerifiedPhoneLookup({query:async()=>({rows:[good,good]})},secret)('uid'));
 await assert.rejects(createVerifiedPhoneLookup({query:async()=>({rows:[{...good,phone_hash:'b'.repeat(64)}]})},secret)('uid'));
});
