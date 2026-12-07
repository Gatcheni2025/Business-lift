'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('public evidence requires admitted owner and genuine current contact; direct and staff writes denied',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const a=['public-evidence-owner','google.com','public-evidence-sub','public-evidence@example.invalid'],old=['public-evidence-pilot','google.com','public-evidence-pilot-sub','public-evidence-pilot@example.invalid'];
 const q=async(name,args)=>(await c.query('SELECT teyza_registration.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS r',args)).rows[0].r;
 try{
  await c.query('BEGIN');
  await q('record_owner_intake',[crypto.randomUUID(),...old,'new_business']);
  await q('public_contact_admit',[crypto.randomUUID(),...a,'new_business','public-contact-v1',true]);
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  assert.equal((await q('public_real_attestation_status',old)).status,403);
  assert.equal((await q('public_real_attestation_status',a)).status,403); // no Twilio contact proof
  assert.equal((await q('public_real_evidence_context',a)).status,403);
  assert.equal((await q('public_real_review_status',old)).status,403);
  assert.equal((await q('public_real_capture_withdraw',[...old,true])).status,403);
  await c.query('RESET ROLE');
  assert.equal((await c.query("SELECT rolcanlogin FROM pg_roles WHERE rolname='teyza_public_evidence'")).rows[0].rolcanlogin,false);
  for(const table of ['owner_intake','public_contact_admissions','real_evidence_assets','real_business_attestations','applications']){
   assert.equal((await c.query("SELECT has_table_privilege('teyza_public_evidence',$1,'SELECT,INSERT,UPDATE,DELETE') AS ok",['teyza_registration.'+table])).rows[0].ok,false);
   assert.equal((await c.query("SELECT has_table_privilege('teyza_real_review',$1,'SELECT,INSERT,UPDATE,DELETE') AS ok",['teyza_registration.'+table])).rows[0].ok,false);
  }
  assert.equal((await c.query("SELECT has_function_privilege('teyza_public_evidence','teyza_registration.real_capture_grant(bytea,uuid,uuid,boolean)','EXECUTE') AS ok")).rows[0].ok,false);
  assert.equal((await c.query("SELECT has_function_privilege('teyza_staff_app','teyza_registration.real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)','EXECUTE') AS ok")).rows[0].ok,false);
  assert.equal((await c.query("SELECT has_function_privilege('teyza_public_evidence','teyza_registration.real_attestation_save(text,text,text,text,uuid,jsonb,text,boolean,boolean)','EXECUTE') AS ok")).rows[0].ok,false);
  await c.query('SET LOCAL ROLE teyza_real_review');
  assert.equal((await q('real_attestation_queue',[Buffer.alloc(32)])).status,403);
  assert.equal((await q('real_capture_grant',[Buffer.alloc(32),crypto.randomUUID(),crypto.randomUUID(),true])).status,403);
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});
