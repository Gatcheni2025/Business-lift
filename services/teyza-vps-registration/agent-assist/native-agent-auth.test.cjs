'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const {createNativeAgentAuth,createNativeAgentInvites}=require('./native-agent-auth.cjs');
const sha=x=>createHash('sha256').update(x).digest('hex');
test('Admin-authenticated invite verifies recorded email possession, then password login uses VPS session',async()=>{
 const id=randomUUID(),address='agent@example.invalid',uid='teyza-native-agent-'+id,staffToken='a'.repeat(64);
 let invited,delivered,record,active=true,attempts=0,ready=false;
 const repo={
  async issueInvite(staffHash,agentId,tokenHash){if(staffHash.toString('hex')!==sha(staffToken)||agentId!==id)return {status:403};invited=tokenHash;return {status:201,email:address};},
  async reserve(){return ++attempts<=10;},
  async redeem(hash,email,stored){if(hash!==invited||email!==address||record)return false;record={uid,version:1,stored};return true;},
  async lookup(email){return email===address?record:null;},eligible:async u=>active&&u===uid
 };
 const sessions={issue:async x=>{assert.deepEqual(x,{kind:'agent',uid,credentialVersion:1});return 'native-test-session';}};
 const auth=await createNativeAgentAuth({repository:repo,sessions,secret:'b'.repeat(64),ready:()=>ready});
 const invites=createNativeAgentInvites({repository:repo,deliver:async d=>{delivered=d;return true;},ready:()=>ready});
 assert.equal((await invites({staffToken,id})).status,503);
 ready=true;
 assert.equal((await invites({staffToken:'c'.repeat(64),id})).status,403);
 const issued=await invites({staffToken,id});assert.deepEqual(issued.result,{schema:1,state:'invited'});
 const url=new URL(delivered.setupUrl),token=url.hash.slice(1);
 assert.equal(delivered.to,address);assert.equal(sha(token),invited);assert.notEqual(token,invited);
 assert.equal((await auth.setup({token,address:'other@example.invalid',password:'a secure password',requestKey:'trusted'})).status,401);
 const password='fixture password 125!';
 assert.equal((await auth.setup({token,address,password,requestKey:'trusted'})).status,200);
 assert.notEqual(record.stored.hash,password);
 assert.equal((await auth.setup({token,address,password,requestKey:'trusted'})).status,401);
 assert.equal((await auth.login({address,password:'wrong',requestKey:'trusted'})).status,401);
 assert.equal((await auth.login({address:'unknown@example.invalid',password,requestKey:'trusted'})).status,401);
 const login=await auth.login({address,password,requestKey:'trusted'});
 assert.equal(login.status,200);assert.equal(login.result.sessionToken,'native-test-session');assert.equal(login.result.customToken,undefined);
 active=false;assert.equal((await auth.login({address,password,requestKey:'trusted'})).status,401);
});
test('mail delivery uncertainty returns no token and does not retry',async()=>{
 let calls=0;const invite=createNativeAgentInvites({repository:{issueInvite:async()=>({status:201,email:'agent@example.invalid'})},
 deliver:async()=>{calls++;throw Error('transport unknown');},ready:()=>true});
 const r=await invite({staffToken:'a'.repeat(64),id:randomUUID()});
 assert.equal(r.status,503);assert.equal(calls,1);assert.equal(r.result.setupUrl,undefined);
});
