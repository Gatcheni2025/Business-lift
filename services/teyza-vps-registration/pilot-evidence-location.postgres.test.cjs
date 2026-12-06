'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('candidate storage remains private; evidence is context-bound and claim requires all three slots',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const id=['evidence-fixture','google.com','evidence-subject','evidence@example.invalid'];
 const b={name:'Fixture Market',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''};
 const q=async(name,params)=>(await c.query('SELECT teyza_registration.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS r',params)).rows[0].r;
 try{
  await q('record_owner_intake',[crypto.randomUUID(),...id,'new_business']);
  const who=(await c.query('SELECT intake_id FROM teyza_registration.owner_intake WHERE auth_uid=$1',[id[0]])).rows[0].intake_id;
  assert.equal((await q('pilot_evidence_context',id)).status,403);
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,'+27820000312','verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[crypto.randomUUID(),who]);
  assert.equal((await q('pilot_whatsapp_save',[...id,'same',false])).status,200);
  assert.equal((await q('pilot_business_save',[...id,JSON.stringify(b),true])).status,200);
  const g=await q('pilot_evidence_context',id);assert.equal(g.status,200);assert.deepEqual(g.assets,[]);
  const save=(slot,kind)=>q('pilot_evidence_save',[...id,g.contextHash,crypto.randomUUID(),slot,kind,crypto.randomBytes(12),crypto.randomBytes(16),crypto.randomBytes(16),1,true]);
  const loc={province:b.province,onSiteDeclared:true,locationPublicationConsent:true,locationReviewRequired:true};
  const claim=ids=>q('pilot_location_save',[...id,g.contextHash,ids,JSON.stringify(loc),'new',null]);
  assert.equal((await claim([])).status,409);
  assert.equal((await save('legal','company_registration')).status,400);
  await save('selfie','selfie');await save('frontage','shop_front');const all=await save('legal','id');
  assert.equal(all.assets.length,3);
  const ids=all.assets.map(a=>a.assetId);
  const place='ovt_'+'a'.repeat(64);
  const existing=await q('pilot_location_save',[...id,g.contextHash,ids,JSON.stringify(loc),'existing',place]);
  assert.deepEqual(existing.location,{kind:'existing',placeId:place,reviewRequired:true});
  const fresh=await claim(ids);
  assert.deepEqual(fresh.location,{kind:'new',placeId:null,reviewRequired:true});
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.pilot_location_requests WHERE intake_id=$1',[who])).rows[0].n,1);
  assert.equal((await save('selfie','selfie')).location,null);
  await q('pilot_business_save',[...id,JSON.stringify({...b,name:'Changed business'}),true]);
  assert.deepEqual((await q('pilot_evidence_context',id)).assets,[]);
  assert.equal((await save('legal','id')).status,409);
  for(const role of ['teyza_registration_intake','teyza_staff_app']){
   const x=await c.query("SELECT has_function_privilege($1,'teyza_registration.pilot_evidence_context(text,text,text,text)','EXECUTE') AS fn,has_table_privilege($1,'teyza_registration.pilot_evidence_assets','SELECT,INSERT,UPDATE,DELETE') AS tab",[role]);
   assert.equal(x.rows[0].fn,false);assert.equal(x.rows[0].tab,false);
  }
 }finally{c.release();await pool.end();}
});
