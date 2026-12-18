'use strict';
function isPhonePrincipal(v){
 return v?.providerId==='teyza.phone'&&v.provider==='phone'&&v.email===null&&v.emailVerified===false&&v.phoneVerified===true&&typeof v.firebaseUid==='string'&&v.providerSubject===v.firebaseUid;
}
function createRegistrationVerifier({socialVerify,identity}){
 if(typeof socialVerify!=='function'||!identity)throw Error('Existing social and phone verification required.');
 return async token=>{
  // Never infer trust from decoded but unverified claims: the phone adapter
  // rechecks the token, current Firebase user and existing private binding.
  let socialError;
  try{return await socialVerify(token);}catch(e){socialError=e;}
  if(socialError?.status!==401)throw socialError;
  const u=await identity.verify(token);
  if(u.signInProvider!=='custom'||!await identity.accountEnabled(u.uid))throw socialError;
  return Object.freeze({firebaseUid:u.uid,providerId:'teyza.phone',provider:'phone',providerSubject:u.uid,email:null,emailVerified:false,phoneVerified:true});
 };
}
module.exports={isPhonePrincipal,createRegistrationVerifier};
