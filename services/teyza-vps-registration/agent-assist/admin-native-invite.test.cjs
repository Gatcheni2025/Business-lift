'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createAdminNativeInvite}=require('./admin-native-invite.cjs');
test('Admin native invitation cannot send arbitrary email or leak setup link',async()=>{
 const token='a'.repeat(64),id='00000000-0000-0000-0000-000000000042';
 let calls=0,sent=0,hash;
 const db={query:async(s,p)=>{calls++;assert.match(s,/admin_issue_native_agent_invite/);assert.equal(p[0].toString('hex'),crypto.createHash('sha256').update(token).digest('hex'));assert.equal(p[1],id);hash=p[2];return {rows:[{response:{status:201,email:'field@example.invalid'}}]};}};
 const deliver=async msg=>{sent++;assert.equal(msg.to,'field@example.invalid');const u=new URL(msg.setupUrl);assert.equal(u.origin,'https://teyza.co.za');assert.equal(u.pathname,'/agent-setup.html');assert.equal(crypto.createHash('sha256').update(u.hash.slice(1)).digest('hex'),hash);return true;};
 const gate=createAdminNativeInvite({db,deliver,ready:()=>true}),admin={role:'admin',scope:'full'};
 await assert.rejects(gate({role:'consultant',scope:'full'},token,{id}),{status:403});
 await assert.rejects(gate(admin,token,{id,email:'attacker@example.invalid'}),{status:400});
 const off=createAdminNativeInvite({db,deliver});await assert.rejects(off(admin,token,{id}),{status:503});
 assert.equal(calls,0);assert.equal(sent,0);
 assert.deepEqual(await gate(admin,token,{id}),{schema:1,state:'invited'});assert.equal(calls,1);assert.equal(sent,1);
});
