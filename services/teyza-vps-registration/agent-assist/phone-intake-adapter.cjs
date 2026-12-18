'use strict';
const {phone,phoneDigest}=require('./case-contract.cjs');
// Existing Firebase Auth project only. The new UID is server-derived from
// the immutable invitation, not entered by the agent or copied from history.
function createPhoneIntakeAdapter({auth,db,identity,secret,ready=()=>false}){
 if(!auth||!db||!identity||typeof secret!=='string'||secret.length<32)throw Error('Phone admission dependencies missing.');
 const unavailable=()=>({state:'assisted_review'});
 return {
  ready:()=>ready()===true,
  async ownerStatus(uid){
   if(ready()!==true||!await identity.accountEnabled(uid))return {status:403,result:{schema:1,message:'Owner access unavailable.'}};
   const r=(await db.query('SELECT teyza_agent_assist.phone_final_status($1) AS r',[uid])).rows[0]?.r;
   return r?.status===200&&r.result?.schema===1?r:{status:403,result:{schema:1,message:'Owner access unavailable.'}};
  },
  async activate(uid,input){
   if(ready()!==true||!await identity.accountEnabled(uid))return {status:403,result:{schema:1,message:'Owner access unavailable.'}};
   const r=(await db.query('SELECT teyza_agent_assist.request_activation($1,$2,$3,$4,$5) AS r',[uid,input.billingEmail,input.cents,input.termsVersion,input.consent])).rows[0]?.r;
   return r?.status===200&&r.result?.schema===1?r:{status:[400,403,409].includes(r?.status)?r.status:503,result:{schema:1,message:'Activation unavailable. Check approval and membership status.'}};
  },
  async resumeVerifiedPhone({caseId,claimId,agentUid,verifiedPhone,proof}){
   if(ready()!==true||typeof caseId!=='string'||! /^[a-f0-9-]{36}$/.test(caseId)||typeof claimId!=='string'||proof?.verified!==true||phone(proof.phoneNumber)!==phone(verifiedPhone)||typeof proof.challengeId!=='string')return unavailable();
   const uid='teyza-phone-'+caseId,number=phone(verifiedPhone);
   if(uid===agentUid)return unavailable();
   // Check existing accounts, including closed/disabled or differently
   // linked accounts. Do not rebind a number, enable or delete a user.
   try{
    const current=await auth.getUserByPhoneNumber(number);
    if(current.uid!==uid||current.disabled!==false||current.email||current.providerData?.some(x=>x.providerId!=='phone'))return unavailable();
   }catch(e){
    if(e?.code!=='auth/user-not-found')throw e;
    try{const u=await auth.createUser({uid,phoneNumber:number,disabled:false});if(u.uid!==uid)return unavailable();}
    catch{return unavailable();}
   }
   const r=(await db.query('SELECT teyza_agent_assist.admit_verified_phone($1::uuid,$2::uuid,$3,$4,$5,$6) AS r',[caseId,claimId,uid,number,phoneDigest(secret,number),proof.challengeId])).rows[0]?.r;
   if(r?.status!==200)return unavailable();
   // SQL consumed the invitation before minting. A failed token exchange
   // is recovered by a fresh legitimate owner OTP, not another signup.
   const token=await identity.issueSession({uid,otpProofId:r.proofId});
   return {state:'draft',ownerUid:uid,customToken:token,passwordRequired:true,claimCommitted:true};
  }
 };
}
module.exports={createPhoneIntakeAdapter};
