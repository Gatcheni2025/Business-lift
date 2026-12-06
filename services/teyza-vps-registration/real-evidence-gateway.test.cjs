'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createGateway,PREFIX}=require('./real-evidence-gateway.cjs');
const uid='real-fixture',allowedUidHash=crypto.createHash('sha256').update(uid).digest('hex'),key='a'.repeat(64);
function fixture({enabled=true,allowed=true,permit=true}={}){
 let read=0,uploads=0;
 const service={status:async()=>{if(!permit)throw Object.assign(Error('No permit'),{status:403});return {syntheticOnly:false};},
  reviewStatus:async()=>({state:'draft'}),upload:async()=>{uploads++;return {saved:true};},search:async()=>({}),saveClaim:async()=>({}),submit:async()=>({}),withdraw:async()=>({})};
 const gateway=createGateway({enabled,allowedUidHash,service,verify:async()=>({firebaseUid:allowed?uid:'other',emailVerified:true}),invitation:async()=>({schema:1,enabled:true,businessPilotEnabled:true,publicRegistrationEnabled:false,expiresAt:Date.now()+60000})});
 const req=(action,over={})=>gateway({url:PREFIX+'/'+action,method:'POST',headers:{origin:'https://teyza.co.za','x-teyza-pilot-key':key,authorization:'Bearer '+'a'.repeat(30),'content-type':'image/png','content-length':'6','x-teyza-evidence-slot':'selfie','x-teyza-evidence-kind':'selfie','x-teyza-evidence-consent':'true'},readBytes:async()=>{read++;return Buffer.alloc(6,1);},...over});
 return {req,counts:()=>({read,uploads})};
}
test('disabled, uninvited, wrong identity and missing permit never read evidence',async()=>{
 for(const config of [{enabled:false},{allowed:false},{permit:false}]){
  const f=fixture(config);assert([403,404].includes((await f.req('upload')).status));assert.deepEqual(f.counts(),{read:0,uploads:0});
 }
 const f=fixture();assert.equal((await f.req('upload',{headers:{}})).status,404);assert.equal(f.counts().read,0);
});
test('real upload is separate, authenticated and passed once to trusted scanner adapter',async()=>{
 const f=fixture();assert.equal((await f.req('upload')).status,200);assert.deepEqual(f.counts(),{read:1,uploads:1});
 assert.equal((await f.req('sample')).status,404);
});
