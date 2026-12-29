'use strict';
// Offline full-path fixture. No provider, production database, real mobile,
// personal documents or payment gateway is ever used by this test.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const {createNativeSessions}=require('./native-session.cjs');
const {createNativeAgentAuth}=require('./native-agent-auth.cjs');
const {createNativeOwnerLogin}=require('./native-owner-login.cjs');
const {createNativeRegistration}=require('./native-registration.cjs');
const {createOwnerPilotGate}=require('./native-owner-pilot-gate.cjs');
const {createEvidenceHandler}=require('./native-owner-pilot-evidence.cjs');
const {sealNormalizedImage,openEvidence}=require('../real-evidence-crypto.cjs');
const {phoneDigest}=require('./case-contract.cjs');

const sha=v=>createHash('sha256').update(v).digest('hex');
for(const remote of [false,true])test((remote?'remote':'on site')+' offline native launch: invitation, OTP, password, encrypted three-slot evidence, duplicate denial and revocation',async()=>{
 const secret='a'.repeat(64),mobile='+27710000001',agentMobile='+27710000002';
 const phoneHash=phoneDigest(secret,mobile),agentUid='teyza-native-agent-'+randomUUID(),intakeId=randomUUID(),proofId=randomUUID();
 const setupToken=randomBytes(32).toString('base64url'),address='agent@example.invalid',agentPassword='fixture-agent-password',ownerPassword='fixture-owner-password';
 const sessionRows=new Map(),evidence=new Map(),proofs=new Set();
 let agentRecord=null,ownerRecord=null,ownerUid=null,caseRow=null,ownerEnabled=true,proofConsumed=false;
 let smsInvitation;
 let sms=0,checks=0,scan=0,admissions=0,duplicate=false;
 const sessions=createNativeSessions({
   ownerEligible:async uid=>ownerEnabled&&uid===ownerUid,
   agentEligible:async uid=>uid===agentUid&&!!agentRecord,
   store:{
     async issue(s){
       if(s.kind==='owner'&&(s.proofId?(!proofs.has(s.proofId)||[...sessionRows.values()].some(x=>x.proofId===s.proofId)):s.credentialVersion!==ownerRecord?.version))return false;
       sessionRows.set(s.tokenHash,{...s,authTimeMs:Date.now()});return true;
     },find:async hash=>sessionRows.get(hash),revoke:async hash=>sessionRows.delete(hash)
   }
 });
 const agentAuth=await createNativeAgentAuth({sessions,secret,ready:()=>true,repository:{
   reserve:async()=>true,
   async redeem(tokenHash,email,stored){if(agentRecord||sha(setupToken)!==tokenHash||email!==address)return false;agentRecord={uid:agentUid,stored,version:1};return true;},
   lookup:async email=>email===address?agentRecord:null,
   eligible:async uid=>uid===agentUid&&!!agentRecord
 }});
 const otp={ready:()=>true,start:async({phoneNumber})=>{assert.equal(phoneNumber,mobile);sms++;return {sent:true,challengeId:'offline-fixture'};},
   check:async({challengeId,code})=>{checks++;return {verified:code==='123456',phoneNumber:mobile,challengeId};}};
 const ownerLogin=await createNativeOwnerLogin({sessions,otp,secret,ready:()=>true,ownerEligible:async uid=>ownerEnabled&&uid===ownerUid,
   verifiedPhone:async uid=>{assert.equal(uid,ownerUid);return mobile;},repository:{
     validSessionProof:async(uid,p,purpose)=>uid===ownerUid&&p===proofId&&purpose==='initial_password'&&!proofConsumed,
     ownerSessionBinding:async uid=>uid===ownerUid?{uid,phoneHash}:null,
     async insertInitial(s){if(ownerRecord||s.uid!==ownerUid||s.phoneHash!==phoneHash)return false;ownerRecord={uid:s.uid,version:1,stored:s.stored};proofConsumed=true;return true;},
     reserveLoginAttempt:async()=>true,findByPhoneHash:async h=>h===phoneHash?ownerRecord:null,
     reserveOwnerLoginOtp:async()=>null,recordOwnerLoginOtp:async()=>{},reserveOwnerLoginCheck:async()=>null,releaseOwnerLoginCheck:async()=>{},consumeOwnerLoginOtp:async()=>null
   }});
 const dispatch=createNativeRegistration({sessions,agentAuth,ownerLogin,otp,secret,inviteSms:remote?async({to,url})=>{assert.equal(to,mobile);smsInvitation=url;return true;}:null,agentReady:()=>true,registrationReady:()=>true,
   agentProfile:async uid=>uid===agentUid?{uid,state:'approved',name:'Offline agent',phoneHash:phoneDigest(secret,agentMobile)}:null,
   agentRepository:{
     async create(row){caseRow=row;},async recordOtpSent(row){caseRow.challengeId=row.challengeId;},
     async reserveOtpAttempt({tokenHash}){return caseRow&&caseRow.tokenHash===tokenHash&&!caseRow.consumed?{...caseRow,claimId:randomUUID()}:null;},
     releaseOtpAttempt:async()=>{},listAgent:async()=>[]
   },ownerAdmission:{ready:()=>true,
     async admit({claim,proof}){assert.equal(claim.phoneHash,phoneHash);assert.equal(proof.verified,true);caseRow.consumed=true;if(duplicate)return {state:'assisted_review'};admissions++;ownerUid='teyza-vps-phone-'+claim.id;proofs.add(proofId);return {state:'draft',uid:ownerUid,proofId};},
     status:async uid=>{assert.equal(uid,ownerUid);return {status:200,result:{schema:1,state:'draft'}};}
   }});
 const {createTrial181,terms,duration}=require('./trial-181.cjs');
 const {createOwnerReviewRoute,ownerReviewActions}=require('./native-owner-review-route.cjs');
 const trialRow={},auth={},paid={};
 let tick=Date.now();
 const trial181=createTrial181({
  now:()=>tick,store:{transaction:async(id,fn)=>{assert.equal(id,intakeId);return fn(trialRow);}},
  snapshot:async({uid})=>uid===ownerUid?{uid,id:intakeId,contextHash,agentUid,details:caseRow.details,
   evidenceRevision:sha([...evidence.values()].map(x=>x.context.assetId).join(',')),
   assets:[...evidence].map(([slot,v])=>({slot,kind:v.context.kind}))}:null,
  cards:{domain:'test',begin:async input=>{
   Object.assign(auth,input,{domain:'test',at:tick,verifiedEmail:true,active:true,reusable:true,verified:true});
   return 'https://teyza.co.za/membership/trial-test#'+'e'.repeat(64);
  },read:async()=>auth,payment:async()=>paid},
  verify:async p=>({contextHash,evidenceRevision:p.evidenceRevision,validUntil:tick+3600000,
   phoneVerified:proofConsumed,identityVerified:true,ownerAuthority:true,businessVerified:true,
   addressVerified:true,duplicateClear:!duplicate,riskClear:true})
 });
 const review=createOwnerReviewRoute({sessions,trial181,ready:()=>true,pool:{query:async()=>{throw Error('No legacy submission');}}});
 const gate=createOwnerPilotGate({handle:req=>ownerReviewActions.has(req.action)?review(req):dispatch(req),secret,config:{agentUid,phoneHash,expiresAt:Date.now()+3600000},pool:{
   async query(sql,args){
     let response=null;
     if(sql.includes('native_agent_session_find(')||sql.includes('native_owner_session_find('))response=sessionRows.get(args[0])??null;
     else if(sql.includes('native_owner_binding('))response=args[0]===ownerUid&&ownerEnabled?{uid:ownerUid,phoneHash}:null;
     else if(sql.includes('native_pilot_case_matches('))response=!!caseRow&&!caseRow.consumed&&caseRow.tokenHash===args[0]&&args[1]===agentUid&&args[2]===phoneHash;
     else throw Error('Unexpected fixture query');
     return {rows:[{response}]};
   }
 }});
 const call=(action,body={},bearer)=>gate.handle({action,body,bearer,requestKey:'offline-test'});
 const readiness=await call('readiness');
 assert.equal(readiness.result.enabled,false);assert.equal(readiness.result.ownerLoginEnabled,false);assert.equal(readiness.result.pilotEnabled,true);
 assert.equal((await call('agent_setup',{token:setupToken,email:address,password:agentPassword})).status,200);
 assert.equal((await call('agent_setup',{token:setupToken,email:address,password:agentPassword})).status,401);
 const agent=(await call('agent_login',{email:address,password:agentPassword})).result.sessionToken;
 assert.match(agent,/^vps1\./);assert.equal((await call('agent_me',{},agent)).result.pilotAllowed,true);
 const d={name:'Offline fixture only',role:'business',category:'Retail',about:'Offline business fixture for launch validation',address:'Fixture street',area:'Fixture area',city:'Durban',province:'KwaZulu-Natal',legalType:'individual',tier:'listing',ownerPhone:mobile,consent:true,location:remote?{source:'remote'}:{latitude:-29.85,longitude:31,accuracyM:20,capturedAt:Date.now()}};
 assert.equal((await call('create',{...d,ownerPhone:agentMobile},agent)).status,403);assert.equal(sms,0);
 const invite=await call('create',d,agent);assert.equal(invite.status,201);assert.equal(sms,1);
 if(remote){assert.equal(invite.result.ownerUrl,undefined);assert.equal(caseRow.details.location.locationReviewRequired,true);assert.equal(caseRow.details.location.latitude,undefined);}
 const token=new URL(smsInvitation??invite.result.ownerUrl).hash.slice(1);
 assert.equal((await call('owner_otp',{token,code:'000000',consent:true})).status,401);
 const verified=await call('owner_otp',{token,code:'123456',consent:true});assert.equal(verified.status,200);assert.equal(admissions,1);
 const owner=verified.result.sessionToken;assert.match(owner,/^vps1\./);assert.notEqual(owner,agent);
 assert.equal((await call('owner_otp',{token,code:'123456',consent:true})).status,404);
 assert.equal((await call('owner_status',{},agent)).status,403);
 const key=randomBytes(32),contextHash='b'.repeat(64),image=Buffer.from([255,216,255,1,2,3,255,217]);
 const evidenceHandler=createEvidenceHandler({encryptionKey:key,seal:sealNormalizedImage,processImage:async bytes=>{scan++;return Buffer.from(bytes);},pool:{
   async query(sql,args){
     const row=sessionRows.get(args[0]);const permissible=row?.kind==='owner'&&row.uid===ownerUid&&ownerRecord&&ownerEnabled;
     if(sql.includes('native_pilot_evidence_context('))return {rows:[{response:permissible?{intakeId,contextHash,legalType:'individual',assets:[...evidence].map(([slot,x])=>({slot,kind:x.context.kind}))}:null}]};
     if(!permissible)throw Error('Denied fixture save');
     assert.ok(sql.includes('native_pilot_evidence_save('));assert.equal(args[1],contextHash);
     const [, ,assetId,slot,kind,iv,tag,ciphertext]=args;
     const context={intakeId,assetId,contextHash,kind,keyVersion:1};
     evidence.set(slot,{context,envelope:{version:1,iv:Buffer.from(iv),tag:Buffer.from(tag),ciphertext:Buffer.from(ciphertext),bytes:ciphertext.length}});
     return {rows:[{response:true}]};
   }
 }});
 const upload=(slot,kind,bearer=owner,consent=true)=>evidenceHandler({action:'owner_evidence_upload',bearer,slot,kind,mime:'image/jpeg',length:image.length,consent,readBytes:async()=>Buffer.from(image)});
 assert.equal((await upload('legal','id')).status,403); // OTP alone cannot upload.
 assert.equal((await call('owner_password_setup',{password:ownerPassword},owner)).result.state,'password_created');
 assert.notEqual(ownerRecord.stored.hash,ownerPassword);
 assert.equal((await call('owner_password_setup',{password:ownerPassword},owner)).status,503);
 assert.equal((await upload('legal','id',agent)).status,403);assert.equal((await upload('legal','id',owner,false)).status,400);assert.equal(scan,0);
 const login=await call('owner_password_login',{mobile,password:ownerPassword});assert.equal(login.status,200);
 const ownerCall=(action,body={})=>call(action,body,login.result.sessionToken);
 const consent={termsVersion:terms,contextHash,consent:true};
 assert.notEqual((await call('owner_trial_begin',consent,agent)).status,200);
 assert.notEqual((await call('owner_trial_begin',consent,owner)).status,200);
 assert.equal((await ownerCall('owner_review_context')).result.trialState,'card_required');
 assert.equal((await ownerCall('owner_trial_begin',consent)).status,200);
 assert.equal(auth.amount,0);assert.equal((await ownerCall('owner_review_context')).result.trialState,'documents');
 for(const [slot,kind] of [['legal','id'],['selfie','selfie'],['frontage','shop_front']])assert.equal((await upload(slot,kind,login.result.sessionToken)).status,200);
 const status=await evidenceHandler({action:'owner_evidence_status',bearer:owner});
 assert.equal(status.result.complete,true);assert.equal(status.result.approvalEnabled,false);assert.equal(status.result.paymentEnabled,false);
 assert.equal(scan,3);
 for(const {context,envelope} of evidence.values())assert.deepEqual(openEvidence(envelope,context,key),image);
 const sent=await ownerCall('owner_trial_submit',{termsVersion:terms,contextHash,category:'retail',businessType:'salon',whatsapp:'none',serviceConsent:false,genuine:true,publicationConsent:true,ownerAuthority:true});
 assert.equal(sent.result.trialState,'trial');assert.equal(sent.result.ownerCommerceEnabled,false);
 tick+=duration-1;assert.equal(await trial181.reserve(intakeId),null);
 tick++;const attempt=await trial181.reserve(intakeId);assert.equal(attempt.amount,9900);
 Object.assign(paid,attempt,{intake:intakeId,setup:auth.setup,verified:true,at:tick,status:'success'});
 assert.equal(await trial181.reconcile(intakeId),true);assert.equal(trialRow.sale.agentUid,agentUid);
 assert.equal(await trial181.reconcile(intakeId),false);
 assert.equal((await call('owner_logout',{},login.result.sessionToken)).status,200);
 assert.equal((await evidenceHandler({action:'owner_evidence_status',bearer:login.result.sessionToken})).status,403);
 ownerEnabled=false;assert.equal((await evidenceHandler({action:'owner_evidence_status',bearer:owner})).status,403);
 // Simulated existing-number collision on a fresh invitation: no new UID
 // or credential is generated. The actual database separately enforces it.
 duplicate=true;
 const next=await call('create',d,agent);const nextToken=new URL(smsInvitation??next.result.ownerUrl).hash.slice(1);
 const clash=await call('owner_otp',{token:nextToken,code:'123456',consent:true});
 assert.equal(clash.status,409);assert.equal(clash.result.state,'assisted_review');assert.equal(admissions,1);assert.equal(clash.result.sessionToken,undefined);assert.equal(checks,3);
 key.fill(0);
});
