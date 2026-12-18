'use strict';
const {phone,phoneDigest}=require('./case-contract.cjs');
const PROJECT='business-lift-3c19c';
const uidValid=uid=>typeof uid==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(uid);
const proofValid=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const deny=()=>Object.assign(Error('Sign-in unavailable.'),{status:401});
// Pass only a server-initialized Admin Auth instance for the existing
// Firebase project. This adapter never creates, re-enables or merges users.
// Existing-account/deletion/registration eligibility is a separate mandatory
// VPS policy, not inferred from possession of a Firebase token.
function createFirebaseIdentity({auth,projectId,repository,ownerEligible,secret,now=Date.now}){
 if(projectId!==PROJECT||!auth||typeof auth.verifyIdToken!=='function'||typeof auth.getUser!=='function'||typeof auth.createCustomToken!=='function'||!repository||typeof ownerEligible!=='function'||typeof secret!=='string'||secret.length<32)throw Error('Firebase owner identity dependencies incomplete.');
 async function user(uid){
  if(!uidValid(uid))throw deny();
  const u=await auth.getUser(uid);
  if(u?.uid!==uid||u.disabled!==false)throw deny();
  return u;
 }
 async function verify(bearer){
  if(typeof bearer!=='string'||!bearer||bearer.length>12000)throw deny();
  const d=await auth.verifyIdToken(bearer,true);
  if(d?.aud!==PROJECT||d.iss!=='https://securetoken.google.com/'+PROJECT||d.sub!==d.uid||!uidValid(d.uid)||d.firebase?.tenant)throw deny();
  const u=await user(d.uid);
  return {uid:u.uid,disabled:false,signInProvider:d.firebase?.sign_in_provider,email:u.email,emailVerified:u.emailVerified===true,phoneNumber:u.phoneNumber,authTimeMs:d.auth_time*1000,proofId:d.teyza_agent_otp};
 }
 async function binding(uid){
  const u=await user(uid),b=await repository.ownerSessionBinding(uid);
  if(!b||b.uid!==uid||!u.phoneNumber||phoneDigest(secret,u.phoneNumber)!==b.phoneHash||!await ownerEligible(uid,b))throw deny();
  return {u,b};
 }
 async function accountEnabled(uid){try{await binding(uid);return true;}catch{return false;}}
 async function issueSession({uid,otpProofId,credentialVersion}){
  const {b}=await binding(uid);
  const otp=proofValid(otpProofId),password=Number.isInteger(credentialVersion)&&credentialVersion>0;
  if(otp===password)throw deny();
  if(otp&&!await repository.validSessionProof(uid,otpProofId))throw deny();
  if(password&&b.credentialVersion!==credentialVersion)throw deny();
  // Claims are created here, not accepted from an agent or owner request.
  return auth.createCustomToken(uid,otp?{teyza_agent_otp:otpProofId}:{teyza_agent_password:true});
 }
 async function verifyRecentOwnerOtp(bearer){
  const identity=await verify(bearer);
  if(identity.signInProvider!=='custom'||!proofValid(identity.proofId)||!Number.isFinite(identity.authTimeMs)||identity.authTimeMs>now()+30000||identity.authTimeMs<now()-300000)throw deny();
  const {u}=await binding(identity.uid);
  if(!await repository.validSessionProof(identity.uid,identity.proofId,'initial_password'))throw deny();
  return {uid:u.uid,otpProofId:identity.proofId,phoneNumber:phone(u.phoneNumber)};
 }
 return {verify,accountEnabled,issueSession,verifyRecentOwnerOtp};
}
module.exports={createFirebaseIdentity};
