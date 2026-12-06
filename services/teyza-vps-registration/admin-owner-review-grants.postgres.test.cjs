'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Pool}=require('pg');
const {makeIdentityReview}=require('./owner-intake-service.cjs');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('staff gateway can only list provisional identities via verified Admin authority',async()=>{
 const p=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const c=await p.connect();
 const id='00000000-0000-4000-8000-000000000061';
 const token='61'.repeat(32),digest=require('node:crypto').createHash('sha256').update(token).digest();
 try{
  await c.query("INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES($1,'queue-admin@example.invalid',true,'Queue test admin','active')",[id]);
  await c.query("INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES($1,'queue-admin@example.invalid',true)",[id]);
  await c.query("INSERT INTO teyza.staff_assignments(account_id,role,province,status) VALUES($1,'admin',NULL,'active')",[id]);
  await c.query("INSERT INTO teyza.staff_sessions(account_id,token_hash,role,province,created_at,last_activity_at,activity_seq,absolute_expires_at) VALUES($1,$2,'admin',NULL,now(),now(),1,now()+interval '1 hour')",[id,digest]);
  await c.query('SET ROLE teyza_staff_app');
  const run=makeIdentityReview(c),actor={role:'admin',scope:'full'};
  const result=await run(actor,token,'list',{offset:0});
  assert.equal(result.scope,'vps_provisional_identities_only');
  await assert.rejects(()=>run({role:'nbc',scope:'restricted'},token,'list',{offset:0}),e=>e.status===403);
  await assert.rejects(()=>run(actor,'62'.repeat(32),'list',{offset:0}),e=>e.status===403);
  await assert.rejects(()=>c.query('SELECT * FROM teyza_registration.owner_intake'),e=>e.code==='42501');
  await assert.rejects(()=>c.query("SELECT teyza_registration.admin_release_new_owner(NULL,NULL,NULL,false,false)"),e=>e.code==='42501');
  await assert.rejects(()=>c.query("SELECT teyza_registration.record_owner_intake(NULL,NULL,NULL,NULL,NULL,NULL)"),e=>e.code==='42501');
 }finally{await c.query('RESET ROLE');c.release();await p.end();}
});
