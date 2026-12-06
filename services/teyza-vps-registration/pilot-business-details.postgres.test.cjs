'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('business details require saved contact proof, exact types and legal fields',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const id=['business-fixture','google.com','business-subject','business@example.invalid'],phone='+27820000191';
 const b={name:'Test shop',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''};
 const q=async(name,params)=>(await c.query('SELECT teyza_registration.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS r',params)).rows[0].r;
 const save=(x,consent=true)=>q('pilot_business_save',[...id,JSON.stringify(x),consent]);
 try{
  await q('record_owner_intake',[crypto.randomUUID(),...id,'new_business']);
  const owner=(await c.query('SELECT intake_id FROM teyza_registration.owner_intake WHERE auth_uid=$1',[id[0]])).rows[0].intake_id;
  await c.query('SET ROLE teyza_registration_intake');assert.equal((await save(b)).status,403);await c.query('RESET ROLE');
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,$3,'verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[crypto.randomUUID(),owner,phone]);
  await c.query('SET ROLE teyza_registration_intake');assert.equal((await save(b)).status,403);
  assert.equal((await q('pilot_whatsapp_save',[...id,'same',false])).status,200);
  assert.equal((await save(b,false)).status,400);
  for(const patch of [{category:'wholesale'},{province:'Other'},{name:' '},{companyName:'Wrong'},{legalType:'company'},{verified:true}])assert.equal((await save({...b,...patch})).status,400);
  assert.deepEqual((await save(b)).details,b);
  const company={...b,legalType:'company',companyName:'Test Company',registrationNumber:'TEST-123'};
  assert.deepEqual((await save(company)).details,company);
  assert.deepEqual((await q('pilot_business_status',id)).details,company);
  assert.equal((await q('pilot_business_status',['other',...id.slice(1)])).status,403);
  await assert.rejects(()=>c.query('SELECT * FROM teyza_registration.pilot_business_details'),e=>e.code==='42501');
  await c.query('RESET ROLE');assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.pilot_business_details WHERE intake_id=$1',[owner])).rows[0].n,1);
  assert.equal((await c.query("SELECT has_function_privilege('teyza_staff_app','teyza_registration.pilot_business_save(text,text,text,text,jsonb,boolean)','EXECUTE') AS ok")).rows[0].ok,false);
 }finally{await c.query('RESET ROLE');c.release();await pool.end();}
});
