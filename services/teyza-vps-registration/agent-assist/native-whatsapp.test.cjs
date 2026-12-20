'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createWhatsAppNotifications,inviteBody,welcomeBody,inviteURL,welcomeLinkBody,welcomeLinkURL}=require('./native-whatsapp.cjs');
const {createTwilioVerify}=require('./twilio-verify.cjs');
const {createNativeRegistration}=require('./native-registration.cjs');
const {phoneDigest}=require('./case-contract.cjs');
const AC='AC'+'a'.repeat(32),VA='VA'+'b'.repeat(32),VE='VE'+'c'.repeat(32),XE='XE'+'d'.repeat(32),I='HX'+'e'.repeat(32),W='HX'+'f'.repeat(32);
const mobile='+27710000001',sender='whatsapp:+27710000002',token='t'.repeat(43);
const config={senderSid:XE,sender,inviteContentSid:I,welcomeContentSid:W,verifyWhatsAppConfirmed:true,verifySmsFallbackConfirmed:true};
function response(data,status=200){return {ok:status>=200&&status<300,status,json:async()=>data};}
function provider({category='UTILITY',url=inviteURL,online=true,postStatus=201,welcomeLink=false,setupURL=welcomeLinkURL,setupTitle='Create password'}={}){
 const requests=[];
 const fetchImpl=async(urlStr,options)=>{
  requests.push({url:urlStr,method:options.method,params:options.body?Object.fromEntries(options.body):null});
  if(urlStr.endsWith(XE))return response({sid:XE,status:online?'ONLINE':'OFFLINE',sender_id:sender});
  if(urlStr.endsWith('/ApprovalRequests')){const sid=urlStr.split('/').at(-2);return response({sid,account_sid:AC,whatsapp:{status:'approved',category}});}
  if(urlStr.endsWith(I))return response({sid:I,account_sid:AC,types:{'twilio/call-to-action':{body:inviteBody,actions:[{type:'URL',url,title:'Complete registration'}]}}});
  if(urlStr.endsWith(W))return response({sid:W,account_sid:AC,types:welcomeLink?{'twilio/call-to-action':{body:welcomeLinkBody,actions:[{type:'URL',url:setupURL,title:setupTitle}]}}:{'twilio/text':{body:welcomeBody}}});
  if(urlStr.endsWith('Messages.json'))return response({sid:'SM'+'1'.repeat(32),account_sid:AC,to:'whatsapp:'+mobile,status:'queued'},postStatus);
  throw Error('Unexpected request');
 };
 return {requests,service:createWhatsAppNotifications({accountSid:AC,username:AC,password:'fixture-only',config:{...config,welcomeLink},fetchImpl})};
}
test('preflight validates exact utility templates and online sender without sending; invite and welcome contain no OTP or password',async()=>{
 const {requests,service}=provider();
 assert.equal(service.ready(),false);
 assert.equal(await service.preflight(),true);
 assert.ok(requests.every(x=>x.method==='GET'));
 assert.equal(await service.invite(mobile,token),true);
 assert.equal(await service.welcome(mobile),true);
 const sends=requests.filter(x=>x.method==='POST');
 assert.deepEqual(sends.map(x=>x.params),[
  {To:'whatsapp:'+mobile,From:sender,ContentSid:I,ContentVariables:JSON.stringify({'1':token})},
  {To:'whatsapp:'+mobile,From:sender,ContentSid:W}
 ]);
});
test('wrong category, foreign URL or offline sender prevent message dispatch',async()=>{
 for(const mode of [{category:'MARKETING'},{url:'https://example.invalid/#{{1}}'},{online:false}]){
  const {requests,service}=provider(mode);assert.equal(await service.preflight(),false);
  await assert.rejects(service.invite(mobile,token));assert.ok(requests.every(x=>x.method==='GET'));
 }
});
test('Verify requests exactly one channel, chooses SMS by default, and never retries on ambiguous response',async()=>{
 const channels=[];
 let fail=false;
 const otp=createTwilioVerify({accountSid:AC,serviceSid:VA,username:AC,password:'fixture',approvedConfiguration:true,
  fetchImpl:async(url,options)=>{channels.push(options.body.get('Channel'));if(fail)throw Error('timeout');return response({service_sid:VA,account_sid:AC,to:mobile,status:'pending',sid:VE});}});
 await otp.start({phoneNumber:mobile,channel:'whatsapp'});
 await otp.start({phoneNumber:mobile});
 fail=true;await assert.rejects(otp.start({phoneNumber:mobile,channel:'whatsapp'}));
 assert.deepEqual(channels,['whatsapp','sms','whatsapp']);
});
function registration({consent=true,available=true,duplicate=false,failedInvite=false,failedWelcome=false}={}){
 const calls=[],secret='a'.repeat(64),agent='agent-fixture';let row,claimed=false;
 const notifications={ready:()=>available,async invite(n,t){calls.push(['invite',n]);if(failedInvite)throw Error('ambiguous');assert.match(t,/^[A-Za-z0-9_-]{43}$/);return true;},async welcome(n){calls.push(['welcome',n]);if(failedWelcome)throw Error('ambiguous');return true;}};
 const handle=createNativeRegistration({sessions:{verify:async()=>({uid:agent}),issue:async()=> 'vps1.'+'z'.repeat(43)},agentAuth:{ready:()=>true},agentProfile:async()=>({uid:agent,state:'approved',phoneHash:phoneDigest(secret,'+27710000003')}),
 agentRepository:{async create(r){row=r;},async recordOtpSent(r){row.challengeId=r.challengeId;},async reserveOtpAttempt(){if(claimed)return null;return {...row,claimId:'claim-fixture'};},async releaseOtpAttempt(){}},
 ownerLogin:{ready:()=>true},ownerAdmission:{ready:()=>true,async admit(){claimed=true;return duplicate?{state:'assisted_review'}:{state:'draft',uid:'owner-fixture',proofId:'proof-fixture'};}},otp:{ready:()=>true,async start({phoneNumber,channel='sms'}){calls.push([channel,phoneNumber]);return {sent:true,challengeId:VE};},async check({code}){return {verified:code==='123456',challengeId:VE,phoneNumber:mobile};}},notifications,secret,agentReady:()=>true,registrationReady:()=>true});
 const body={name:'Fixture Shop',role:'business',category:'Retail',about:'Fixture business profile',address:'Example street',area:'Central',city:'Durban',province:'KwaZulu-Natal',legalType:'individual',tier:'listing',ownerPhone:mobile,consent:true,whatsappConsent:consent,location:{latitude:-29.85,longitude:31,accuracyM:20,capturedAt:Date.now()}};
 return {calls,handle,body,row:()=>row};
}
test('consented new owner receives exactly one invitation and welcome after an approved OTP',async()=>{
 const f=registration(),r=await f.handle({action:'create',body:f.body});
 assert.equal(r.status,201);assert.equal(r.result.invitationAccepted,true);assert.equal(f.row().details.whatsappConsent,true);
 const t=new URL(r.result.ownerUrl).hash.slice(1);
 assert.equal((await f.handle({action:'owner_otp',body:{token:t,code:'000000',consent:true}})).status,401);
 assert.deepEqual(f.calls.map(x=>x[0]),['whatsapp','invite']);
 assert.equal((await f.handle({action:'owner_otp',body:{token:t,code:'123456',consent:true}})).status,200);
 assert.equal((await f.handle({action:'owner_otp',body:{token:t,code:'123456',consent:true}})).status,404);
 assert.deepEqual(f.calls,[['whatsapp',mobile],['invite',mobile],['welcome',mobile]]);
});
test('no opt-in or no approved configuration uses SMS only; existing owner receives no new-account welcome',async()=>{
 for(const opts of [{consent:false},{available:false},{duplicate:true}]){
  const f=registration(opts),r=await f.handle({action:'create',body:f.body});
  const t=new URL(r.result.ownerUrl).hash.slice(1);
  const result=await f.handle({action:'owner_otp',body:{token:t,code:'123456',consent:true}});
  assert.equal(result.status,opts.duplicate?409:200);
  assert.deepEqual(f.calls.map(x=>x[0]),opts.duplicate?['whatsapp','invite']:['sms']);
 }
});
test('ambiguous message delivery does not block valid owner proof, expose provider errors or retry',async()=>{
 const f=registration({failedInvite:true,failedWelcome:true}),r=await f.handle({action:'create',body:f.body});
 assert.equal(r.result.invitationAccepted,false);
 const t=new URL(r.result.ownerUrl).hash.slice(1);
 const v=await f.handle({action:'owner_otp',body:{token:t,code:'123456',consent:true}});
 assert.equal(v.status,200);assert.equal(v.result.passwordRequired,true);
 assert.deepEqual(f.calls.map(x=>x[0]),['whatsapp','invite','welcome']);
});

test('v2 utility welcome sends only the scoped setup ticket and refuses altered links',async()=>{
 const {requests,service}=provider({welcomeLink:true});
 assert.equal(await service.preflight(),true);
 await assert.rejects(service.welcome(mobile,'vps1.'+token));
 assert.equal(await service.welcome(mobile,token),true);
 assert.deepEqual(requests.filter(x=>x.method==='POST').map(x=>x.params),[
  {To:'whatsapp:'+mobile,From:sender,ContentSid:W,ContentVariables:JSON.stringify({'1':token})}
 ]);
 for(const v of [{setupURL:'https://other.invalid/#setup.{{1}}'},{setupTitle:'Sign in'},{category:'MARKETING'}]){
  const bad=provider({welcomeLink:true,...v});
  assert.equal(await bad.service.preflight(),false);
  await assert.rejects(bad.service.welcome(mobile,token));
  assert.ok(bad.requests.every(x=>x.method==='GET'));
 }
});

test('explicit manual policy accepts verified independent SMS only; never implies automatic fallback',()=>{
 const opts={accountSid:AC,username:AC,password:'fixture-only'};
 const manual={...config,verifySmsFallbackConfirmed:false,verifySmsDeliveryConfirmed:true,fallbackPolicy:'manual_available'};
 assert.doesNotThrow(()=>createWhatsAppNotifications({...opts,config:manual}));
 for(const broken of [{...manual,verifySmsDeliveryConfirmed:false},{...manual,verifyWhatsAppConfirmed:false},{...manual,fallbackPolicy:undefined}])assert.throws(()=>createWhatsAppNotifications({...opts,config:broken}));
});
