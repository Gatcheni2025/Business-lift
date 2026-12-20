'use strict';
const {createHmac}=require('node:crypto');
const {phoneDigest,phone}=require('./case-contract.cjs');
const fail=status=>Object.assign(Error('Private native registration unavailable.'),{status});
function createPgPendingRegistration(pool,secret,{ready=()=>false}={}){
 if(!pool||typeof pool.query!=='function'||!(/^[a-f0-9]{64}$/.test(secret??''))||typeof ready!=='function')throw Error('Private native repository required');
 const call=async(name,args)=>(await pool.query('SELECT teyza_agent_assist.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS response',args)).rows[0]?.response;
 const check=async(name,args,status=503)=>{if(await call(name,args)!==true)throw fail(status);};
 const source=x=>{
  if(typeof x!=='string'||!x||x.length>512)throw fail(400);
  return createHmac('sha256',secret).update('owner-source:'+x).digest('hex');
 };
 const eligible=uid=>call('native_owner_enabled',[uid]);
 const repository={
  async create({id,agentUid,phoneHash,last4,tokenHash,details}){
   await check('native_case_create',[id,agentUid,phoneHash,last4,tokenHash,JSON.stringify(details)],429);
  },
  recordOtpSent:({id,challengeId})=>check('native_case_sent',[id,challengeId]),
  listAgent:async uid=>{const r=await call('native_case_list',[uid]);if(!Array.isArray(r))throw fail(403);return r;},
  reserveOtpAttempt:({tokenHash})=>call('native_case_claim',[tokenHash]),
  reserveSmsFallback:({tokenHash,phoneHash})=>call('native_case_sms_reserve',[tokenHash,phoneHash]),
  finishSmsFallback:({id,claimId,challengeId})=>check('native_case_sms_finish',[id,claimId,challengeId]),
  releaseOtpAttempt:({caseId,claimId})=>call('native_case_release',[caseId,claimId]),
  validSessionProof:(uid,proofId,purpose)=>call('native_owner_proof',[uid,proofId,purpose]),
  ownerSessionBinding:uid=>call('native_owner_binding',[uid]),
  insertInitial:({uid,otpProofId,phoneHash,stored})=>call('native_owner_password_initial',[uid,otpProofId,phoneHash,stored.algorithm,stored.salt,stored.hash]),
  reserveLoginAttempt:({phoneHash,requestKey})=>call('native_owner_login_attempt',[phoneHash,source(requestKey)]),
  findByPhoneHash:hash=>call('native_owner_password_lookup',[hash]),
  reserveOwnerLoginOtp:({phoneHash,requestKey,tokenHash})=>call('native_owner_login_otp_reserve',[phoneHash,source(requestKey),tokenHash]),
  recordOwnerLoginOtp:({id,challengeId})=>check('native_owner_login_otp_sent',[id,challengeId]),
  reserveOwnerLoginCheck:({tokenHash})=>call('native_owner_login_otp_claim',[tokenHash]),
  releaseOwnerLoginCheck:({id,claimId})=>call('native_owner_login_otp_release',[id,claimId]),
  consumeOwnerLoginOtp:({id,claimId,uid})=>call('native_owner_login_otp_consume',[id,claimId,uid]),
 };
 const store={
  async issue({kind,uid,proofId,credentialVersion,tokenHash}){
   if(kind==='agent'&&proofId===null)return call('native_agent_session_issue',[uid,credentialVersion,tokenHash]);
   if(kind==='owner')return call('native_owner_session_issue',[uid,proofId,credentialVersion,tokenHash]);
   return false;
  },
  async find(hash){return await call('native_agent_session_find',[hash])??await call('native_owner_session_find',[hash]);},
  async revoke(hash){return (await call('native_agent_session_revoke',[hash]))===true||(await call('native_owner_session_revoke',[hash]))===true;}
 };
 const ownerAdmission={
  ready:()=>ready()===true,
  async admit({claim,proof,verifiedPhone}){
   if(ready()!==true||!claim||proof?.verified!==true||proof.challengeId!==claim.challengeId||
    phone(proof.phoneNumber)!==phone(verifiedPhone)||phoneDigest(secret,verifiedPhone)!==claim.phoneHash)throw fail(403);
   const uid='teyza-vps-phone-'+claim.id;
   const r=await call('native_admit_verified_phone',[claim.id,claim.claimId,uid,verifiedPhone,claim.phoneHash,claim.challengeId]);
   if(r?.status===409&&r.reason==='assisted_review')return {state:'assisted_review'};
   if(r?.status!==200||typeof r.proofId!=='string')throw fail([400,409,429].includes(r?.status)?r.status:503);
   return {state:'draft',uid,proofId:r.proofId};
  },
  async status(uid){
   if(ready()!==true||await eligible(uid)!==true)throw fail(403);
   // Use existing canonical final projection; do not infer approval from OTP.
   const r=await call('native_owner_final_status',[uid]);
   const x=r?.result;
   if(r?.status!==200||x?.schema!==1||!['not_submitted','pending_review','needs_correction','rejected','withdrawn','approved','verification_expired'].includes(x.state)||x.businessApproved!==(x.state==='approved')||typeof x.membershipActive!=='boolean'||(x.membershipActive&&!x.businessApproved))throw fail(r?.status===403?403:503);
   return {status:200,result:{schema:1,state:x.state,registrationStage:x.state==='not_submitted'?'phone_verified':x.state,businessApproved:x.businessApproved,membershipActive:x.membershipActive,...(Number.isSafeInteger(x.revision)?{revision:x.revision}:{}),...(x.businessApproved&&x.profile&&typeof x.profile==='object'?{profile:x.profile,registrationId:x.registrationId}: {})}};
  }
 };
 const verifiedPhone=async uid=>{
  const number=phone(await call('native_owner_phone',[uid]));
  const b=await repository.ownerSessionBinding(uid);
  if(!b||b.uid!==uid||b.phoneHash!==phoneDigest(secret,number))throw fail(403);
  return number;
 };
 return {repository,store,eligible,ownerAdmission,verifiedPhone};
}
module.exports={createPgPendingRegistration};
