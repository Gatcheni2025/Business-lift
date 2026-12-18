'use strict';
// Composition only: startup callers must explicitly supply the accepted
// private VPS adapters. No automatic Firebase, Twilio or Paystack calls on import.
const {createPgRepository}=require('./pg-repository.cjs');
const {createFirebaseIdentity}=require('./firebase-identity.cjs');
const {createPhoneIntakeAdapter}=require('./phone-intake-adapter.cjs');
const {createOwnerPasswords,hashPassword}=require('./owner-password.cjs');
const {createOwnerOtpLogin}=require('./owner-otp-login.cjs');
const {createTwilioVerify}=require('./twilio-verify.cjs');
const {createAgentAssist}=require('./case-contract.cjs');
const {createAgentHttp}=require('./http-gateway.cjs');
const {randomBytes}=require('node:crypto');
async function createAgentRuntime({pool,auth,projectId,secret,twilio,directVerifyServiceSid,
 ownerEligible,requestSource,accepted=()=>false}={}){
 if(!pool?.connect||typeof pool.query!=='function'||typeof ownerEligible!=='function'||typeof requestSource!=='function'||
 typeof accepted!=='function'||!(/^[a-f0-9]{64}$/.test(secret??'')))throw Error('Runtime dependencies incomplete');
 if(!/^AC[0-9a-fA-F]{32}$/.test(twilio?.accountSid??'')||!/^VA[0-9a-fA-F]{32}$/.test(directVerifyServiceSid??'')||twilio?.serviceSid===directVerifyServiceSid)
  throw Error('Separate agent Verify service required');
 const repo=createPgRepository(pool,secret);
 const identity=createFirebaseIdentity({auth,projectId,repository:repo,ownerEligible,secret});
 const otp=createTwilioVerify({...twilio,approvedConfiguration:true});
 // Call only the non-SMS metadata endpoint, and require an independent
 // service binding before making readiness visible.
 if(!await otp.preflight())throw Error('Agent Verify service check failed');
 const ready=()=>accepted()===true;
 const registrationAdapter=createPhoneIntakeAdapter({auth,db:pool,identity,secret,ready});
 const ownerPasswords=createOwnerPasswords({repository:repo,verifyRecentOwnerOtp:identity.verifyRecentOwnerOtp,
  issueSession:identity.issueSession,accountEnabled:identity.accountEnabled,secret,
  dummyHash:await hashPassword(randomBytes(32).toString('hex')),ready});
 const ownerOtpLogin=createOwnerOtpLogin({repository:repo,otp,secret,accountEnabled:identity.accountEnabled,issueSession:identity.issueSession,ready});
 const agentProfile=async token=>{
  const v=await identity.verify(token);
  if(v.signInProvider!=='password'||!v.emailVerified||typeof v.email!=='string')return null;
  const r=(await pool.query("SELECT auth_uid,email,phone_hash,state FROM teyza_agent_assist.agent_profiles WHERE auth_uid=$1 AND state='approved'",[v.uid])).rows[0];
  if(!r||r.auth_uid!==v.uid||r.email!==v.email.trim().toLowerCase())return null;
  return {uid:v.uid,status:r.state,emailVerified:true,provisionedByAdmin:true,phoneHash:r.phone_hash};
 };
 // Administration uses the installed independent VPS staff-session routes;
 // Firebase tokens never confer staff/admin authority.
 const handle=createAgentAssist({verify:identity.verify,agentProfile,adminProfile:async()=>null,
  repository:repo,registrationAdapter,otp,ownerPasswords,ownerOtpLogin,secret});
 return {handle,server:createAgentHttp({handle,requestSource}),identity};
}
module.exports={createAgentRuntime};
