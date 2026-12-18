'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAgentAssist,phone,draft,phoneDigest}=require('./case-contract.cjs');
const now=1700000000000,secret='s'.repeat(40),number='+27712345678';
const body={name:'Test Business',role:'business',category:'Grocery',about:'Local groceries and household supplies.',address:'123 Test Street',area:'Central',city:'Durban',province:'KwaZulu-Natal',legalType:'individual',tier:'listing',ownerPhone:number,location:{latitude:-29.85,longitude:31.02,accuracyM:20,capturedAt:now},consent:true};
function setup({ready=true,approved=true,created=true,existing=false}={}){
 const rows=[],resumes=[],messages=[],agents=[];
 const users={admin:{uid:'admin',disabled:false},agent:{uid:'agent',disabled:false},other:{uid:'other',disabled:false}};
 const h=createAgentAssist({verify:async token=>users[token],
 agentProfile:async token=>({uid:token,status:approved?'approved':'pending',provisionedByAdmin:created,emailVerified:true,phoneHash:phoneDigest(secret,'+27799999999')}),
 adminProfile:async token=>({uid:token,canManageAgents:token==='admin'}),secret,now:()=>now,
 repository:{
 createAgent:async a=>agents.push(a),listAgents:async()=>agents.map(({id,last4})=>({id,last4})),
 create:async r=>rows.push(r),listAgent:async uid=>rows.filter(r=>r.agentUid===uid).map(({id,last4})=>({id,last4})),
 recordOtpSent:async({id,challengeId})=>{rows.find(r=>r.id===id).challengeId=challengeId;},
 reserveOtpAttempt:async({tokenHash,now:time})=>{
 const r=rows.find(x=>x.tokenHash===tokenHash&&x.expiresAt>time&&!x.ownerUid&&x.challengeId);
 if(!r||(r.attempts??0)>=5)return null;
 r.attempts=(r.attempts??0)+1;r.claimId='claim-'+r.attempts;return {...r};
 },
 finishOtpClaim:async({caseId,claimId,ownerUid})=>{
 const r=rows.find(x=>x.id===caseId&&x.claimId===claimId&&!x.ownerUid);
 if(!r)return false;r.ownerUid=ownerUid;return true;
 }},otp:{ready:()=>ready,start:async r=>{messages.push(r);return {sent:true,challengeId:'otp-ref'};},check:async({challengeId,code})=>({verified:code==='123456',challengeId,phoneNumber:number})},
 ownerPasswords:{ready:()=>ready,initial:async({bearer})=>({status:bearer==='other'?200:401}),login:async({requestKey})=>({status:requestKey==='trusted'?200:401})},
 registrationAdapter:{ready:()=>ready,resumeVerifiedPhone:async r=>{resumes.push(r);return existing?{state:'assisted_review'}:{state:'draft',ownerUid:'owner',customToken:'fixture-token',passwordRequired:true};}}});
 return {h,rows,resumes,messages,agents};
}
test('Normalize numbers and require a fresh physical location',()=>{
 assert.equal(phone('071 234 5678'),number);assert.throws(()=>phone('test'));assert.throws(()=>draft({...body,location:{...body.location,accuracyM:300}},now));
 assert.throws(()=>draft({...body,consent:false},now));assert.throws(()=>draft({...body,password:'not allowed'},now));
});
test('Readiness gates all writes and sends before integration',async()=>{
 const {h,rows,messages}=setup({ready:false});assert.equal((await h({action:'create',bearer:'agent',body})).status,503);assert.equal(rows.length,0);assert.equal(messages.length,0);
});
test('Admin alone can provision agents; no password is created by Admin',async()=>{
 const {h,agents}=setup();const record={name:'Field Agent',email:'agent@example.invalid',phone:'+27799999999',province:'KwaZulu-Natal',area:'Durban'};
 assert.equal((await h({action:'admin_create_agent',bearer:'agent',body:record})).status,403);
 assert.equal((await h({action:'admin_create_agent',bearer:'admin',body:record})).status,201);
 assert.equal(agents[0].createdBy,'admin');assert.equal(JSON.stringify(agents).includes(record.phone),false);
});
test('Only Admin-provisioned approved agent can invite; OTP goes to owner only',async()=>{
 for(const cfg of [{approved:false},{created:false}])assert.equal((await setup(cfg).h({action:'create',bearer:'agent',body})).status,403);
 const {h,rows,messages}=setup();const r=await h({action:'create',bearer:'agent',body});
 assert.equal(r.status,201);assert.equal(messages.length,1);assert.equal(messages[0].phoneNumber,number);
 assert.equal(rows[0].phoneHash,phoneDigest(secret,number));assert.equal(JSON.stringify(rows).includes(number),false);assert.equal(JSON.stringify(rows).includes(r.result.ownerUrl.split('#')[1]),false);
 assert.equal(Object.hasOwn(r.result,'customToken'),false);
 assert.equal((await h({action:'create',bearer:'agent',body:{...body,ownerPhone:'+27799999999'}})).status,400);
});
test('Owner alone gets login token after private invite and OTP; no replay',async()=>{
 const {h,resumes}=setup();const r=await h({action:'create',bearer:'agent',body});
 const req={token:r.result.ownerUrl.split('#')[1],consent:true,code:'000000'};
 assert.equal((await h({action:'owner_otp',body:req})).status,401);assert.equal(resumes.length,0);
 const done=await h({action:'owner_otp',body:{...req,code:'123456'}});
 assert.equal(done.status,200);assert.equal(done.result.customToken,'fixture-token');assert.equal(resumes[0].verifiedPhone,number);
 assert.equal((await h({action:'owner_otp',body:{...req,code:'123456'}})).status,404);
});
test('Existing owner ambiguity stays on assisted review; no token',async()=>{
 const {h}=setup({existing:true});const r=await h({action:'create',bearer:'agent',body});const result=await h({action:'owner_otp',body:{token:r.result.ownerUrl.split('#')[1],consent:true,code:'123456'}});
 assert.equal(result.status,409);assert.equal(result.result.state,'assisted_review');assert.equal(result.result.customToken,undefined);
});

test('Owner password actions require verified session or trusted ingress',async()=>{
 const {h}=setup();
 assert.equal((await h({action:'owner_password_setup',body:{password:'fixture'}})).status,401);
 assert.equal((await h({action:'owner_password_setup',bearer:'other',body:{password:'fixture'}})).status,200);
 assert.equal((await h({action:'owner_password_login',body:{mobile:number,password:'fixture'}})).status,400);
 assert.equal((await h({action:'owner_password_login',requestKey:'trusted',body:{mobile:number,password:'fixture'}})).status,200);
});
