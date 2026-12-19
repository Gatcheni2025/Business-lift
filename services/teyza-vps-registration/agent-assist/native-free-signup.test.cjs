'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createNativeRegistration}=require('./native-registration.cjs');
const {phoneDigest}=require('./case-contract.cjs');
test('native agent registration creates no tier or billing obligation, even from cached older forms',async()=>{
 const secret='a'.repeat(64),uid='fixture-agent',mobile='+27710000001';
 const cases=[],sends=[];
 const handle=createNativeRegistration({secret,agentReady:()=>true,registrationReady:()=>true,
  sessions:{verify:async()=>({uid})},agentAuth:{ready:()=>true},agentProfile:async()=>({uid,state:'approved',phoneHash:phoneDigest(secret,'+27710000002')}),
  agentRepository:{create:async r=>cases.push(r),recordOtpSent:async()=>{}},
  ownerLogin:{ready:()=>true},ownerAdmission:{ready:()=>true},otp:{ready:()=>true,start:async r=>{sends.push(r);return {sent:true,challengeId:'VE'+'a'.repeat(32)};}}});
 const body={name:'Fixture Shop',role:'business',category:'Retail',about:'Fixture business profile',address:'Example street',area:'Central',city:'Durban',province:'KwaZulu-Natal',legalType:'individual',ownerPhone:mobile,consent:true,location:{latitude:-29.85,longitude:31,accuracyM:20,capturedAt:Date.now()}};
 for(const legacy of [{},{tier:'listing'},{tier:'plus'}]){
  assert.equal((await handle({action:'create',body:{...body,...legacy},bearer:'fixture'})).status,201);
  const details=cases.at(-1).details;
  for(const key of ['tier','cents','billingEmail','payment','membership'])assert.equal(Object.hasOwn(details,key),false);
 }
 for(const extra of [{tier:'other'},{cents:9900},{billingEmail:'x@example.invalid'},{payment:true}]){
  assert.equal((await handle({action:'create',body:{...body,...extra},bearer:'fixture'})).status,400);
 }
 assert.equal(cases.length,3);assert.equal(sends.length,3);
 assert.equal((await handle({action:'owner_activate',body:{cents:9900},bearer:'fixture'})).status,404);
});
