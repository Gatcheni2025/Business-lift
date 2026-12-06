'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {makeVerification}=require('./admin-verification.cjs');
const admin={role:'admin',scope:'full'},token='a'.repeat(64);
test('Admin adapter validates role, input and hashed token; no review actions exposed',async()=>{
 let calls=[];
 const f=makeVerification({query:async(q,args)=>{calls.push([q,args]);return {rows:[{response:{status:200,result:{scope:'vps_submitted_applications_only'}}}]};}});
 for(const identity of [{role:'nbc',scope:'acquisition'},{role:'admin',scope:'support'},null])
  await assert.rejects(()=>f(identity,token,'list',{filter:'all',offset:0}),e=>e.status===403);
 await assert.rejects(()=>f(admin,'invalid','list',{filter:'all',offset:0}),e=>e.status===403);
 for(const input of [{filter:'all',offset:-1},{filter:'all',offset:0,ownerId:'other'},{filter:'unknown',offset:0}])
  await assert.rejects(()=>f(admin,token,'list',input),e=>e.status===400);
 await assert.rejects(()=>f(admin,token,'approve',{id:'one'}),e=>e.status===404);
 assert.equal(calls.length,0);
 await f(admin,token,'list',{filter:'all',offset:0});
 assert.match(calls[0][0],/admin_queue/);assert.deepEqual(calls[0][1][0],crypto.createHash('sha256').update(token).digest());
 await f(admin,token,'detail',{id:'test-1'});assert.match(calls[1][0],/admin_detail/);
});
