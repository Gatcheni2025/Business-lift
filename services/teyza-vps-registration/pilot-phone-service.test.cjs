'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPilotPhone}=require('./pilot-phone-service.cjs');
const phone='+27712345678',now=Date.now(),apiKey='AIza'+'a'.repeat(35);
function fixture(){
 const identity={firebaseUid:'fixture-uid',provider:'google',providerId:'google.com',providerSubject:'fixture-subject',email:'fixture@example.invalid',emailVerified:true,linkedPhone:null};
 const calls=[],queries=[];
 let reply={localId:identity.firebaseUid,phoneNumber:phone,isNewUser:false,idToken:'private-token'};
 let dbStatus=200;
 const service=createPilotPhone({apiKey,clock:()=>now,verify:async()=>identity,
  db:{query:async(sql,args)=>{queries.push({sql,args});return {rows:[{response:{status:dbStatus,expiresAt:now+300000}}]};}},
  fetchImpl:async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return new Response(JSON.stringify(url.includes('sendVerificationCode')?{sessionInfo:'provider-private-session'}:reply));}});
 const send={idToken:'original-social-token',phone,captcha:'synthetic-captcha-token',consent:true};
 return {service,identity,calls,queries,send,setReply:x=>reply={...reply,...x},setStatus:x=>dbStatus=x};
}
test('server-side quota reservation precedes SMS and confirmation binds original UID',async()=>{
 const f=fixture(),s=await f.service.send(f.send);
 assert.equal(s.status,'sms_sent');assert.equal(s.phone,'••••5678');
 assert.equal(f.queries.length,1);assert.match(f.queries[0].sql,/pilot_phone_reserve/);
 assert.equal(f.calls[0].body.phoneNumber,phone);
 assert(!JSON.stringify(s).includes('provider-private-session'));
 const r=await f.service.confirm({idToken:f.send.idToken,challengeId:s.challengeId,phone,code:'123456'});
 assert.deepEqual(r,{schema:1,status:'phone_verified',phone:'••••5678',registrationCreated:false,merchantAccess:false});
 assert.match(f.queries[1].sql,/pilot_phone_claim/);assert.match(f.queries[2].sql,/pilot_phone_finish/);assert.equal(f.queries[2].args[6],true);
 assert(!JSON.stringify(f.queries).includes('123456"'));
 assert(!JSON.stringify(r).includes('private-token'));
 await assert.rejects(()=>f.service.confirm({idToken:f.send.idToken,challengeId:s.challengeId,phone,code:'123456'}),e=>e.status===409);
 assert.equal(f.calls.length,2);
});
test('consent, current linked phone, quota and cross-account access fail closed',async()=>{
 const f=fixture();
 await assert.rejects(()=>f.service.send({...f.send,consent:false}),e=>e.status===400);
 f.identity.linkedPhone='+27821234567';await assert.rejects(()=>f.service.send(f.send),e=>e.status===409);
 f.identity.linkedPhone=null;f.setStatus(429);await assert.rejects(()=>f.service.send(f.send),e=>e.status===429);
 assert.equal(f.calls.length,0);
 f.setStatus(200);const s=await f.service.send(f.send);f.identity.firebaseUid='different-uid';
 await assert.rejects(()=>f.service.confirm({idToken:f.send.idToken,challengeId:s.challengeId,phone,code:'123456'}),e=>e.status===409);
 assert.equal(f.calls.length,1);
});
test('mismatched provider result never writes a verified proof',async()=>{
 for(const patch of [{localId:'other'},{phoneNumber:'+27821234567'},{isNewUser:true},{temporaryProof:'conflict'},{idToken:''}]){
  const f=fixture(),s=await f.service.send(f.send);f.setReply(patch);
  await assert.rejects(()=>f.service.confirm({idToken:f.send.idToken,challengeId:s.challengeId,phone,code:'123456'}),e=>e.status===409);
  assert.equal(f.queries.at(-1).args[6],false);
 }
});

test('optional production identity restriction denies any other verified account before quota or provider',async()=>{
 const db={query:async()=>{throw Error('must not query');}};
 const f=createPilotPhone({db,apiKey,allowedUidHash:'a'.repeat(64),verify:async()=>({firebaseUid:'other',provider:'google',providerId:'google.com',providerSubject:'other',email:'other@example.invalid',emailVerified:true,linkedPhone:null}),fetchImpl:async()=>{throw Error('must not send');}});
 await assert.rejects(()=>f.send({idToken:'original',phone,captcha:'synthetic-captcha-token',consent:true}),e=>e.status===403);
});
