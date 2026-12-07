'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('public contact grants are narrow, pilot proofs cannot be adopted, owners remain isolated',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const a=['public-owner-a','google.com','public-sub-a','public-a@example.invalid'],b=['public-owner-b','apple.com','public-sub-b','public-b@example.invalid'],old=['public-old-pilot','google.com','old-sub','old@example.invalid'];
 const phone='+27820000471',notice='public-contact-v1';
 const q=async(name,args)=>(await c.query('SELECT teyza_registration.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS r',args)).rows[0].r;
 const admit=(id,intent='new_business',consent=true)=>q('public_contact_admit',[crypto.randomUUID(),...id,intent,notice,consent]);
 try{
  await c.query('BEGIN');
  // Shift only disposable earlier test attempts outside the budget window; rollback all changes.
  await c.query("UPDATE teyza_registration.pilot_phone_challenges SET created_at=created_at-interval '2 days',expires_at=expires_at-interval '2 days',verified_at=verified_at-interval '2 days'");
  await q('record_owner_intake',[crypto.randomUUID(),...old,'new_business']);
  assert.equal((await c.query("SELECT rolcanlogin FROM pg_roles WHERE rolname='teyza_public_contact'")).rows[0].rolcanlogin,false);
  await c.query('SET LOCAL ROLE teyza_public_contact');
  assert.equal((await admit(a,'new_business',false)).status,400);
  assert.equal((await admit(old)).status,409);
  assert.equal((await admit(b,'existing_business')).result.status,'assisted_review');
  assert.equal(await q('public_contact_admitted',old),false);
  assert.equal((await q('public_phone_status',old)).status,403);
  assert.equal((await admit(a)).status,200);
  assert.equal((await admit(b)).status,200);
  assert.equal((await admit(a)).status,200);
  assert.equal(await q('public_contact_admitted',a),true);
  assert.equal(await q('public_contact_admitted',[a[0],a[1],b[2],a[3]]),false);
  const challenge=crypto.randomUUID();
  assert.equal((await q('public_phone_reserve',[challenge,...a,phone])).status,200);
  assert.equal((await q('public_phone_reserve',[crypto.randomUUID(),...b,phone])).status,409);
  assert.equal((await q('public_phone_claim',[challenge,...b,phone])).status,409);
  assert.equal((await q('public_phone_claim',[challenge,...a,phone])).status,200);
  assert.equal((await q('public_phone_finish',[challenge,...a,phone,true])).status,200);
  assert.equal((await q('public_phone_finish',[challenge,...a,phone,true])).status,409);
  assert.deepEqual(await q('public_phone_status',a),{status:200,verified:true,last4:'0471'});
  assert.deepEqual(await q('public_phone_status',b),{status:200,verified:false,last4:null});
  assert.equal((await q('public_phone_reserve',[crypto.randomUUID(),...b,phone])).status,409);
  assert.equal((await q('public_whatsapp_save',[...a,'none',false])).status,200);
  assert.equal((await q('public_whatsapp_status',a)).choice,'none');
  await c.query('RESET ROLE');
  for(const table of ['owner_intake','public_contact_admissions','pilot_phone_challenges','real_evidence_assets','applications']){
   assert.equal((await c.query("SELECT has_table_privilege('teyza_public_contact',$1,'SELECT,INSERT,UPDATE,DELETE') AS ok",['teyza_registration.'+table])).rows[0].ok,false);
  }
  for(const fn of ['record_owner_intake(uuid,text,text,text,text,text)','twilio_phone_reserve(uuid,text,text,text,text,text)','admin_release_new_owner(bytea,uuid,text,boolean,boolean)','real_attestation_save(text,text,text,text,uuid,jsonb,text,boolean,boolean)','real_capture_grant(bytea,uuid,uuid,boolean)']){
   assert.equal((await c.query("SELECT has_function_privilege('teyza_public_contact',$1,'EXECUTE') AS ok",['teyza_registration.'+fn])).rows[0].ok,false);
  }
  for(const role of ['teyza_registration_intake','teyza_staff_app','teyza_real_evidence','teyza_evidence_pilot']){
   assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.public_contact_admit(uuid,text,text,text,text,text,text,boolean)','EXECUTE') AS ok",[role])).rows[0].ok,false);
  }
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});
