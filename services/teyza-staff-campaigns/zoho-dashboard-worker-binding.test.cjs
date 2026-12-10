'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{transport}=require('./zoho-dashboard-worker-binding.cjs');
const id='12345678-1234-1234-1234-123456789abc',job={id,recipient:'requested@example.org',artwork:false,subject:'Requested',body:'Requested reply'},mid='<test@teyza.co.za>';
test('provider is selected by durable server audit, not recipient or client field',async()=>{
 let route='zoho',calls=[];
 const t=transport({value:async()=>route,zoho:{send:async()=>{calls.push('zoho');return {messageId:'1726208416259127700',mailId:mid}}},brevo:{send:async()=>{calls.push('brevo');return {messageId:mid,mailId:mid}}}});
 assert.equal((await t.sendBusiness(job,null)).providerId,'1726208416259127700');
 route='brevo';assert.equal((await t.sendBusiness(job,null)).providerId,mid);
 route=null;await assert.rejects(t.sendBusiness(job,null));assert.deepEqual(calls,['zoho','brevo']);
});
test('ambiguous provider result is not retried or sent via another provider',async()=>{
 let sent=0;
 const t=transport({value:async()=> 'zoho',zoho:{send:async()=>{sent++;return {messageId:'not-confirmed'}}},brevo:{send:async()=>{throw Error('No fallback')}}});
 await assert.rejects(t.sendBusiness(job,null));assert.equal(sent,1);
});
test('internal test is fixed, isolated and records Zoho message ID',async()=>{
 let finished=null,sends=0;
 const t=transport({value:async(q,a)=>{if(q.includes('_claim'))return {id,recipient:'admin@teyza.co.za'};if(q.includes('_allowed'))return true;if(q.includes('_finish')){finished=a;return true;}throw Error(q);},zoho:{send:async(j,a)=>{sends++;assert.equal(j.recipient,'admin@teyza.co.za');assert.match(j.subject,/Teyza Admin Zoho test/);assert.match(j.body,/internal email delivery test/);assert.equal(a,null);return {messageId:'1726208416259127700',mailId:mid};}},brevo:{}});
 await t.runTest();assert.equal(sends,1);assert.deepEqual(finished,[id,'accepted','1726208416259127700',mid]);
});
test('expired internal session or non-company recipient does not send',async()=>{
 for(const recipient of ['admin@teyza.co.za','other@example.org']){
  let sends=0;
  const t=transport({value:async(q)=>q.includes('_claim')?{id,recipient}:q.includes('_allowed')?false:true,zoho:{send:async()=>{sends++;}},brevo:{}});
  await t.runTest();assert.equal(sends,0);
 }
});

test('self-address test uses Zoho only and returns its message reference',async()=>{
 let finished=null,sends=0;
 const t=transport({value:async(q,a)=>q.includes('_claim')?{id,recipient:'support@teyza.co.za'}:q.includes('_allowed')?true:(finished=a,true),zoho:{send:async(j)=>{sends++;assert.equal(j.recipient,'support@teyza.co.za');assert.match(j.body,/internal email delivery test/);return {messageId:'123456789',mailId:mid};}},brevo:{send:async()=>{throw Error('No Brevo test');}}});
 await t.runTest();assert.equal(sends,1);assert.deepEqual(finished,[id,'accepted','123456789',mid]);
});

const {bindWorker}=require('./zoho-dashboard-worker-binding.cjs');
test('scheduled test uses its own restricted client and releases it; business uses only supplied active helper',async()=>{
 let released=0,connects=0,sends=0,finished=null,calls=[];
 const client={query:async(q,a)=>{calls.push(q);return {rows:[{value:q.includes('current_user')?'teyza_mail_live':q.includes('_claim')?{id,recipient:'support@teyza.co.za'}:q.includes('_allowed')?true:q.includes('_finish')?(finished=a,true):null}]};},release(){released++;}};
 const dual=bindWorker({connect:async()=>{connects++;return client;},zoho:{send:async()=>{sends++;return {messageId:'123456789',mailId:mid};}},brevo:{}});
 // No scheduled-test connection is borrowed during an existing business reservation.
 assert.equal((await dual.forBusiness(async()=> 'zoho').sendBusiness(job,null)).providerId,'123456789');
 assert.equal(connects,0);
 await dual.runTest();assert.equal(connects,1);assert.equal(released,1);assert.equal(sends,2);
 assert.deepEqual(finished,[id,'accepted','123456789',mid]);
 assert.match(calls[0],/current_user/);
});
test('unexpected role or failed claim cannot send, and failure logs omit secrets',async()=>{
 for(const role of ['postgres','teyza_mail_live']){
  let released=0,sends=0,claims=0,logs=[];
  const dual=bindWorker({connect:async()=>({query:async(q)=>{if(q.includes('current_user'))return {rows:[{value:role}]};claims++;throw Object.assign(Error('secret-token-NEVER-LOG'),{code:'42501'});},release(){released++;}}),zoho:{send:async()=>{sends++;}},brevo:{},log:x=>logs.push(x)});
  await dual.runTest();assert.equal(sends,0);assert.equal(released,1);
  assert.equal(claims,role==='postgres'?0:1);
  assert.doesNotMatch(logs.join(' '),/secret-token/);
  if(role==='teyza_mail_live')assert.match(logs.join(' '),/stage=claim.*code=42501/);
 }
});
test('expired queued test is blocked rather than resubmitted; no business record touched',async()=>{
 let sent=0,completion;
 const dual=bindWorker({connect:async()=>({query:async(q,a)=>({rows:[{value:q.includes('current_user')?'teyza_mail_live':q.includes('_claim')?{id,recipient:'support@teyza.co.za'}:q.includes('_allowed')?false:(completion=a,true)}]}),release(){}}),zoho:{send:async()=>{sent++;}},brevo:{}});
 await dual.runTest();assert.equal(sent,0);assert.deepEqual(completion,[id,'blocked',null,null]);
});
