'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('Twilio switch retains old proof and quota, records consent and prevents legacy write access',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const identity=['twilio-role-fixture','google.com','twilio-role-subject','twilio-role@example.invalid'],phone='+27820000001',id=crypto.randomUUID(),oldId=crypto.randomUUID();
 const q=async(name,params)=>(await c.query('SELECT teyza_registration.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS r',params)).rows[0].r;
 try{
  await q('record_owner_intake',[crypto.randomUUID(),...identity,'new_business']);
  // A prior failed Firebase attempt consumes the same 24-hour budget.
  const owner=(await c.query('SELECT intake_id FROM teyza_registration.owner_intake WHERE auth_uid=$1',[identity[0]])).rows[0].intake_id;
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at) VALUES($1,$2,$3,'failed',now()-interval '2 minutes',now()+interval '3 minutes')",[oldId,owner,phone]);
  await c.query('SET ROLE teyza_registration_intake');
  assert.equal((await q('twilio_phone_claim',[oldId,...identity,phone])).status,409);
  assert.equal((await q('twilio_phone_finish',[oldId,...identity,phone,true])).status,409);
  await assert.rejects(()=>q('pilot_phone_reserve',[crypto.randomUUID(),...identity,phone]),e=>e.code==='42501');
  assert.equal((await q('twilio_phone_reserve',[id,...identity,phone])).status,200);
  assert.equal((await q('twilio_phone_reserve',[crypto.randomUUID(),...identity,phone])).status,429);
  assert.equal((await q('twilio_phone_claim',[id,...identity,phone])).status,200);
  assert.equal((await q('twilio_phone_finish',[id,...identity,phone,true])).status,200);
  assert.equal((await q('twilio_phone_finish',[id,...identity,phone,true])).status,409);
  assert.deepEqual(await q('pilot_phone_status',identity),{status:200,verified:true,last4:'0001'});
  await assert.rejects(()=>c.query('SELECT * FROM teyza_registration.pilot_phone_challenges'),e=>e.code==='42501');
  await c.query('RESET ROLE');
  const rows=(await c.query('SELECT verification_provider,state,consent_recorded_at FROM teyza_registration.pilot_phone_challenges WHERE id=ANY($1::uuid[]) ORDER BY verification_provider',[[oldId,id]])).rows;
  assert.equal(rows[0].verification_provider,'firebase');assert.equal(rows[0].state,'failed');assert.equal(rows[0].consent_recorded_at,null);
  assert.equal(rows[1].verification_provider,'twilio');assert.equal(rows[1].state,'verified');assert(rows[1].consent_recorded_at);
  assert.equal((await c.query("SELECT has_function_privilege('teyza_staff_app','teyza_registration.twilio_phone_finish(uuid,text,text,text,text,text,boolean)','EXECUTE') AS ok")).rows[0].ok,false);
 }finally{await c.query('RESET ROLE');c.release();await pool.end();}
});
