'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createGateway,PREFIX}=require('./synthetic-evidence-pilot-gateway.cjs');
const key='a'.repeat(64),uid='synthetic-uid',token='a'.repeat(40),raw=Buffer.from('synthetic known sample');
function fixture(){
 let reads=0,writes=0,valid=true,owner=uid;
 const service={status:async()=>({status:'draft',province:'KwaZulu-Natal'}),upload:async()=>{writes++;return {status:'draft'};},search:async()=>({status:'suggestions'}),saveClaim:async()=>({status:'draft'})};
 const handle=createGateway({verify:async()=>({firebaseUid:owner,emailVerified:true}),allowedUidHash:crypto.createHash('sha256').update(uid).digest('hex'),
  invitation:async()=>valid?{schema:1,enabled:true,businessPilotEnabled:true,publicRegistrationEnabled:false,expiresAt:10000}:null,
  clock:()=>1000,service,fixtures:Object.fromEntries(['selfie','frontage','legal'].map(s=>[s,{raw}]))});
 const request=(action,body=Buffer.from('{}'),patch={})=>handle({url:PREFIX+'/'+action,method:action==='readiness'?'GET':'POST',
  headers:{origin:'https://teyza.co.za','x-teyza-pilot-key':key,authorization:'Bearer '+token,'content-type':'application/json',
   'content-length':action==='readiness'?'0':String(body.length),...patch},readBytes:async()=>{reads++;return body;}});
 const uploadHeaders={'content-type':'image/png','x-teyza-evidence-slot':'selfie','x-teyza-evidence-kind':'selfie','x-teyza-evidence-consent':'true'};
 return {request,uploadHeaders,counts:()=>({reads,writes}),expire:()=>{valid=false;},other:()=>{owner='other';}};
}
test('private fixture-only transport denies arbitrary upload before persistence and checks current invitation',async()=>{
 const f=fixture();
 assert.equal((await f.request('readiness')).body.syntheticOnly,true);
 assert.equal((await f.request('upload',raw,{...f.uploadHeaders,authorization:''})).status,401);
 assert.equal(f.counts().reads,0);
 assert.equal((await f.request('upload',Buffer.alloc(raw.length,0),f.uploadHeaders)).status,400);
 assert.equal(f.counts().writes,0);
 assert.equal((await f.request('upload',raw,f.uploadHeaders)).status,200);
 assert.equal(f.counts().writes,1);
 f.expire();assert.equal((await f.request('upload',raw,f.uploadHeaders)).status,404);assert.equal(f.counts().writes,1);
});
test('different identity denied and no public approval/payment route exists',async()=>{
 const f=fixture();f.other();
 assert.equal((await f.request('sample',Buffer.from('{"slot":"selfie"}'))).status,403);
 assert.equal((await f.request('upload',raw,f.uploadHeaders)).status,403);
 assert.equal(f.counts().reads,0);assert.equal((await f.request('approve')).status,404);
});

test('synthetic-only search rejects real address or GPS payloads',async()=>{
 const f=fixture();
 assert.equal((await f.request('search',Buffer.from(JSON.stringify({location:{latitude:-29.8,longitude:31.0}})))).status,400);
 assert.equal((await f.request('search',Buffer.from(JSON.stringify({location:{testFixture:true}})))).status,200);
});
