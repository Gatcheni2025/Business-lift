'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createOwnerOtpLogin}=require('./owner-otp-login.cjs'),{phoneDigest}=require('./case-contract.cjs');
const secret='test-'.repeat(10),number='+27712345678';
function fixture({enabled=true,known=true,proofPhone=number}={}){
 let row=null,sent=0,issued=0;
 const svc=createOwnerOtpLogin({secret,ready:()=>enabled,accountEnabled:async()=>true,issueSession:async({uid})=>{assert.equal(uid,'existing-owner');issued++;return 'fixture-token';},
 otp:{ready:()=>true,start:async()=>{sent++;return {sent:true,challengeId:'verification'};},check:async({code})=>({verified:code==='123456',challengeId:'verification',phoneNumber:proofPhone})},
 repository:{reserveOwnerLoginOtp:async({phoneHash,tokenHash})=>{if(!known)return null;row={id:'case',uid:'existing-owner',phoneHash,tokenHash};return row;},
 recordOwnerLoginOtp:async()=>{row.challengeId='verification';},reserveOwnerLoginCheck:async({tokenHash})=>row?.tokenHash===tokenHash&&row.challengeId&&!row.used?{...row,claimId:'claim'}:null,
 releaseOwnerLoginCheck:async()=>{},consumeOwnerLoginOtp:async()=>{if(row.used)return null;row.used=true;return {proofId:'proof'};}}});
 return {svc,counts:()=>({sent,issued})};
}
test('Existing owner OTP signs in to same UID and cannot be reused',async()=>{
 const f=fixture(),r=await f.svc.start({mobile:number,requestKey:'fixture'});
 assert.equal(r.status,200);assert.equal(f.counts().sent,1);
 assert.equal((await f.svc.confirm({challenge:r.result.challenge,code:'000000'})).status,401);
 assert.equal((await f.svc.confirm({challenge:r.result.challenge,code:'123456'})).result.customToken,'fixture-token');
 assert.equal((await f.svc.confirm({challenge:r.result.challenge,code:'123456'})).status,401);assert.equal(f.counts().issued,1);
});
test('Unknown phone receives generic response and no SMS, never creates account',async()=>{
 const f=fixture({known:false}),r=await f.svc.start({mobile:number,requestKey:'fixture'});
 assert.equal(r.status,200);assert.equal((await f.svc.confirm({challenge:r.result.challenge,code:'123456'})).status,401);assert.deepEqual(f.counts(),{sent:0,issued:0});
});
test('Wrong phone proof and disabled adapter fail closed',async()=>{
 const f=fixture({proofPhone:'+27700000000'}),r=await f.svc.start({mobile:number,requestKey:'fixture'});
 assert.equal((await f.svc.confirm({challenge:r.result.challenge,code:'123456'})).status,401);
 const d=fixture({enabled:false});assert.equal((await d.svc.start({mobile:number,requestKey:'fixture'})).status,401);assert.equal(d.counts().sent,0);
});
