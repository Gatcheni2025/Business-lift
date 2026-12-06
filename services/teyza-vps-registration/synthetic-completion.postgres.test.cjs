'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('combined synthetic claim, membership and independent review; no real business or payment writes',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const id=['completion-fixture','google.com','completion-subject','completion@example.invalid'];
 const who=crypto.randomUUID(),adminId=crypto.randomUUID(),nbcId=crypto.randomUUID(),admin=crypto.randomBytes(32),nbc=crypto.randomBytes(32),expired=crypto.randomBytes(32);
 const q=async(name,params)=>(await c.query('SELECT teyza_registration.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS r',params)).rows[0].r;
 const own=(action,mode=null,code=null,confirm=false,rev=null)=>q('pilot_completion_owner',[...id,action,mode,code,confirm,rev]);
 const review=(token,action='list',rev=null,decision=null,checks=false)=>q('pilot_completion_admin',[token,action,action==='list'?null:who,rev,decision,checks]);
 try{
  const baseline=(await c.query('SELECT (SELECT count(*) FROM teyza_registration.applications)::int a,(SELECT count(*) FROM teyza_registration.consumed_vouchers)::int v,(SELECT count(*) FROM teyza_registration.outbox)::int o')).rows[0];
  // Earlier CI tests deliberately disable their own admin accounts. Use a
  // fresh independent reviewer and a separate restricted consultant.
  await c.query("INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES($1,'completion-admin@example.invalid',true,'Test Admin','active'),($2,'completion-nbc@example.invalid',true,'Test NBC','active')",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES($1,'completion-admin@example.invalid',true),($2,'completion-nbc@example.invalid',true)",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_assignments(account_id,role,province,status) VALUES($1,'admin',NULL,'active'),($2,'nbc','KwaZulu-Natal','active')",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_sessions(account_id,token_hash,role,province,created_at,last_activity_at,activity_seq,absolute_expires_at) VALUES($1,$3,'admin',NULL,now(),now(),1,now()+interval '1 hour'),($2,$4,'nbc','KwaZulu-Natal',now(),now(),1,now()+interval '1 hour'),($1,$5,'admin',NULL,now(),now()-interval '6 minutes',1,now()+interval '1 hour')",[adminId,nbcId,admin,nbc,expired]);
  await q('record_owner_intake',[who,...id,'new_business']);
  assert.equal((await own('membership','voucher','TEYZA-TEST-1188',true,0)).status,403);
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,'+27820000421','verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[crypto.randomUUID(),who]);
  await q('pilot_whatsapp_save',[...id,'same',false]);
  await q('pilot_business_save',[...id,JSON.stringify({name:'Completion Fixture',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''}),true]);
  assert.equal((await own('status')).result.state,'location_required');
  const g=await q('pilot_evidence_context',id);
  const save=(slot,kind)=>q('pilot_evidence_save',[...id,g.contextHash,crypto.randomUUID(),slot,kind,crypto.randomBytes(12),crypto.randomBytes(16),crypto.randomBytes(16),1,true]);
  await save('selfie','selfie');await save('frontage','shop_front');const all=await save('legal','id');
  const loc={latitude:-29.8587,longitude:31.0218,address:'Synthetic acceptance address',area:'Synthetic test area',city:'Durban',province:'KwaZulu-Natal',onSiteDeclared:true,locationPublicationConsent:true,locationReviewRequired:true,ownerAuthorityDeclared:true,duplicateReviewRequired:true};
  await q('pilot_location_save',[...id,g.contextHash,all.assets.map(x=>x.assetId),JSON.stringify(loc),'new',null]);
  assert.equal((await own('status')).result.state,'choose_membership');
  assert.equal((await own('membership','voucher','REAL-123',true,0)).status,400);
  const wait=(await own('membership','request_voucher',null,true,0)).result;
  assert.equal(wait.state,'waiting_for_test_voucher');assert.equal((await own('submit',null,null,true,wait.revision)).status,409);
  const card=(await own('membership','card',null,true,wait.revision)).result;
  assert.equal(card.state,'ready_for_test_submission');assert.equal(card.paymentCollected,false);
  const voucher=(await own('membership','voucher','TEYZA-TEST-1188',true,card.revision)).result;
  const sent=(await own('submit',null,null,true,voucher.revision)).result;
  assert.equal(sent.state,'pending_test_review');assert.equal(sent.registrationCreated,false);
  assert.equal((await own('submit',null,null,true,voucher.revision)).status,409);
  assert.equal((await review(nbc)).status,403);
  assert.equal((await review(expired)).status,403);
  await c.query("UPDATE teyza.accounts SET email='completion@example.invalid' WHERE id=$1",[adminId]);
  await c.query("UPDATE teyza.staff_credentials SET login_email='completion@example.invalid' WHERE account_id=$1",[adminId]);
  assert.equal((await review(admin,'review',sent.revision,'test_accepted',true)).status,403);
  assert(!(await review(admin)).result.items.some(x=>x.id===who));
  await c.query("UPDATE teyza.accounts SET email='completion-admin@example.invalid' WHERE id=$1",[adminId]);
  await c.query("UPDATE teyza.staff_credentials SET login_email='completion-admin@example.invalid' WHERE account_id=$1",[adminId]);
  const list=await review(admin);assert.equal(list.status,200);assert(list.result.items.some(x=>x.id===who&&x.syntheticOnly));
  assert.equal((await review(admin,'review',sent.revision,'test_accepted',false)).status,400);
  assert.equal((await review(admin,'review',sent.revision-1,'test_accepted',true)).status,409);
  const done=(await review(admin,'review',sent.revision,'test_accepted',true)).result;
  assert.equal(done.businessApproved,false);assert.equal(done.membershipActivated,false);
  assert.equal((await own('status')).result.state,'test_accepted');
  assert.equal((await review(admin,'review',sent.revision,'test_accepted',true)).status,409);
  await save('selfie','selfie');assert.equal((await own('status')).result.state,'location_required');
  assert(!(await review(admin)).result.items.some(x=>x.id===who));
  assert.deepEqual((await c.query('SELECT (SELECT count(*) FROM teyza_registration.applications)::int a,(SELECT count(*) FROM teyza_registration.consumed_vouchers)::int v,(SELECT count(*) FROM teyza_registration.outbox)::int o')).rows[0],baseline);
  for(const role of ['teyza_evidence_pilot','teyza_staff_app']){
   assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.pilot_completion','SELECT,INSERT,UPDATE,DELETE') AS r",[role])).rows[0].r,false);
  }
  assert.equal((await c.query("SELECT has_function_privilege('teyza_evidence_pilot','teyza_registration.pilot_completion_admin(bytea,text,uuid,integer,text,boolean)','EXECUTE') AS r")).rows[0].r,false);
 }finally{c.release();await pool.end();}
});
