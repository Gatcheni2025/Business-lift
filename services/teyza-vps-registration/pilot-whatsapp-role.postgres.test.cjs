'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('primary proof required; no extra send for same/none; secondary purpose isolated and shared quota preserved',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const id=['wa-fixture','google.com','wa-subject','wa@example.invalid'],phone='+27820000121',second='+27820000122',primary=crypto.randomUUID(),challenge=crypto.randomUUID();
 const q=async(name,params)=>(await c.query('SELECT teyza_registration.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS r',params)).rows[0].r;
 try{
  await q('record_owner_intake',[crypto.randomUUID(),...id,'new_business']);
  const owner=(await c.query('SELECT intake_id FROM teyza_registration.owner_intake WHERE auth_uid=$1',[id[0]])).rows[0].intake_id;
  await c.query('SET ROLE teyza_registration_intake');
  assert.equal((await q('pilot_whatsapp_save',[...id,'same',true])).status,403);
  assert.equal((await q('twilio_whatsapp_reserve',[challenge,...id,second])).status,403);
  await c.query('RESET ROLE');
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,$3,'verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[primary,owner,phone]);
  await c.query('SET ROLE teyza_registration_intake');
  assert.equal((await q('pilot_whatsapp_save',[...id,'different',true])).status,409);
  assert.equal((await q('pilot_whatsapp_save',[...id,'same',true])).choice,'same');
  assert.equal((await q('pilot_whatsapp_save',[...id,'none',true])).status,400);
  assert.equal((await q('pilot_whatsapp_save',[...id,'none',false])).choice,'none');
  assert.equal((await q('twilio_whatsapp_reserve',[challenge,...id,phone])).status,409);
  assert.equal((await q('twilio_whatsapp_reserve',[challenge,...id,second])).status,200);
  assert.equal((await q('twilio_phone_claim',[challenge,...id,second])).status,409);
  assert.equal((await q('twilio_whatsapp_claim',[challenge,'other',...id.slice(1),second])).status,403);
  assert.equal((await q('twilio_whatsapp_claim',[challenge,...id,second])).status,200);
  assert.equal((await q('twilio_phone_finish',[challenge,...id,second,true])).status,409);
  assert.equal((await q('twilio_whatsapp_finish',[challenge,...id,second,true])).status,200);
  assert.equal((await q('twilio_whatsapp_finish',[challenge,...id,second,true])).status,409);
  assert.deepEqual(await q('pilot_phone_status',id),{status:200,verified:true,last4:'0121'});
  assert.equal((await q('pilot_whatsapp_save',[...id,'different',false])).secondaryLast4,'0122');
  await assert.rejects(()=>c.query('SELECT * FROM teyza_registration.pilot_whatsapp_preferences'),e=>e.code==='42501');
  await c.query('RESET ROLE');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.pilot_phone_challenges WHERE intake_id=$1',[owner])).rows[0].n,2);
  assert.equal((await c.query("SELECT has_function_privilege('teyza_staff_app','teyza_registration.pilot_whatsapp_save(text,text,text,text,text,boolean)','EXECUTE') AS ok")).rows[0].ok,false);
 }finally{await c.query('RESET ROLE');c.release();await pool.end();}
});
