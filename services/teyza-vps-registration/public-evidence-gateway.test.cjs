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
