'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createOwnerPilotGate}=require('./native-owner-pilot-gate.cjs');
const {phoneDigest}=require('./case-contract.cjs');
const secret='a'.repeat(64),phone='+27710000001',agent='teyza-native-agent-00000000-0000-0000-0000-000000000001',bearer='vps1.'+'b'.repeat(43),token='c'.repeat(43),owner='teyza-vps-phone-00000000-0000-0000-0000-000000000002';
const hash=phoneDigest(secret,phone);
function fixture(){
 let now=1000,allowAgent=true,allowCase=true,allowOwner=true,allowOtp=true;const calls=[];
 const pool={query:async(s,args)=>{
  let response;
  if(s.includes('native_agent_session_find'))response={kind:'agent',uid:allowAgent?agent:'other'};
  if(s.includes('native_owner_session_find'))response={kind:'owner',uid:owner};
  if(s.includes('native_owner_binding'))response={uid:owner,phoneHash:allowOwner?hash:'0'.repeat(64)};
  if(s.includes('native_pilot_case_matches'))response=allowCase&&args[1]===agent&&args[2]===hash;
  if(s.includes('native_pilot_otp_matches'))response=allowOtp&&args[1]===hash;
  return {rows:[{response}]};
 }};
 const handle=async r=>{calls.push(r.action);return {status:200,result:{schema:1,agentLoginEnabled:true,enabled:true,state:'approved'}};};
 const gate=createOwnerPilotGate({handle,pool,secret,config:{agentUid:agent,phoneHash:hash,expiresAt:2000},now:()=>now});
 return {gate,calls,allowAgent:v=>allowAgent=v,allowCase:v=>allowCase=v,allowOwner:v=>allowOwner=v,allowOtp:v=>allowOtp=v,expire:()=>now=2001};
}
test('pilot readiness never asserts public release; exact agent and test mobile only',async()=>{
 const f=fixture(),call=(action,body={},b=bearer)=>f.gate.handle({action,body,bearer:b});
 const r=await call('readiness');assert.equal(r.result.enabled,false);assert.equal(r.result.ownerLoginEnabled,false);assert.equal(r.result.pilotEnabled,true);
 assert.equal((await call('agent_me')).result.pilotAllowed,true);
 assert.equal((await call('create',{ownerPhone:'+27710000002'})).status,403);
 assert.equal((await call('create',{ownerPhone:phone},null)).status,401);
 f.allowAgent(false);assert.equal((await call('create',{ownerPhone:phone})).status,403);assert.equal((await call('agent_me')).result.pilotAllowed,false);
 f.allowAgent(true);assert.equal((await call('create',{ownerPhone:phone})).status,200);
 assert.equal(f.calls.filter(x=>x==='create').length,1);
 f.expire();assert.equal((await call('readiness')).result.pilotEnabled,false);assert.equal((await call('create',{ownerPhone:phone})).status,503);assert.equal((await call('agent_login')).status,200);
});
test('only exact pilot invitation, verified owner and allowed login challenges can reach dispatch',async()=>{
 const f=fixture(),call=(action,body={})=>f.gate.handle({action,body,bearer});
 f.allowCase(false);assert.equal((await call('owner_otp',{token})).status,404);
 f.allowCase(true);assert.equal((await call('owner_otp',{token})).status,200);
 f.allowOwner(false);assert.equal((await call('owner_password_setup',{password:'fixture password'})).status,403);
 f.allowOwner(true);assert.equal((await call('owner_status')).status,200);
 assert.equal((await call('owner_password_login',{mobile:'+27710000002'})).status,403);
 assert.equal((await call('owner_login_otp_start',{mobile:phone})).status,200);
 f.allowOtp(false);assert.equal((await call('owner_login_otp_confirm',{challenge:token})).status,404);
 assert.equal((await call('owner_activate',{})).status,404);
});
