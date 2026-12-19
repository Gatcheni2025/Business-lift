'use strict';
const {createHash}=require('node:crypto');
const token=/^vps1\.[A-Za-z0-9_-]{43}$/;
const uid=/^teyza-vps-phone-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const deny=()=>Object.assign(Error('Secure registration unavailable.'),{status:401});
function isNativeOwnerPrincipal(v){
 return v?.authKind==='vps_native'&&typeof v.uid==='string'&&uid.test(v.uid)&&v.providerId==='teyza.phone'&&
 v.provider==='phone'&&v.providerSubject===v.uid&&v.email===null&&v.emailVerified===false&&v.phoneVerified===true&&
 typeof v.intakeId==='string'&&uuid.test(v.intakeId)&&!Object.hasOwn(v,'firebaseUid');
}
// Existing social verifier remains untouched. No Firebase API call, fallback,
// fabricated Firebase UID field or synthetic email for an opaque VPS token.
function createNativeAwareVerifier({socialVerify,lookupNative,enabled=()=>false}={}){
 if(typeof socialVerify!=='function'||typeof lookupNative!=='function'||typeof enabled!=='function')throw Error('Verified registration identity required');
 return async value=>{
  if(typeof value==='string'&&value.startsWith('vps1.')){
   if(enabled()!==true||!token.test(value))throw deny();
   const row=await lookupNative(createHash('sha256').update(value).digest('hex'));
   if(row?.kind!=='owner'||!uid.test(row.uid??'')||!uuid.test(row.intakeId??''))throw deny();
   return Object.freeze({authKind:'vps_native',uid:row.uid,intakeId:row.intakeId,providerId:'teyza.phone',provider:'phone',providerSubject:row.uid,email:null,emailVerified:false,phoneVerified:true});
  }
  return socialVerify(value);
 };
}
function nativeIds(v){
 if(!isNativeOwnerPrincipal(v))throw deny();
 return [v.uid,v.providerId,v.providerSubject,null];
}
module.exports={isNativeOwnerPrincipal,createNativeAwareVerifier,nativeIds};
