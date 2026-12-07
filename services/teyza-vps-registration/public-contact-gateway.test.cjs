'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPublicIntake,PREFIX,NOTICE}=require('./public-contact-gateway.cjs');
const now=Date.now(),a={firebaseUid:'owner-a',provider:'google',providerId:'google.com',providerSubject:'subject-a',email:'a@example.invalid',emailVerified:true},b={firebaseUid:'owner-b',provider:'apple',providerId:'apple.com',providerSubject:'subject-b',email:'b@example.invalid',emailVerified:true};
const ta='a'.repeat(30),tb='b'.repeat(30),sid='VE'+'a'.repeat(32),phone='+27820000470';
function fixture(enabled=true){
 const queries=[],sent=[],admitted=new Set();let reads=0,verifications=0;
 const db={query:async(sql,args)=>{
  queries.push({sql,args});
  if(sql.includes('public_contact_admit(')){admitted.add(args[1]);return {rows:[{response:{status:200,result:{schema:1,status:'pending_identity_review',registrationCreated:false,merchantAccess:false}}}]};}
  if(sql.includes('public_contact_admitted('))return {rows:[{admitted:admitted.has(args[0])}]};
  if(sql.includes('public_phone_reserve'))return {rows:[{response:{status:200,expiresAt:now+300000}}]};
  if(sql.includes('public_phone_claim')||sql.includes('public_phone_finish'))return {rows:[{response:{status:200}}]};
  if(sql.includes('public_phone_status'))return {rows:[{response:{status:200,verified:false,last4:null}}]};
  throw Error('Unexpected query');
 }};
 const gate=createPublicIntake({db,enabled,clock:()=>now,verify:async token=>{verifications++;if(token===ta)return a;if(token===tb)return b;throw Object.assign(Error('Invalid'),{status:401});},
 twilio:{start:async n=>{sent.push(['start',n]);return sid;},check:async(n,s,c)=>{sent.push(['check',n,s,c]);return true;}}});
 const request=(action,token,body,extra={})=>gate({url:PREFIX+action,method:action==='/readiness'?'GET':'POST',remoteAddress:'127.0.0.1',headers:{origin:'https://teyza.co.za',...(token?{authorization:'Bearer '+token}:{}),'content-type':'application/json','content-length':body===undefined?'0':String(Buffer.byteLength(JSON.stringify(body)))},readJson:async()=>{reads++;return body;},...extra});
 return {request,queries,sent,counts:()=>({reads,verifications})};
}
test('closed by default; public readiness contains no invitation or full registration flag',async()=>{
 const f=fixture(false);assert.equal((await f.request('/readiness')).status,404);assert.equal((await f.request('/intake',ta,{intent:'new_business'})).status,404);assert.deepEqual(f.counts(),{reads:0,verifications:0});
 const g=fixture();const r=await g.request('/readiness');assert.deepEqual(r.body,{schema:1,publicContactEnabled:true,publicRegistrationEnabled:false,phoneProvider:'twilio',noticeVersion:NOTICE});
 assert.equal((await g.request('/upload',ta,{})).status,404);assert.equal((await g.request('/payment',ta,{})).status,404);assert.equal(g.queries.length,0);
});
test('multiple owners admitted with original social identity, explicit consent, no invitation',async()=>{
 const f=fixture(),input={intent:'new_business',noticeVersion:NOTICE,consent:true};
 assert.equal((await f.request('/intake',null,input)).status,401);assert.equal(f.counts().reads,0);
 assert.equal((await f.request('/intake','x'.repeat(30),input)).status,401);assert.equal(f.counts().reads,0);
 assert.equal((await f.request('/intake',ta,{...input,consent:false})).status,400);
 assert.equal((await f.request('/intake',ta,{...input,uid:'owner-b'})).status,400);
 assert.equal((await f.request('/phone/send',tb,{phone,consent:true})).status,403);assert.equal(f.sent.length,0);
 assert.equal((await f.request('/intake',ta,input)).status,200);assert.equal((await f.request('/intake',tb,input)).status,200);
 const sent=await f.request('/phone/send',ta,{phone,consent:true});assert.equal(sent.status,200);
 const confirmation={phone,challengeId:sent.body.challengeId,code:'123456'};
 assert.equal((await f.request('/phone/confirm',tb,confirmation)).status,409);assert.equal(f.sent.length,1);
 const result=await f.request('/phone/confirm',ta,confirmation);assert.equal(result.body.status,'phone_verified');assert.equal(result.body.merchantAccess,false);
 assert.equal((await f.request('/phone/confirm',ta,confirmation)).status,409);
 assert(f.queries.every(q=>q.sql.includes('teyza_registration.public_')));
 assert(!JSON.stringify(f.queries).includes('123456'));
});
test('wrong origin and body shape fail closed; repeated owner requests rate limited',async()=>{
 const f=fixture(),input={intent:'new_business',noticeVersion:NOTICE,consent:true};
 const wrong=await f.request('/intake',ta,input,{headers:{origin:'https://other.invalid'}});assert.equal(wrong.status,403);
 for(let i=0;i<12;i++)assert.equal((await f.request('/intake',ta,input)).status,200);
 assert.equal((await f.request('/intake',ta,input)).status,429);
 assert.equal((await f.request('/intake',tb,input)).status,200);
});
