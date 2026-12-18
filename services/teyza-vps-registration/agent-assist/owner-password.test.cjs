'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {hashPassword,matches,createOwnerPasswords}=require('./owner-password.cjs');
const secret='s'.repeat(40),password='fixture-password-123!';
test('Passwords are salted, verified, and never stored in plaintext',async()=>{
 const a=await hashPassword(password),b=await hashPassword(password);
 assert.notEqual(a.salt,b.salt);assert.notEqual(a.hash,b.hash);assert.equal(JSON.stringify(a).includes(password),false);
 assert.equal(await matches(password,a),true);assert.equal(await matches('wrong-password',a),false);
 await assert.rejects(hashPassword('short'));
});
test('One-time verified owner setup, no overwrite, password returns canonical UID',async()=>{
 let entry=null,allowed=true,minted=[];
 const dummy=await hashPassword('dummy-credential-never-used');
 const auth=createOwnerPasswords({secret,dummyHash:dummy,
 verifyRecentOwnerOtp:async t=>t==='owner-otp'?{uid:'owner',phoneNumber:'+27712345678',otpProofId:'receipt'}:null,
 accountEnabled:async uid=>uid==='owner'&&allowed,
 issueSession:async value=>{minted.push(value);return 'fixture-token';},
 repository:{insertInitial:async r=>{if(entry)return false;entry={...r,version:1};return true;},reserveLoginAttempt:async()=>true,findByPhoneHash:async hash=>entry?.phoneHash===hash?entry:null}});
 assert.equal((await auth.initial({bearer:'agent',password})).status,401);
 assert.equal((await auth.initial({bearer:'owner-otp',password})).status,200);
 assert.equal((await auth.initial({bearer:'owner-otp',password:'another-password!'})).status,409);
 assert.equal((await auth.login({mobile:'0712345678',password:'bad',requestKey:'fixture'})).status,401);
 assert.equal((await auth.login({mobile:'0712345678',password,requestKey:'fixture'})).status,200);
 assert.deepEqual(minted,[{uid:'owner',credentialVersion:1}]);
 allowed=false;assert.equal((await auth.login({mobile:'0712345678',password,requestKey:'fixture'})).status,401);
});
