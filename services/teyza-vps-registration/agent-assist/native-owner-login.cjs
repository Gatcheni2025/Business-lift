'use strict';
const {randomBytes}=require('node:crypto');
const {phone,phoneDigest}=require('./case-contract.cjs');
const {createOwnerPasswords,hashPassword}=require('./owner-password.cjs');
const {createOwnerOtpLogin}=require('./owner-otp-login.cjs');
// Adapter for the existing tested OTP/password contracts. No custom-token
// exchange or external identity provider. The native routes must expose
// sessionToken only and must not share the old Firebase client endpoint.
async function createNativeOwnerLogin({sessions,repository,otp,secret,ownerEligible,verifiedPhone,approvedOwnerEligible=async()=>false,ready=()=>false,now=Date.now}={}){
 if(!sessions||!repository||!otp||typeof ownerEligible!=='function'||typeof verifiedPhone!=='function'||
 typeof ready!=='function'||typeof secret!=='string'||!(/^[a-f0-9]{64}$/.test(secret)))throw Error('Native owner login dependencies required');
 const accountEnabled=async (uid,approvedOnly=false)=>(await ownerEligible(uid))===true&&(!approvedOnly||(await approvedOwnerEligible(uid))===true);
 const issueSession=async({uid,otpProofId,credentialVersion,approvedOnly=false})=>{if(approvedOnly&&!await accountEnabled(uid,true))return null;return sessions.issue({kind:'owner',uid,proofId:otpProofId??null,credentialVersion:credentialVersion??null});};
 const verifyRecentOwnerOtp=async token=>{
  const s=await sessions.verify(token,'owner');
  if(!s.proofId||!Number.isFinite(s.authTimeMs)||s.authTimeMs>now()+30000||s.authTimeMs<now()-300000||
     !await repository.validSessionProof(s.uid,s.proofId,'initial_password'))throw Error('Fresh OTP required');
  const number=phone(await verifiedPhone(s.uid));
  const b=await repository.ownerSessionBinding(s.uid);
  if(!b||b.uid!==s.uid||b.phoneHash!==phoneDigest(secret,number))throw Error('Owner binding unavailable');
  return {uid:s.uid,otpProofId:s.proofId,phoneNumber:number};
 };
 const passwords=createOwnerPasswords({repository,verifyRecentOwnerOtp,issueSession,accountEnabled,secret,
 dummyHash:await hashPassword(randomBytes(32).toString('hex')),ready});
 const login=createOwnerOtpLogin({repository,otp,secret,accountEnabled,issueSession,ready});
 const rename=r=>{
  if(r?.status!==200||typeof r.result?.customToken!=='string')return r;
  const {customToken,...rest}=r.result;return {status:200,result:{...rest,sessionToken:customToken}};
 };
 const unavailable=()=>({status:503,result:{schema:1,message:'Native owner sign-in unavailable.'}});
 return {
  ready:()=>ready()===true&&login.ready()===true,
  async setup(input){return ready()===true?passwords.initial(input):unavailable();},
  async password(input){return ready()===true?rename(await passwords.login(input)):unavailable();},
  async startOtp(input){return ready()===true?login.start(input):unavailable();},
  async confirmOtp(input){return ready()===true?rename(await login.confirm(input)):unavailable();},
 };
}
// Existing pilot evidence is the sole source for the verified number;
// compare its HMAC against the bound owner before accepting it.
function createVerifiedPhoneLookup(pool,secret){
 if(!pool||typeof pool.query!=='function'||typeof secret!=='string'||!(/^[a-f0-9]{64}$/.test(secret)))throw Error('Private phone lookup dependencies required');
 return async uid=>{
  const r=await pool.query(`SELECT b.phone_hash,p.phone FROM teyza_agent_assist.owner_bindings b
   JOIN teyza_registration.pilot_phone_challenges p ON p.intake_id=b.intake_id
   WHERE b.uid=$1 AND b.state='verified_phone' AND p.state='verified' AND p.verification_provider='twilio'
   AND p.verification_purpose='primary' ORDER BY p.verified_at DESC LIMIT 2`,[uid]);
  if(r.rows.length!==1||phoneDigest(secret,r.rows[0].phone)!==r.rows[0].phone_hash)throw Error('Verified phone binding unavailable');
  return phone(r.rows[0].phone);
 };
}
module.exports={createNativeOwnerLogin,createVerifiedPhoneLookup};
