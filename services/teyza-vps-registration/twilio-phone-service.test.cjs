'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createTwilioVerify,createTwilioPhone}=require('./twilio-phone-service.cjs');
const accountSid='AC'+'a'.repeat(32),serviceSid='VA'+'b'.repeat(32),apiKey='SK'+'c'.repeat(32),apiSecret='d'.repeat(32);
const verificationSid='VE'+'e'.repeat(32),phone='+27820000001',now=Date.now();
function fixture(){
 const identity={firebaseUid:'twilio-fixture',provider:'google',providerId:'google.com',providerSubject:'twilio-subject',email:'fixture@example.invalid',emailVerified:true,linkedPhone:'+27820000099'};
 const calls=[],queries=[];
 let patch={},http=200,dbStatus=200;
 const twilio=createTwilioVerify({accountSid,serviceSid,apiKey,apiSecret,fetchImpl:async(url,init)=>{
  calls.push({url,init});
  if(http!==200)return new Response(JSON.stringify({code:60203,message:'private number or credential'}),{status:http});
  if(init.method==='GET')return new Response(JSON.stringify({sid:serviceSid,account_sid:accountSid,code_length:6,...patch}));
  return new Response(JSON.stringify({sid:verificationSid,service_sid:serviceSid,account_sid:accountSid,to:phone,channel:'sms',
    status:url.endsWith('/VerificationCheck')?'approved':'pending',...patch}));
 }});
 const service=createTwilioPhone({twilio,verify:async()=>identity,allowedUidHash:crypto.createHash('sha256').update(identity.firebaseUid).digest('hex'),clock:()=>now,
  db:{query:async(sql,args)=>{queries.push({sql,args});return {rows:[{response:{status:dbStatus,expiresAt:now+300000,verified:false,last4:null}}]};}}});
 const input={idToken:'original-social-token',phone,consent:true};
 return {service,twilio,input,identity,calls,queries,patch:x=>patch=x,http:x=>http=x,db:x=>dbStatus=x};
}
test('Twilio authenticates server-side, reserves quota, confirms same SID and never links Firebase',async()=>{
 const f=fixture();assert.equal(await f.twilio.preflight(),true);
 const s=await f.service.send(f.input);assert.equal(s.status,'sms_sent');
 assert.match(f.queries[0].sql,/twilio_phone_reserve/);
 assert.equal(f.calls[1].url,'https://verify.twilio.com/v2/Services/'+serviceSid+'/Verifications');
 assert.deepEqual(Object.fromEntries(new URLSearchParams(f.calls[1].init.body)),{To:phone,Channel:'sms'});
 assert.equal(f.calls[1].init.headers.Authorization,'Basic '+Buffer.from(apiKey+':'+apiSecret).toString('base64'));
 assert(!JSON.stringify(s).includes(verificationSid));
 const proof=await f.service.confirm({...f.input,challengeId:s.challengeId,code:'123456'});
 assert.deepEqual(proof,{schema:1,status:'phone_verified',phone:'••••0001',registrationCreated:false,merchantAccess:false});
 assert.deepEqual(Object.fromEntries(new URLSearchParams(f.calls[2].init.body)),{VerificationSid:verificationSid,Code:'123456'});
 assert.match(f.queries[1].sql,/twilio_phone_claim/);assert.equal(f.queries[2].args[6],true);
 assert(!JSON.stringify(f.queries).includes(verificationSid));assert(!JSON.stringify(f.queries).includes('123456'));
 await assert.rejects(()=>f.service.confirm({...f.input,challengeId:s.challengeId,code:'123456'}),e=>e.status===409);
 assert.equal(f.calls.length,3);
});
test('consent, authorised original identity and existing quota gate all Twilio sends',async()=>{
 const f=fixture();await assert.rejects(()=>f.service.send({...f.input,consent:false}),e=>e.status===400);
 f.db(429);await assert.rejects(()=>f.service.send(f.input),e=>e.status===429);
 f.db(200);f.identity.firebaseUid='other';await assert.rejects(()=>f.service.send(f.input),e=>e.status===403);
 assert.equal(f.calls.length,0);
});
test('mismatched verification response or wrong code cannot produce a VPS proof',async()=>{
 for(const patch of [{sid:'VE'+'0'.repeat(32)},{to:'+27820000002'},{service_sid:'VA'+'0'.repeat(32)},{account_sid:'AC'+'0'.repeat(32)},{channel:'call'},{status:'pending'}]){
  const f=fixture(),s=await f.service.send(f.input);f.patch(patch);
  await assert.rejects(()=>f.service.confirm({...f.input,challengeId:s.challengeId,code:'123456'}),e=>e.status===409);
  assert.equal(f.queries.at(-1).args[6],false);
 }
});
test('Twilio errors are sanitized and failed provider attempts consume reservations',async()=>{
 const f=fixture();f.http(429);
 await assert.rejects(()=>f.service.send(f.input),e=>e.status===429&&e.reference==='SMS-TWILIO-60203'&&!e.message.includes('private'));
 assert.equal(f.queries.at(-1).args[6],false);
 const g=fixture();g.patch({code_length:4});await assert.rejects(()=>g.twilio.preflight(),e=>e.reference==='SMS-TWILIO-SERVICE-CONFIG');
});

test('lost send acknowledgement preserves one reservation and recovers exact pending Twilio attempt',async()=>{
 const calls=[],queries=[],attemptSid='VL'+'f'.repeat(32);
 const identity={firebaseUid:'recover-fixture',provider:'google',providerId:'google.com',providerSubject:'subject',email:'fixture@example.invalid',emailVerified:true};
 let matches=true,duplicate=false;
 const twilio=createTwilioVerify({accountSid,serviceSid,apiKey,apiSecret,fetchImpl:async(url,init)=>{
  calls.push({url,method:init.method});
  if(url.endsWith('/Verifications'))throw Error('connection lost after dispatch');
  if(url.startsWith('https://verify.twilio.com/v2/Attempts?')){
   const q=new URL(url).searchParams;assert.equal(q.get('VerifyServiceSid'),serviceSid);assert.equal(q.get('ChannelData.To'),phone);
   const a={sid:attemptSid,account_sid:accountSid,service_sid:serviceSid,verification_sid:verificationSid,channel:'sms',conversion_status:'unconverted',date_created:new Date(now).toISOString(),channel_data:{to:matches?phone:'+27820000002',verification_sid:verificationSid}};
   return new Response(JSON.stringify({attempts:duplicate?[a,a]:[a],meta:{next_page_url:null}}));
  }
  if(url.endsWith('/Verifications/'+verificationSid))return new Response(JSON.stringify({sid:verificationSid,account_sid:accountSid,service_sid:serviceSid,to:phone,channel:'sms',status:'pending',send_code_attempts:[{attempt_sid:attemptSid,channel:'SMS'}]}));
  assert(url.endsWith('/VerificationCheck'));
  return new Response(JSON.stringify({sid:verificationSid,account_sid:accountSid,service_sid:serviceSid,to:phone,channel:'sms',status:'approved'}));
 }});
 const service=createTwilioPhone({twilio,verify:async()=>identity,allowedUidHash:crypto.createHash('sha256').update(identity.firebaseUid).digest('hex'),clock:()=>now,
 db:{query:async(sql,args)=>{queries.push({sql,args});return {rows:[{response:{status:200,expiresAt:now+300000}}]};}}});
 const input={idToken:'original-social-token',phone,consent:true};
 const sent=await service.send(input);
 assert.equal(sent.status,'sms_pending_confirmation');assert.equal(queries.length,1);assert.equal(calls.length,1);
 const confirm={...input,challengeId:sent.challengeId,code:'123456'};
 matches=false;await assert.rejects(()=>service.confirm(confirm),e=>e.reference==='SMS-TWILIO-AWAITING-ACK');assert.equal(queries.length,1);
 matches=true;duplicate=true;await assert.rejects(()=>service.confirm(confirm),e=>e.reference==='SMS-TWILIO-AWAITING-ACK');assert.equal(queries.length,1);
 duplicate=false;assert.equal((await service.confirm(confirm)).status,'phone_verified');
 assert.equal(calls.filter(x=>x.url.endsWith('/Verifications')&&x.method==='POST').length,1);
 assert.equal(calls.filter(x=>x.url.endsWith('/VerificationCheck')).length,1);
 assert.equal(queries.at(-1).args[6],true);
});
test('explicit provider 429 never opens a recoverable challenge',async()=>{
 const f=fixture();f.http(429);
 await assert.rejects(()=>f.service.send(f.input),e=>e.status===429&&e.reference==='SMS-TWILIO-60203');
 assert.equal(f.queries.at(-1).args[6],false);
 assert.equal(f.calls.length,1);
});
