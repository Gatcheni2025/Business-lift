'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Pool}=require('pg');
const {createIntakeService}=require('./owner-intake-service.cjs');
const db=process.env.TEST_DATABASE_URL;
if(db!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI database required');
test('VPS identity release requires full independent Admin and creates no business or staff privilege',async()=>{
 const pool=new Pool({connectionString:db});
 const q=(sql,args=[])=>pool.query(sql,args);
 const admin=Buffer.from('51'.repeat(32),'hex'),nbc=Buffer.from('52'.repeat(32),'hex'),expired=Buffer.from('53'.repeat(32),'hex');
 const adminId='00000000-0000-4000-8000-000000000051',nbcId='00000000-0000-4000-8000-000000000052';
 let v={firebaseUid:'review-fixture-uid',providerId:'google.com',provider:'google',providerSubject:'review-fixture-subject',email:'new-owner@example.invalid',emailVerified:true};
 const service=createIntakeService({db:pool,verify:async()=>v});
 const call=intent=>service({idToken:'synthetic',intent});
 const review=async(token,id,note='Independent identity review complete',a=true,b=true)=>(await q('SELECT teyza_registration.admin_release_new_owner($1,$2,$3,$4,$5) AS response',[token,id,note,a,b])).rows[0].response;
 try{
  // Other suites deliberately revoke the original fixture administrator.
  // Give this suite its own fresh, disposable Admin/NBC sessions instead of
  // weakening the real five-minute session predicate or re-enabling a user.
  await q("INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES($1,'review-admin@example.invalid',true,'Review test admin','active'),($2,'review-nbc@example.invalid',true,'Review test NBC','active')",[adminId,nbcId]);
  await q("INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES($1,'review-admin@example.invalid',true),($2,'review-nbc@example.invalid',true)",[adminId,nbcId]);
  await q("INSERT INTO teyza.staff_assignments(account_id,role,province,status) VALUES($1,'admin',NULL,'active'),($2,'nbc','KwaZulu-Natal','active')",[adminId,nbcId]);
  await q("INSERT INTO teyza.staff_sessions(account_id,token_hash,role,province,created_at,last_activity_at,activity_seq,absolute_expires_at) VALUES($1,$3,'admin',NULL,now(),now(),1,now()+interval '1 hour'),($2,$4,'nbc','KwaZulu-Natal',now(),now(),1,now()+interval '1 hour'),($1,$5,'admin',NULL,now(),now()-interval '6 minutes',1,now()+interval '1 hour')",[adminId,nbcId,admin,nbc,expired]);
  const initial=(await q('SELECT count(*)::int AS n FROM teyza_registration.applications')).rows[0].n;
  assert.equal((await call('new_business')).status,'pending_identity_review');
  assert.equal((await call('new_business')).status,'pending_identity_review');
  const id=(await q("SELECT intake_id FROM teyza_registration.owner_intake WHERE auth_uid='review-fixture-uid'")).rows[0].intake_id;
  const queue=async token=>(await q('SELECT teyza_registration.admin_owner_intake_queue($1,0) AS response',[token])).rows[0].response;
  assert.equal((await queue(nbc)).status,403);assert.equal((await queue(expired)).status,403);
  assert.equal((await queue(admin)).status,200);
  assert(!JSON.stringify(await queue(admin)).includes('review-fixture-subject'));
  assert.equal((await review(nbc,id)).status,403);
  assert.equal((await review(expired,id)).status,403);
  assert.equal((await review(admin,id,'short',false,true)).status,400);
  const released=await review(admin,id);
  assert.equal(released.status,200);assert.equal(released.result.businessApproved,false);
  assert.equal(released.result.merchantAccess,false);assert.equal(released.result.historicalAbsenceVerified,false);
  assert.equal((await review(admin,id)).status,409);
  assert.equal((await call('new_business')).status,'linked_identity');
  assert.equal((await q('SELECT count(*)::int AS n FROM teyza_registration.applications')).rows[0].n,initial);
  const row=(await q('SELECT canonical_owner_id,state FROM teyza_registration.owner_intake WHERE intake_id=$1',[id])).rows[0];
  assert.equal(row.state,'ready_to_register');
  assert.equal((await q('SELECT count(*)::int AS n FROM teyza.staff_assignments WHERE account_id=$1',[row.canonical_owner_id])).rows[0].n,0);
  assert.equal((await q('SELECT count(*)::int AS n FROM teyza_registration.owner_identity_review_audit WHERE intake_id=$1',[id])).rows[0].n,1);
  v={...v,firebaseUid:'review-fixture-existing',providerSubject:'review-fixture-existing',email:'admin@example.invalid'};
  await call('new_business');
  const existing=(await q('SELECT intake_id FROM teyza_registration.owner_intake WHERE auth_uid=$1',[v.firebaseUid])).rows[0].intake_id;
  assert.equal((await review(admin,existing)).status,409);
  v={...v,firebaseUid:'review-fixture-unsure',providerSubject:'review-fixture-unsure',email:'unsure@example.invalid'};
  await call('unsure');
  const unsure=(await q('SELECT intake_id FROM teyza_registration.owner_intake WHERE auth_uid=$1',[v.firebaseUid])).rows[0].intake_id;
  assert.equal((await review(admin,unsure)).status,409);
  assert.equal((await q("SELECT has_function_privilege('teyza_staff_app','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE') AS access")).rows[0].access,false);
  await q('UPDATE teyza.staff_credentials SET enabled=false WHERE account_id=$1',[adminId]);
  assert.equal((await queue(admin)).status,403);
  assert.equal((await review(admin,unsure)).status,403);
 }finally{await pool.end();}
});
