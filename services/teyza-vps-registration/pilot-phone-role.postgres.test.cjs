'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('phone pilot role is bounded to a pending identity and one-use proof',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const identity=['phone-pilot-fixture','google.com','phone-pilot-subject','phone-pilot@example.invalid'],phone='+27712345678',id=crypto.randomUUID();
 const q=async(name,params)=> (await c.query('SELECT teyza_registration.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS r',params)).rows[0].r;
 try{
  await c.query('SET ROLE teyza_registration_intake');
  assert.equal((await q('record_owner_intake',[crypto.randomUUID(),...identity,'new_business'])).status,200);
  assert.equal((await q('pilot_phone_reserve',[id,...identity,phone])).status,200);
  assert.equal((await q('pilot_phone_reserve',[crypto.randomUUID(),...identity,phone])).status,429);
  assert.equal((await q('pilot_phone_claim',[id,'different-user',...identity.slice(1),phone])).status,403);
  assert.equal((await q('pilot_phone_finish',[id,...identity,phone,true])).status,409);
  assert.equal((await q('pilot_phone_claim',[id,...identity,phone])).status,200);
  assert.equal((await q('pilot_phone_claim',[id,...identity,phone])).status,409);
  assert.equal((await q('pilot_phone_finish',[id,...identity,phone,true])).status,200);
  assert.equal((await q('pilot_phone_finish',[id,...identity,phone,true])).status,409);
  assert.equal((await q('pilot_phone_reserve',[crypto.randomUUID(),...identity,phone])).status,409);
  await assert.rejects(()=>c.query('SELECT * FROM teyza_registration.pilot_phone_challenges'),e=>e.code==='42501');
  await c.query('RESET ROLE');
  const row=(await c.query('SELECT state,verified_at FROM teyza_registration.pilot_phone_challenges WHERE id=$1',[id])).rows[0];
  assert.equal(row.state,'verified');assert(row.verified_at);
  assert.equal((await c.query("SELECT has_function_privilege('teyza_staff_app','teyza_registration.pilot_phone_finish(uuid,text,text,text,text,text,boolean)','EXECUTE') AS access")).rows[0].access,false);
 }finally{await c.query('RESET ROLE');c.release();await pool.end();}
});
