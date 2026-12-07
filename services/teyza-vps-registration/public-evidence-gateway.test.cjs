'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createPublicEvidence,PREFIX}=require('./public-evidence-gateway.cjs');
const a={firebaseUid:'owner-a',provider:'google',providerId:'google.com',providerSubject:'sub-a',email:'a@example.invalid',emailVerified:true};
const b={...a,firebaseUid:'owner-b',providerSubject:'sub-b',email:'b@example.invalid'};
const now=Date.now(),token='a'.repeat(30),tokenB='b'.repeat(30),id=crypto.randomUUID();
function fixture(opts={}){
 const queries=[];let reads=0,scans=0;
 const db={query:async(q,args)=>{
  queries.push({q,args});
  if(q.includes('public_contact_admitted'))return {rows:[{admitted:args[0]===a.firebaseUid}]};
  if(q.includes('public_real_attestation_status'))return {rows:[{response:{status:200,result:{schema:1,businessApproved:false,publicRegistrationEnabled:false,state:'awaiting_review'}}}]};
  if(q.includes('public_real_evidence_context'))return {rows:[{response:{status:403}}]};
  throw Error('Unexpected SQL');
 }};
 const handler=createPublicEvidence({db,verify:async t=>t===token?a:b,processImage:async()=>{scans++;return Buffer.alloc(10);},encryptionKey:Buffer.alloc(32),enabled:true,adminReviewReady:true,retentionReady:true,clock:()=>now,...opts});
 const req=(action,t,body,extra={})=>{const bytes=body===undefined?Buffer.alloc(0):Buffer.from(JSON.stringify(body));return handler({url:PREFIX+'/'+action,method:action.endsWith('readiness')?'GET':'POST',headers:{origin:'https://teyza.co.za',...(t?{authorization:'Bearer '+t}:{}),'content-type':'application/json','content-length':String(bytes.length)},readBytes:async()=>{reads++;return bytes;},...extra});};
 return {req,queries,counts:()=>({reads,scans})};
}
test('entry readiness requires all live gates, current identity and public admission; never reads unpermitted documents',async()=>{
 for(const opts of [{enabled:false},{adminReviewReady:false},{retentionReady:false}]){
  const f=fixture(opts);assert.equal((await f.req('entry-readiness',token)).status,404);assert.equal(f.queries.length,0);
 }
 const f=fixture();assert.equal((await f.req('entry-readiness',null)).status,401);
 assert.equal((await f.req('entry-readiness',tokenB)).status,403);
 assert.equal((await f.req('entry-readiness',token)).status,200);
 assert.equal((await f.req('upload',token,{fixture:true})).status,403);
 assert.equal((await f.req('upload',tokenB,{fixture:true})).status,403);
 assert.equal((await f.req('entry-save',token,{uid:'owner-b'})).status,400);
 assert.equal((await f.req('approve',token,{})).status,404);
 assert.equal((await f.req('payment',token,{})).status,404);
 assert.equal(f.counts().scans,0);
 assert(f.queries.every(x=>x.q.includes('teyza_registration.public_')));
});

test('Native final status uses verified owner identity and no body; never grants approval',async()=>{
 const queries=[],db={query:async(q,args)=>{queries.push({q,args});return {rows:[{response:args[0]===a.firebaseUid?{status:200,result:{schema:1,state:'pending_review',revision:1,businessApproved:false,membershipActive:false,reason:'private'}}:{status:403}}]};}};
 const f=fixture({db,finalReady:true,membershipReady:true,paymentsReady:true,paymentService:{start:async()=>{throw Error('unexpected payment');},lookup:async()=>{throw Error('unexpected payment');}}});
 const get=(t,origin)=>f.req('final-status',t,undefined,{method:'GET',headers:{...(t?{authorization:'Bearer '+t}:{}),...(origin?{origin}:{})}});
 assert.equal((await get(null)).status,401);
 assert.equal((await get(token,'https://other.example')).status,403);
 assert.equal((await get(tokenB)).status,403);
 assert.deepEqual((await get(token)).body,{schema:1,state:'pending_review',revision:1,businessApproved:false,membershipActive:false});
 assert(queries.every(q=>q.q.includes('public_final_status')));
 assert.deepEqual(queries.at(-1).args,[a.firebaseUid,a.providerId,a.providerSubject,a.email]);
 assert.equal(f.counts().reads,0);
 assert.equal((await f.req('final-submit',token,undefined,{method:'GET',headers:{authorization:'Bearer '+token}})).status,405);
 assert.equal((await fixture().req('final-status',token,undefined,{method:'GET'})).status,404);
});
