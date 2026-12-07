'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('legacy match is fail closed, live payment guard installed, finance restricted to actual Admin',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const q=async(sql,args=[])=>(await c.query(sql,args)).rows[0]?.r;
 try{
  await c.query('BEGIN');
  // Simulate the hardened production database with no PUBLIC CONNECT.
  await c.query('REVOKE CONNECT ON DATABASE teyza_staff FROM PUBLIC');
  assert.equal(await q("SELECT has_database_privilege('teyza_finance_sync','teyza_staff','CONNECT') AS r"),true);
  assert.equal(await q("SELECT EXISTS(SELECT 1 FROM pg_database d CROSS JOIN LATERAL aclexplode(d.datacl) a JOIN pg_roles r ON r.oid=a.grantee WHERE d.datname='teyza_staff' AND r.rolname='teyza_finance_sync' AND a.privilege_type='CONNECT' AND NOT a.is_grantable) AS r"),true);
  const data={ownerIds:['old-owner'],emails:['old@example.invalid'],subjects:['google.com:old-subject'],places:['old-place'],subscriptionCodes:['SUB_fixture'],accounts:[],totals:{}};
  await c.query("INSERT INTO teyza_registration.legacy_review_registry(singleton,source_sha256,data) VALUES(true,$1,$2)",['a'.repeat(64),JSON.stringify(data)]);
  await c.query('SET LOCAL ROLE teyza_finance_sync');
  assert.equal(await q("SELECT teyza_registration.finance_snapshot_store($1::jsonb) AS r",[JSON.stringify({schema:1,currency:'ZAR',subscriptions:[{code:'SUB_fixture',email:'paid@example.invalid'}],receipts:{}})]),true);
  assert.equal(await q("SELECT has_function_privilege(current_user,'teyza_registration.finance_admin_view(bytea)','EXECUTE') AS r"),false);
  assert.equal(await q("SELECT has_function_privilege(current_user,'teyza_registration.card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean)','EXECUTE') AS r"),false);
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  assert.equal(await q('SELECT teyza_registration.combined_history_ready() AS r'),false);
  assert.equal(await q("SELECT has_table_privilege(current_user,'teyza_registration.legacy_review_registry','SELECT') AS r"),false);
  assert.equal(await q("SELECT has_function_privilege(current_user,'teyza_registration.legacy_registration_verdict(text,text,text,text,text)','EXECUTE') AS r"),false);
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  const check=(uid,email)=>q('SELECT teyza_registration.legacy_registration_verdict($1,$2,$3,$4,$5) AS r',[uid,'google.com','new-subject',email,null]);
  assert.equal((await check('old-owner','new@example.invalid')).hasRegistration,true);
  assert.equal((await check('new-owner','paid@example.invalid')).hasRegistration,true);
  assert.equal((await check('new-owner','new@example.invalid')).complete,false);
  assert.equal(await q("SELECT has_table_privilege(current_user,'teyza_registration.legacy_review_registry','SELECT') AS r"),false);
  await c.query('RESET ROLE');
  await c.query('UPDATE teyza_registration.legacy_review_registry SET coverage_accepted=true,source_freeze_accepted=true');
  assert.equal((await check('new-owner','new@example.invalid')).complete,true);
  assert.equal(await q('SELECT teyza_registration.combined_history_ready() AS r'),true);
  await c.query("UPDATE teyza_registration.finance_provider_snapshot SET observed_at=clock_timestamp()-interval '2 hours'");
  assert.equal((await check('new-owner','new@example.invalid')).complete,false);
  assert.equal(await q('SELECT teyza_registration.combined_history_ready() AS r'),false);
  await c.query("UPDATE teyza_registration.finance_provider_snapshot SET observed_at=clock_timestamp(),data=jsonb_set(data,'{subscriptions}','[]')");
  assert.equal((await check('new-owner','new@example.invalid')).complete,false);
  assert.equal(await q("SELECT count(*)::int AS r FROM pg_trigger WHERE tgname IN ('guard_live_card_history','guard_final_history','guard_renewal_history') AND tgenabled='O'"),3);
  const staff=crypto.randomUUID(),token=crypto.randomBytes(32);
  await c.query("INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES($1,'finance-test@example.invalid',true,'Finance fixture','active')",[staff]);
  await c.query("INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES($1,'finance-test@example.invalid',true)",[staff]);
  await c.query("INSERT INTO teyza.staff_assignments VALUES($1,'admin',NULL,'active')",[staff]);
  await c.query("INSERT INTO teyza.staff_sessions VALUES($1,$2,'admin',NULL,now(),now(),1,now()+interval '1 hour')",[staff,token]);
  await c.query('SET LOCAL ROLE teyza_real_review');
  assert.equal((await q('SELECT teyza_registration.finance_admin_view($1) AS r',[Buffer.alloc(32)])).status,403);
  assert.equal((await q('SELECT teyza_registration.finance_admin_view($1) AS r',[token])).status,200);
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});
