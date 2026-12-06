'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createPilot,createServer,PREFIX}=require('./identity-pilot-gateway.cjs');
const key='ab'.repeat(32),token='x'.repeat(50),hash=crypto.createHash('sha256').update(key).digest();
function fixture(extra={}){
 let queries=0,verifies=0,now=1000;
 const handler=createPilot({keyHash:hash,expiresAt:600000,clock:()=>now,
  verify:async()=>{verifies++;return {firebaseUid:'pilot-uid',providerId:'google.com',provider:'google',providerSubject:'pilot-subject',email:'owner@example.invalid',emailVerified:true};},
  db:{query:async(sql,args)=>{queries++;assert.match(sql,/record_owner_intake/);assert.equal(args[1],'pilot-uid');assert.equal(args[5],'new_business');return {rows:[{response:{status:200,result:{schema:1,status:'pending_identity_review',registrationCreated:false,merchantAccess:false}}}]};}},...extra});
 return {handler,counts:()=>({queries,verifies}),expire:()=>now=600001};
}
function req(path,method='GET',headers={},body){
 return {url:path,method,remoteAddress:'127.0.0.1',headers:{...headers},readJson:async()=>body};
}
function post(headers={},body={intent:'new_business'}){
 return req(PREFIX+'/intake','POST',{'x-teyza-pilot-key':key,authorization:'Bearer '+token,origin:'https://teyza.co.za','content-type':'application/json','content-length':'25',...headers},body);
}
test('invitation, origin, token and bounded body guard every identity write',async()=>{
 const f=fixture();
 assert.equal((await f.handler(req(PREFIX+'/readiness'))).status,404);
 assert.equal((await f.handler(req(PREFIX+'/readiness','GET',{'x-teyza-pilot-key':key}))).body.mode,'identity_only');
 assert.equal((await f.handler(post({'x-teyza-pilot-key':'a'.repeat(64)}))).status,404);
 assert.equal((await f.handler(post({origin:'https://example.invalid'}))).status,403);
 assert.equal((await f.handler(post({authorization:''}))).status,401);
 assert.equal((await f.handler(post({'content-length':'513'}))).status,400);
 assert.equal((await f.handler(post({}, {intent:'new_business',verified:true}))).status,400);
 assert.equal((await f.handler(req('/api/registration/v1/draft','POST'))).status,404);
 assert.deepEqual(f.counts(),{queries:0,verifies:0});
 const result=await f.handler(post());assert.equal(result.status,200);
 assert.deepEqual(result.body,{schema:1,status:'pending_identity_review',registrationCreated:false,merchantAccess:false,requiresIndependentReview:true});
 assert.deepEqual(f.counts(),{queries:1,verifies:1});
 f.expire();assert.equal((await f.handler(post())).status,404);
});
test('provider failure, excessive attempts and inconsistent proof do not create an intake',async()=>{
 const f=fixture({verify:async()=>{throw Object.assign(Error('private provider detail'),{status:401});}});
 const denied=await f.handler(post());assert.equal(denied.status,401);assert(!JSON.stringify(denied).includes('private provider'));
 assert.equal(f.counts().queries,0);
 const rate=fixture({maxPerMinute:1});assert.equal((await rate.handler(post())).status,200);assert.equal((await rate.handler(post())).status,429);
});
test('actual HTTP transport validates request body and sends non-cacheable results',async()=>{
 const f=fixture(),server=createServer(f.handler);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const root='http://127.0.0.1:'+server.address().port;
 try{
  const r=await fetch(root+PREFIX+'/intake',{method:'POST',headers:{'X-Teyza-Pilot-Key':key,'Authorization':'Bearer '+token,'Origin':'https://teyza.co.za','Content-Type':'application/json'},body:JSON.stringify({intent:'new_business'})});
  assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store, max-age=0');assert.equal((await r.json()).merchantAccess,false);
  const bad=await fetch(root+PREFIX+'/intake',{method:'POST',headers:{'X-Teyza-Pilot-Key':key,'Authorization':'Bearer '+token,'Origin':'https://teyza.co.za','Content-Type':'application/json'},body:'{broken'});
  assert.equal(bad.status,400);
 }finally{await new Promise(r=>server.close(r));}
});

test('SMS routes remain disabled by default and enforce exact invitation, origin and body before dispatch',async()=>{
 const disabled=fixture();
 assert.equal((await disabled.handler(req(PREFIX+'/phone/send','POST'))).status,404);
 let calls=0;
 const f=fixture({phone:{
  send:async x=>{calls++;assert.equal(x.idToken,token);return {schema:1,status:'sms_sent',challengeId:'synthetic',expiresAt:1234,phone:'masked'};},
  confirm:async()=>{calls++;return {schema:1,status:'phone_verified'};},
  status:async()=>{calls++;return {schema:1,status:'phone_required'};}
 }});
 const headers={'x-teyza-pilot-key':key,authorization:'Bearer '+token,origin:'https://teyza.co.za','content-type':'application/json','content-length':'90'};
 const send=(h,b)=>req(PREFIX+'/phone/send','POST',h,b);
 const body={phone:'+27712345678',consent:true};
 assert.equal((await f.handler(send({...headers,'x-teyza-pilot-key':'a'.repeat(64)},body))).status,404);
 assert.equal((await f.handler(send({...headers,origin:'https://example.invalid'},body))).status,403);
 assert.equal((await f.handler(send(headers,{...body,idToken:'forged'}))).status,400);
 assert.equal(calls,0);
 assert.equal((await f.handler(req(PREFIX+'/readiness','GET',{'x-teyza-pilot-key':key}))).body.phonePilotEnabled,true);
 assert.equal((await f.handler(send(headers,body))).body.status,'sms_sent');
 assert.equal(calls,1);
});

test('WhatsApp routes are separately gated and accept only exact authenticated choice',async()=>{
 const headers={'x-teyza-pilot-key':key,authorization:'Bearer '+token,origin:'https://teyza.co.za','content-type':'application/json','content-length':'60'};
 const path=PREFIX+'/whatsapp/save',body={choice:'none',serviceContactConsent:false};
 const phone={send:async()=>{},confirm:async()=>{},status:async()=>{}};
 assert.equal((await fixture({phone}).handler(req(path,'POST',headers,body))).status,404);
 let calls=0;
 const f=fixture({phone:{...phone,whatsappEnabled:true,whatsappStatus:async()=>{},whatsappSend:async()=>{},whatsappConfirm:async()=>{},whatsappSave:async x=>{calls++;assert.equal(x.idToken,token);assert.equal(x.choice,'none');return {schema:1,status:'whatsapp_preference'};}}});
 assert.equal((await f.handler(req(path,'POST',{...headers,authorization:''},body))).status,401);
 assert.equal((await f.handler(req(path,'POST',headers,{...body,verified:true}))).status,400);
 assert.equal((await f.handler(req(path,'POST',headers,body))).status,200);
 assert.equal(calls,1);
});
