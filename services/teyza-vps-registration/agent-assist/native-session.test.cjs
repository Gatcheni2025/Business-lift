'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createNativeSessions,createPgNativeSessionStore}=require('./native-session.cjs');
const {createHash,randomUUID}=require('node:crypto');
function fixture(){
 const records=new Map(),proofs=new Set();let owner=true,agent=true;
 const store={
  async issue(r){if(r.proofId&&proofs.has(r.proofId))return false;if(r.proofId)proofs.add(r.proofId);records.set(r.tokenHash,{...r,authTimeMs:Date.now()});return true;},
  async find(h){return records.get(h)??null;},
  async revoke(h){return records.delete(h);}
 };
 return {records,disableOwner:()=>owner=false,disableAgent:()=>agent=false,auth:createNativeSessions({store,ownerEligible:async()=>owner,agentEligible:async()=>agent})};
}
test('owner OTP session opaque and stored as digest only; proof cannot mint twice',async()=>{
 const {auth,records}=fixture(),proofId=randomUUID();
 const token=await auth.issue({kind:'owner',uid:'teyza-phone-fixture',proofId});
 assert.match(token,/^vps1\.[A-Za-z0-9_-]{43}$/);
 assert.equal(records.has(token),false);
 assert.equal(records.has(createHash('sha256').update(token).digest('hex')),true);
 assert.equal((await auth.verify(token,'owner')).proofId,proofId);
 await assert.rejects(auth.issue({kind:'owner',uid:'teyza-phone-fixture',proofId}),/unavailable/);
 await assert.rejects(auth.verify(token,'agent'),/unavailable/);
});
test('agent and owner sessions isolated; suspension and revocation deny',async()=>{
 const f=fixture(),a=await f.auth.issue({kind:'agent',uid:'agent-test',credentialVersion:1}),
 o=await f.auth.issue({kind:'owner',uid:'owner-test',credentialVersion:2});
 assert.equal((await f.auth.verify(a,'agent')).uid,'agent-test');
 await assert.rejects(f.auth.verify(a,'owner'));
 f.disableAgent();await assert.rejects(f.auth.verify(a,'agent'));
 assert.equal(await f.auth.revoke(o),true);
 await assert.rejects(f.auth.verify(o,'owner'));
});
test('reject mixed proofs, missing credentials, external tokens and disabled owners',async()=>{
 const f=fixture();const proofId=randomUUID();
 for(const r of [{kind:'owner',uid:'owner',proofId,credentialVersion:1},{kind:'owner',uid:'owner'},
 {kind:'agent',uid:'agent',proofId},{kind:'admin',uid:'admin',credentialVersion:1}])await assert.rejects(f.auth.issue(r));
 await assert.rejects(f.auth.verify('firebase.jwt.fixture','owner'));
 const t=await f.auth.issue({kind:'owner',uid:'owner',proofId});
 f.disableOwner();await assert.rejects(f.auth.verify(t,'owner'));await assert.rejects(f.auth.issue({kind:'owner',uid:'owner',credentialVersion:1}));
});
test('postgres adapter issues with parameterized proof or exact credential version and queries only active sessions',async()=>{
 const calls=[],store=createPgNativeSessionStore({query:async(q,p)=>{calls.push([q,p]);return {rowCount:1,rows:[{uid:'owner',kind:'owner'}]};}});
 const hash='a'.repeat(64),proofId=randomUUID();
 await store.issue({kind:'owner',uid:'owner',proofId,credentialVersion:null,tokenHash:hash});
 assert.deepEqual(calls[0][1],[hash,'owner',proofId]);assert.match(calls[0][0],/p\.consumed_at IS NULL/);
 await store.issue({kind:'agent',uid:'agent',proofId:null,credentialVersion:3,tokenHash:hash});
 assert.deepEqual(calls[1][1],[hash,'agent',3]);assert.match(calls[1][0],/a\.state='approved'/);
 await store.find(hash);assert.match(calls[2][0],/s\.revoked_at IS NULL AND s\.expires_at>clock_timestamp/);
 await store.revoke(hash);assert.match(calls[3][0],/SET revoked_at/);
});
