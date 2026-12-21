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

test('approved account read-only fallback never opens registration or commerce',async()=>{
 const calls=[];const gate=createOwnerReleaseGate({handle:async()=>{throw Error('full gate must remain closed');},pilot:async r=>r.action==='readiness'?reply(200,{native:true,agentLoginEnabled:true,enabled:false,ownerLoginEnabled:false,pilotEnabled:false}):reply(503,{}),releaseReady:async()=>false,approvedHandle:async r=>{calls.push(r.action);return reply(401,{});}});
 const ready=(await gate({action:'readiness'})).result;assert.equal(ready.approvedOwnerLoginEnabled,true);assert.equal(ready.enabled,false);assert.equal(ready.ownerLoginEnabled,false);
 for(const action of ['owner_password_login','owner_status'])assert.equal((await gate({action})).status,401);
 for(const action of ['create','owner_otp','owner_password_ticket','owner_review_submit','owner_free_final_submit','owner_login_otp_start'])assert.equal((await gate({action})).status,503);
 assert.deepEqual(calls,['owner_password_login','owner_status']);
});

test('location followup is sent only to approved-account handler, not the registration pilot',async()=>{
 const request={action:'owner_location',body:{}};
 for(const released of [true,false]){
  const gate=createOwnerReleaseGate({handle:async()=>{throw Error('registration dispatch called');},pilot:async()=>{throw Error('pilot dispatch called');},releaseReady:async()=>released,approvedHandle:async r=>{assert.equal(r,request);return reply(401,{});}});
  assert.equal((await gate(request)).status,401);
 }
 const gate=createOwnerReleaseGate({handle:async()=>reply(200,{}),pilot:async()=>reply(200,{}),releaseReady:async()=>false});
 assert.equal((await gate(request)).status,403);
});

test('independent enrollment opens free registration without asserting commerce readiness',async()=>{
 let open=true;
 const gate=createOwnerReleaseGate({enrollmentReady:async()=>open,releaseReady:async()=>false,pilot:async()=>reply(503,{}),handle:async r=>{
  if(r.action==='readiness')return reply(200,{agentLoginEnabled:true,enabled:true,ownerLoginEnabled:true});
  if(r.action==='agent_me')return reply(200,{state:'approved'});
  return reply(401,{});
 }});
 const flags=(await gate({action:'readiness'})).result;
 assert.equal(flags.enabled,true);assert.equal(flags.ownerCommerceEnabled,false);
 assert.equal((await gate({action:'agent_me'})).result.registrationAllowed,true);
 assert.equal((await gate({action:'create',body:{legalType:'individual'}})).status,401);
 assert.equal((await gate({action:'owner_activate'})).status,404);
 open=false;assert.equal((await gate({action:'create'})).status,503);
});
