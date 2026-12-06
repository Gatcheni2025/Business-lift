'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Pool}=require('pg'),{createIntakeService}=require('./owner-intake-service.cjs');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('isolated pilot role can request verified intake but cannot read or approve identities',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 try{
  await c.query('SET ROLE teyza_registration_intake');
  const service=createIntakeService({db:c,verify:async()=>({firebaseUid:'pilot-role-fixture',provider:'google',providerId:'google.com',providerSubject:'pilot-role-subject',email:'pilot-role@example.invalid',emailVerified:true})});
  assert.equal((await service({idToken:'synthetic',intent:'new_business'})).status,'pending_identity_review');
  for(const sql of ['SELECT * FROM teyza_registration.owner_intake','SELECT * FROM teyza.accounts','SELECT * FROM teyza_registration.applications','SELECT * FROM teyza_registration.private_evidence','SELECT * FROM teyza.staff_sessions',
    'SELECT teyza_registration.admin_owner_intake_queue(NULL,0)','SELECT teyza_registration.admin_release_new_owner(NULL,NULL,NULL,false,false)'])
   await assert.rejects(()=>c.query(sql),e=>e.code==='42501');
  await c.query('RESET ROLE');
  assert.equal((await c.query("SELECT count(*)::int AS n FROM teyza_registration.owner_intake WHERE auth_uid='pilot-role-fixture'")).rows[0].n,1);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM teyza.accounts WHERE email='pilot-role@example.invalid'")).rows[0].n,0);
 }finally{await c.query('RESET ROLE');c.release();await pool.end();}
});
