'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminNativeRoute}=require('./admin-native-route.cjs');
const token='a'.repeat(64),admin={role:'admin',scope:'full'},id='00000000-0000-0000-0000-000000000001';
test('staff gateway preserves directory, denies unauthenticated actions, exposes readiness and only reserves a validated invitation',async()=>{
 let directoryCalls=0,queries=0,sends=0,up=false;
 const directory=async(_,t,action)=>{assert.equal(t,token);directoryCalls++;return action==='agent-list'?{schema:1,agents:[]}:{schema:1,state:'awaiting_password_setup'};};
 const db={query:async(s,p)=>{queries++;assert.match(s,/admin_issue_native_agent_invite/);assert.equal(p[1],id);return {rows:[{response:{status:201,email:'field@example.invalid'}}]};}};
 const deliver=async x=>{sends++;assert.equal(x.to,'field@example.invalid');assert.match(x.setupUrl,/^https:\/\/teyza.co.za\/agent-setup.html#[A-Za-z0-9_-]{43}$/);return true;};
 const route=createAdminNativeRoute({db,directory,health:async()=>up,deliver});
 await assert.rejects(route({role:'consultant',scope:'full'},token,'agent-list',{}),{status:403});
 await assert.rejects(route(admin,'bad','agent-invite',{id}),{status:403});
 await assert.rejects(route(admin,token,'agent-invite',{id,email:'other@example.invalid'}),{status:400});
 await assert.rejects(route(admin,token,'agent-invite',{id}),{status:503});
 assert.deepEqual(await route(admin,token,'agent-list',{}),{schema:1,agents:[],nativeInviteEnabled:false});
 assert.deepEqual(await route(admin,token,'agent-create',{}),{schema:1,state:'awaiting_password_setup'});
 up=true;assert.deepEqual(await route(admin,token,'agent-list',{}),{schema:1,agents:[],nativeInviteEnabled:true});
 assert.equal(directoryCalls,3);assert.equal(queries,0);assert.equal(sends,0);
 assert.deepEqual(await route(admin,token,'agent-invite',{id}),{schema:1,state:'invited'});assert.equal(queries,1);assert.equal(sends,1);
});
test('health exceptions fail closed before invite issuance',async()=>{
 let queries=0;const route=createAdminNativeRoute({db:{query:async()=>{queries++;}},directory:async()=>({schema:1,agents:[]}),health:async()=>{throw Error('socket');},deliver:async()=>true});
 assert.equal((await route(admin,token,'agent-list',{})).nativeInviteEnabled,false);
 await assert.rejects(route(admin,token,'agent-invite',{id}),{status:503});assert.equal(queries,0);
});
