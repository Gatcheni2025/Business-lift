'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createReferralGateway,unseal,ROUTE}=require('./referral-gateway.cjs');
const key=Buffer.alloc(32,5),now=Date.parse('2026-12-11T09:00:00Z');
const account={firebaseUid:'new-user',email:'new@example.invalid',emailVerified:true,providerId:'google.com',accountCreatedAt:now-1000};
const jpeg=Buffer.from([255,216,255,1,2,3,255,217]);
const proof={merchant:'Local market',address:'Durban, KZN',purchaseDate:'2026-12-11',kind:'receipt',mime:'image/jpeg',image:jpeg.toString('base64'),consent:true};
function fixture({enabled=true,verified=account,ready=true,legacyAcquisitionEnabled=true}={}){
 const calls=[],scans=[];
 const db={query:async(sql,args)=>{calls.push({sql,args:args.map(a=>Buffer.isBuffer(a)?Buffer.from(a):a)});return {rows:[{response:args[3].endsWith('claim_ready')&&!ready?{status:409}:{status:200,result:{joined:0,shareActions:0}}}]};}};
 const handler=createReferralGateway({db,verify:async()=>verified,processImage:async(b,m)=>{scans.push(m);return Buffer.from(jpeg);},key,enabled,legacyAcquisitionEnabled,clock:()=>now});
 const send=(action,data,patch={})=>{const b=Buffer.from(JSON.stringify({action,data}));return handler({url:ROUTE,method:'POST',headers:{authorization:'Bearer test.token.fixture.secret','content-type':'application/json','content-length':String(b.length),...patch},readBytes:async()=>b});};
 return {calls,scans,send};
}
test('locked, unsigned and missing account-creation metadata never touch the ledger',async()=>{
 for(const v of [{enabled:false},{verified:null},{verified:{...account,accountCreatedAt:null}},{verified:{...account,emailVerified:false}}]){
  const f=fixture(v);assert.notEqual((await f.send('dashboard',{})).status,200);assert.equal(f.calls.length,0);
 }
});
test('strict actions reject client-supplied beneficiary or payout amount',async()=>{
 const f=fixture();assert.equal((await f.send('join',{code:'a'.repeat(32),inviterUid:'evil'})).status,400);
 assert.equal((await f.send('claim',{...proof,amount:500000})).status,400);
 assert.equal((await f.send('approve',{})).status,400);assert.equal((await f.send('reward_request',{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',choice:'cash',beneficiary:'evil'})).status,400);assert.equal(f.calls.length,0);
 assert.equal((await f.send('join',{code:'a'.repeat(32)})).status,200);assert.equal(f.calls[0].args[0],account.firebaseUid);
 assert.equal(f.calls[0].args[1].length,64);
});
test('ineligible shopper cannot upload evidence; accepted image is scanned then sealed with bound identity',async()=>{
 const denied=fixture({ready:false});assert.equal((await denied.send('claim',proof)).status,409);assert.equal(denied.scans.length,0);
 const f=fixture();assert.equal((await f.send('claim',{...proof,consent:false})).status,400);
 assert.equal((await f.send('claim',proof)).status,200);assert.deepEqual(f.scans,['image/jpeg']);
 assert.deepEqual(f.calls.map(c=>c.args[3]),['claim_ready','claim']);
 const args=f.calls[1].args;
 assert.deepEqual(JSON.parse(args[4]),{merchant:proof.merchant,address:proof.address,purchaseDate:proof.purchaseDate,kind:proof.kind});
 assert.notDeepEqual(args[5],jpeg);assert.equal(args[6],crypto.createHash('sha256').update(jpeg).digest('hex'));
 assert.deepEqual(unseal(key,account.firebaseUid,args[6],args[5]),jpeg);
 assert.throws(()=>unseal(key,'another-user',args[6],args[5]));
});
test('image consent and type are mandatory, upload cannot carry recipient or reward fields',async()=>{
 const f=fixture();for(const p of [{...proof,image:'%%%'},{...proof,mime:'application/pdf'},{...proof,consent:false},{...proof,referrer:'someone'}])assert.equal((await f.send('claim',p)).status,400);
 assert.equal(f.calls.length,0);
});

test('New challenge counts only explicit confirmed events, not launch or copy',async()=>{
 const f=fixture();
 assert.equal((await f.send('challenge_confirm',{eventId:'a'.repeat(32),confirmed:false})).status,400);
 assert.equal((await f.send('challenge_confirm',{eventId:'a'.repeat(32),confirmed:true,recipient:'friend'})).status,400);
 assert.equal(f.calls.length,0);
 assert.equal((await f.send('challenge_confirm',{eventId:'a'.repeat(32),confirmed:true})).status,200);
 assert.match(f.calls[0].sql,/teyza_referrals\.challenge_request/);
 assert.equal((await f.send('challenge_join',{code:'b'.repeat(32)})).status,200);
 assert.equal((await f.send('challenge_reward_request',{choice:'data'})).status,200);
 assert.equal((await f.send('challenge_reward_request',{choice:'cash'})).status,200);
 assert.equal((await f.send('challenge_reward_request',{choice:'wicode'})).status,200);
 assert.equal((await f.send('challenge_reward_request',{choice:'unknown'})).status,400);
});
test('New challenge proof is gated by server eligibility before image scanning',async()=>{
 const denied=fixture({ready:false});
 assert.equal((await denied.send('challenge_claim',proof)).status,409);
 assert.equal(denied.scans.length,0);
 const f=fixture();
 assert.equal((await f.send('challenge_claim',proof)).status,200);
 assert.deepEqual(f.calls.map(c=>c.args[3]),['challenge_claim_ready','challenge_claim']);
 assert.deepEqual(unseal(key,account.firebaseUid,f.calls[1].args[6],f.calls[1].args[5]),jpeg);
});

test('Production challenge disables new legacy acquisition without losing historical claims',async()=>{
 const f=fixture({legacyAcquisitionEnabled:false});
 assert.equal((await f.send('share',{eventId:'a'.repeat(32)})).status,409);
 assert.equal((await f.send('join',{code:'a'.repeat(32)})).status,409);
 assert.equal((await f.send('dashboard',{})).status,200);
 assert.equal((await f.send('challenge_confirm',{eventId:'b'.repeat(32),confirmed:true})).status,200);
});

test('Continuing claims cannot specify amount or beneficiary',async()=>{
 const f=fixture();
 const data={choice:'cash',eventId:'b'.repeat(32)};
 for(const invalid of [{...data,amountCents:10000},{...data,ownerUid:'other'},{...data,choice:'other'},{...data,eventId:'bad'}])
  assert.equal((await f.send('challenge_continuing_request',invalid)).status,400);
 assert.equal(f.calls.length,0);
 assert.equal((await f.send('challenge_continuing_request',data)).status,200);
 assert.equal(f.calls[0].args[3],'challenge_continuing_request');
});
