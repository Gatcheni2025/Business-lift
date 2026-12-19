'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createNativeAwareVerifier,isNativeOwnerPrincipal,nativeIds}=require('./native-evidence-principal.cjs');
const token='vps1.'+'a'.repeat(43),uid='teyza-vps-phone-00000000-0000-0000-0000-000000000001',intakeId='00000000-0000-0000-0000-000000000002';
test('native evidence never calls Firebase or fabricates a Firebase principal',async()=>{
 let native=0,social=0;
 const verify=createNativeAwareVerifier({socialVerify:async x=>{social++;return {firebaseUid:x}},lookupNative:async hash=>{native++;assert.equal(hash,createHash('sha256').update(token).digest('hex'));return {kind:'owner',uid,intakeId};},enabled:()=>true});
 const v=await verify(token);
 assert.equal(isNativeOwnerPrincipal(v),true);assert.deepEqual(nativeIds(v),[uid,'teyza.phone',uid,null]);assert.equal('firebaseUid' in v,false);
 assert.equal(native,1);assert.equal(social,0);
 await assert.rejects(verify('vps1.invalid'),{status:401});assert.equal(social,0);
 assert.deepEqual(await verify('social-token'),{firebaseUid:'social-token'});assert.equal(social,1);
});
test('disabled, agent or incorrectly bound native session does not use social fallback',async()=>{
 let n=0;const socialVerify=async()=>{n++;},lookupNative=async()=>({kind:'agent',uid,intakeId});
 await assert.rejects(createNativeAwareVerifier({socialVerify,lookupNative})(token),{status:401});
 await assert.rejects(createNativeAwareVerifier({socialVerify,lookupNative,enabled:()=>true})(token),{status:401});
 assert.equal(n,0);assert.equal(isNativeOwnerPrincipal({authKind:'vps_native',uid,providerId:'teyza.phone',email:'fake@example.invalid'}),false);
});
