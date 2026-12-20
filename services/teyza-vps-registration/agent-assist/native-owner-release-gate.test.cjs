'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createOwnerReleaseGate}=require('./native-owner-release-gate.cjs');
const reply=(status,result)=>({status,result:{schema:1,...result}});
test('default and unavailable release retain restricted pilot; never expose owner readiness',async()=>{
 let called=0;const pilot=async()=>reply(200,{enabled:false,pilotEnabled:false});
 const gate=createOwnerReleaseGate({handle:async()=>{called++;return reply(200,{enabled:true});},pilot,releaseReady:async()=>{throw Error('fixture');}});
 for(const action of ['readiness','create','owner_password_login','owner_review_submit'])assert.equal((await gate({action})).result.enabled,false);
 assert.equal(called,0);
 assert.equal((await gate({action:'owner_activate'})).status,404);
});
test('explicit readiness projects production flags and delegates real authentication, never bypasses approved agent or company restriction',async()=>{
 const calls=[];let released=true;
 const gate=createOwnerReleaseGate({releaseReady:async()=>released,pilot:async()=>reply(503,{}),handle:async r=>{
  calls.push(r);if(r.action==='readiness')return reply(200,{agentLoginEnabled:true,enabled:true,ownerLoginEnabled:true});
  if(r.action==='agent_me')return reply(200,{state:'approved'});
  return reply(401,{});
 }});
 assert.deepEqual((await gate({action:'readiness'})).result,{schema:1,native:true,agentLoginEnabled:true,enabled:true,ownerLoginEnabled:true,pilotEnabled:false,approvalEnabled:true,ownerCommerceEnabled:true,paymentMode:'agent_free_listing_optional_selling'});
 assert.equal((await gate({action:'agent_me'})).result.registrationAllowed,true);
 const request={action:'create',body:{legalType:'individual'}};
 assert.equal((await gate(request)).status,401);assert.equal(calls.at(-1),request);
 assert.equal((await gate({action:'create',body:{legalType:'company'}})).status,400);
 assert.equal((await gate({action:'owner_password_login'})).status,401);
 released=false;assert.equal((await gate({action:'owner_review_submit'})).status,503);
 assert.equal((await gate({action:'owner_logout'})).status,401);
});
