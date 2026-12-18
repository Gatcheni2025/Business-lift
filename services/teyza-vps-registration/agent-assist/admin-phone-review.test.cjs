'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createAdminPhoneReview}=require('./admin-phone-review.cjs');
const token='a'.repeat(64),id={role:'admin',scope:'full'},body={intakeId:'12345678-abcd-1234-abcd-123456789abc',snapshotHash:'b'.repeat(64),sourceHash:'c'.repeat(64),note:'Independent evidence and history reviewed',confirm:true};
test('phone history review uses only the authenticated Admin session, not agent claims',async()=>{
 let calls=0;
 const review=createAdminPhoneReview({db:{query:async(q,p)=>{
  assert.match(q,/record_history_clearance/);assert(Buffer.isBuffer(p[0]));assert.notEqual(p[0].toString('hex'),token);assert.deepEqual(p.slice(1),[body.intakeId,body.snapshotHash,body.sourceHash,body.note,true]);
  calls++;return {rows:[{ok:true}]};
 }}});
 await assert.rejects(review({role:'agent',scope:'full'},token,body),e=>e.status===403);
 await assert.rejects(review(id,token,{...body,confirm:false}),e=>e.status===400);
 assert.equal(calls,0);
 assert.equal((await review(id,token,body)).state,'history_clearance_recorded');assert.equal(calls,1);
});
test('database disagreement does not become business approval',async()=>{
 const review=createAdminPhoneReview({db:{query:async()=>({rows:[{ok:false}]})}});
 await assert.rejects(review(id,token,body),e=>e.status===409);
});
