'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createGateway,createServer,readiness}=require('./registration-gateway.cjs');
const prefix='/api/registration/v1',token='Bearer '+ 'a'.repeat(30);
function fixture(overrides={}){
 let verified=0,reads=0;const view={registrationId:'fixture',status:'pending_review',schema:1,revision:3,details:{legalType:'individual'}};
 const handle=createGateway({pool:{},verify:async()=>{verified++;return {firebaseUid:'fixture-uid'};},
  resolveOwner:async()=>({ownerId:'fixture-owner'}),readRegistration:async(_,actor,opts)=>{reads++;assert.equal(actor.ownerId,'fixture-owner');return opts.receipt?{submitted:true,status:'pending_review'}:view;},...overrides});
 return {handle,counts:()=>({verified,reads}),view};
}
const request=(url,headers={},method='GET')=>({url,headers,method,remoteAddress:'127.0.0.1'});
test('Stage 1 remains non-collecting and rejects every mutation or unknown path before authentication',async()=>{
 const f=fixture();
 assert.deepEqual((await f.handle(request(prefix+'/readiness'))).body,readiness());
 assert.equal(readiness().enabled,false);
 assert(Object.values(readiness().capabilities).every(v=>v===false));
 for(const path of ['/draft','/submit','/phone/permit','/step/location','/card/start'])assert.equal((await f.handle(request(prefix+path,{authorization:token},'POST'))).status,404);
 assert.equal((await f.handle(request(prefix+'/progress',{authorization:token},'POST'))).status,405);
 assert.equal((await f.handle(request(prefix+'/progress?owner=other',{authorization:token}))).status,404);
 assert.deepEqual(f.counts(),{verified:0,reads:0});
});
test('Reject cross-origin, missing token and unexpected bodies; owner scope comes from verified identity',async()=>{
 const f=fixture();
 assert.equal((await f.handle(request(prefix+'/progress',{origin:'https://example.invalid',authorization:token}))).status,403);
 assert.equal((await f.handle(request(prefix+'/progress'))).status,401);
 assert.equal((await f.handle(request(prefix+'/progress',{authorization:token,'content-length':'100'}))).status,400);
 assert.equal((await f.handle(request(prefix+'/progress',{authorization:token,origin:'https://teyza.co.za'}))).body.registrationId,'fixture');
 assert.equal((await f.handle(request(prefix+'/receipt',{authorization:token}))).body.submitted,true);
 assert.equal((await f.handle(request('/v1/owner-registration-status',{authorization:token}))).body.status,'pending_review');
 assert.deepEqual(f.counts(),{verified:3,reads:3});
});
test('Unknown owner or disconnected historic feed never becomes unregistered or approved',async()=>{
 const f=fixture({readRegistration:async()=>null});
 assert.deepEqual((await f.handle(request('/v1/owner-registration-status',{authorization:token}))).body,{schema:1,status:'unavailable'});
 assert.equal((await f.handle(request(prefix+'/progress',{authorization:token}))).status,409);
 const fail=fixture({verify:async()=>{throw Object.assign(Error('private provider detail'),{status:401});}});
 const result=await fail.handle(request(prefix+'/progress',{authorization:token}));
 assert.equal(result.status,401);assert(!JSON.stringify(result).includes('private provider'));
 const approved=fixture({readRegistration:async()=>({status:'approved'})});
 assert.equal((await approved.handle(request('/v1/owner-registration-status',{authorization:token}))).body.status,'account_review');
});
test('Rate limits and HTTP cache/security headers',async()=>{
 const f=fixture({maxPerMinute:1});
 assert.equal((await f.handle(request(prefix+'/progress',{authorization:token}))).status,200);
 assert.equal((await f.handle(request(prefix+'/progress',{authorization:token}))).status,429);
 const server=createServer(f.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const r=await fetch('http://127.0.0.1:'+server.address().port+prefix+'/readiness');
  assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store, max-age=0');
  assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.equal((await r.json()).enabled,false);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
