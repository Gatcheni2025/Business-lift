'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const {createNativeSessions}=require('./native-session.cjs');
const {createNativeRegistration}=require('./native-registration.cjs');
const {createNativeHttp}=require('./native-http.cjs');
const {phoneDigest}=require('./case-contract.cjs');
test('native HTTP agent login, assisted owner verification, role separation, and logout',async()=>{
 const secret='a'.repeat(64),agentUid='teyza-native-agent-fixture',ownerUid='teyza-phone-fixture',mobile='+27710000001',phoneHash=phoneDigest(secret,mobile),proofId=randomUUID();
 const records=new Map(),proofs=new Set();let registration=false,caseRow,ownerBound=false,sent=0,released=0;
 const sessions=createNativeSessions({ownerEligible:async u=>ownerBound&&u===ownerUid,agentEligible:async u=>u===agentUid,store:{
  async issue(s){if(s.proofId&&(!proofs.has(s.proofId)||[...records.values()].some(x=>x.proofId===s.proofId)))return false;records.set(s.tokenHash,{...s,authTimeMs:Date.now()});return true;},
  find:async h=>records.get(h),revoke:async h=>records.delete(h)
 }});
 const login=await sessions.issue({kind:'agent',uid:agentUid,credentialVersion:1}),
 agentAuth={ready:()=>true,login:async({address,password})=>address==='agent@example.invalid'&&password==='fixture-password'?{status:200,result:{schema:1,sessionToken:login}}:{status:401,result:{schema:1}},setup:async()=>({status:200,result:{schema:1}})};
 const repo={
  async create(c){caseRow=c;},async recordOtpSent(c){caseRow.challengeId=c.challengeId;},
  async reserveOtpAttempt({tokenHash}){return caseRow&&!ownerBound&&tokenHash===caseRow.tokenHash?{...caseRow,claimId:randomUUID()}:null;},
  async releaseOtpAttempt(){released++;},async listAgent(uid){assert.equal(uid,agentUid);return caseRow?[{id:caseRow.id}]:[];}
 };
 const otp={ready:()=>true,start:async({phoneNumber})=>{assert.equal(phoneNumber,mobile);sent++;return {sent:true,challengeId:'VE-fixture'};},check:async({challengeId,code})=>({verified:code==='123456',phoneNumber:mobile,challengeId})};
 const ownerAdmission={ready:()=>true,async admit({claim,proof}){assert.equal(claim.phoneHash,phoneHash);assert.equal(proof.verified,true);ownerBound=true;proofs.add(proofId);return {state:'draft',uid:ownerUid,proofId};},status:async uid=>{assert.equal(uid,ownerUid);return {status:200,result:{schema:1,state:'draft'}};}};
 const ownerLogin={ready:()=>true,async setup({bearer}){await sessions.verify(bearer,'owner');return {status:200,result:{schema:1,state:'password_created'}};}};
 const handler=createNativeRegistration({sessions,agentAuth,agentProfile:async uid=>uid===agentUid?{uid,state:'approved',name:'Fixture Agent',phoneHash:phoneDigest(secret,'+27710000002')}:null,
 agentRepository:repo,ownerLogin,ownerAdmission,otp,secret,agentReady:()=>true,registrationReady:()=>registration});
 const server=createNativeHttp({handle:handler,requestSource:async()=> 'test-ingress'});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 try{
  const base='http://127.0.0.1:'+server.address().port+'/api/registration/v1/agent-native/';
  async function post(action,body={},token){const r=await fetch(base+action,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
  const readiness=await fetch(base+'readiness').then(r=>r.json());assert.equal(readiness.agentLoginEnabled,true);assert.equal(readiness.enabled,false);
  assert.equal((await post('create',{},login)).status,503);assert.equal(sent,0);
  const logged=await post('agent_login',{email:'agent@example.invalid',password:'fixture-password'});
  assert.equal(logged.body.sessionToken,login);
  const me=await post('agent_me',{},login);assert.equal(me.body.name,'Fixture Agent');
  registration=true;
  const d={name:'Fixture Shop',role:'business',category:'Retail',about:'Fixture business profile',address:'Example street',area:'Central',city:'Durban',province:'KwaZulu-Natal',legalType:'individual',tier:'listing',ownerPhone:mobile,consent:true,location:{latitude:-29.85,longitude:31,accuracyM:20,capturedAt:Date.now()}};
  assert.equal((await post('create',d)).status,401);assert.equal(sent,0);
  const created=await post('create',d,login);assert.equal(created.status,201);assert.equal(sent,1);
  const token=new URL(created.body.ownerUrl).hash.slice(1);assert.equal(caseRow.tokenHash,createHash('sha256').update(token).digest('hex'));
  assert.equal((await post('owner_otp',{token,code:'000000',consent:true})).status,401);assert.equal(released,1);
  const confirmed=await post('owner_otp',{token,code:'123456',consent:true});assert.equal(confirmed.status,200);assert.equal(confirmed.body.customToken,undefined);
  const ownerToken=confirmed.body.sessionToken;assert.notEqual(ownerToken,login);
  assert.equal((await post('owner_otp',{token,code:'123456',consent:true})).status,404);
  assert.equal((await post('owner_status',{},login)).status,401);
  assert.equal((await post('agent_list',{},ownerToken)).status,401);
  assert.equal((await post('owner_password_setup',{password:'an example password'},ownerToken)).body.state,'password_created');
  assert.equal((await post('owner_status',{},ownerToken)).body.state,'draft');
  assert.equal((await post('owner_logout',{},ownerToken)).status,200);
  assert.equal((await post('owner_status',{},ownerToken)).status,401);
 }finally{await new Promise(r=>server.close(r));}
});
