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

test('real entry has a separate disabled-by-default gate and never enables evidence upload',async()=>{
 const calls=[],now=Date.now(),verify=async()=>({firebaseUid:uid,emailVerified:true});
 const deps={allowedUidHash,verify,service:{status:async()=>({syntheticOnly:false}),reviewStatus:async()=>({}),upload:async()=>{throw Error('must not upload');},search:async()=>({}),saveClaim:async()=>({}),submit:async()=>({}),withdraw:async()=>({})},
  invitation:async k=>k===key?{schema:1,enabled:true,businessPilotEnabled:true,phonePilotEnabled:true,phoneProvider:'twilio',whatsappPilotEnabled:true,publicRegistrationEnabled:false,expiresAt:now+60000}:null,
  attestation:async(action,token,body)=>{calls.push({action,body});return {schema:1,businessApproved:false,publicRegistrationEnabled:false,state:'not_attested'};}};
 const make=(gateway,action,{method='GET',auth=true,inv=key,origin='https://teyza.co.za',body=null}={})=>{
  const bytes=body===null?Buffer.alloc(0):Buffer.from(JSON.stringify(body));
  return gateway({url:PREFIX+'/'+action,method,headers:{origin,'x-teyza-pilot-key':inv,...(auth?{authorization:'Bearer '+'a'.repeat(30)}:{}),'content-type':'application/json','content-length':String(bytes.length)},readBytes:async()=>bytes});
 };
 const closed=createGateway(deps);
 assert.equal((await make(closed,'entry-availability',{auth:false})).status,404);
 const open=createGateway({...deps,entryEnabled:true});
 assert.equal((await make(open,'entry-availability',{auth:false,inv:'b'.repeat(64)})).status,404);
 assert.equal((await make(open,'entry-availability',{auth:false,origin:'https://other.invalid'})).status,403);
 const availability=await make(open,'entry-availability',{auth:false});assert.equal(availability.status,200);assert.equal(availability.body.syntheticOnly,false);assert.equal(availability.body.phoneProvider,'twilio');assert.equal(calls.length,0);
 assert.equal((await make(open,'entry-readiness',{auth:false})).status,401);
 assert.equal((await make(open,'entry-readiness')).status,200);
 assert.equal((await make(open,'entry-save',{method:'POST',body:{details:{},noticeVersion:'real-evidence-pilot-v1',genuine:true,consent:true}})).status,200);
 assert.equal((await make(open,'entry-save',{method:'POST',body:{details:{},syntheticOnly:true}})).status,400);
 assert.equal((await make(open,'upload',{method:'POST',body:{}})).status,404);
 assert.deepEqual(calls.map(x=>x.action),['status','save']);
 const wrong=createGateway({...deps,entryEnabled:true,verify:async()=>({firebaseUid:'wrong',emailVerified:true})});
 assert.equal((await make(wrong,'entry-readiness')).status,403);
 assert.equal(calls.length,2);
 const noTwilio=createGateway({...deps,entryEnabled:true,invitation:async()=>({schema:1,enabled:true,businessPilotEnabled:true,publicRegistrationEnabled:false,expiresAt:now+60000})});
 assert.equal((await make(noTwilio,'entry-availability',{auth:false})).status,404);
});
