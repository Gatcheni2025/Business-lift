'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createAdminDirectory}=require('./admin-directory.cjs');
const token='a'.repeat(64),key='b'.repeat(64),admin={role:'admin',scope:'full'};
test('Admin list requires full role, hashes original server session, and respects DB denial',async()=>{
 let calls=0;
 const f=createAdminDirectory({db:{query:async(sql,p)=>{calls++;assert.match(sql,/admin_agent_list/);assert.deepEqual(p,[crypto.createHash('sha256').update(token).digest()]);return {rows:[{response:{status:403}}]};}}});
 await assert.rejects(f({role:'agent',scope:'full'},token,'agent-list',{}),{status:403});assert.equal(calls,0);
 await assert.rejects(f(admin,token,'agent-list',{}),{status:403});assert.equal(calls,1);
});
test('Admin creation stores a phone HMAC, not raw phone; never creates a seller/charge',async()=>{
 const f=createAdminDirectory({readSecret:()=>key,db:{query:async(sql,p)=>{
  assert.match(sql,/admin_create_agent/);assert.equal(p[4],crypto.createHmac('sha256',key).update('+27798261972').digest('hex'));assert.equal(p[5],'1972');assert.equal(p[3],'agent@example.invalid');assert.ok(!p.includes('+27798261972'));
  return {rows:[{response:{status:201,result:{schema:1,state:'awaiting_password_setup'}}}]};
 }}});
 const data={name:'Fixture Agent',email:'Agent@example.invalid',phone:'079 826 1972',province:'KwaZulu-Natal',area:'Durban'};
 assert.equal((await f(admin,token,'agent-create',data)).state,'awaiting_password_setup');
 await assert.rejects(f(admin,token,'agent-create',{...data,phone:'123'}),{status:400});
});
