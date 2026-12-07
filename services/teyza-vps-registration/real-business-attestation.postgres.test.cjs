'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('real capture requires separate permission and audited independent review; withdrawal deletes private data',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const id=['attested-evidence-fixture','google.com','attested-evidence-subject','attested-evidence@example.invalid'];
 const who=crypto.randomUUID(),adminId=crypto.randomUUID(),nbcId=crypto.randomUUID(),admin=crypto.randomBytes(32),nbc=crypto.randomBytes(32),expired=crypto.randomBytes(32);
 const q=async(name,params)=>(await c.query('SELECT teyza_registration.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS r',params)).rows[0].r;
 const view=(token,action,revision=null,asset=null,decision=null,checks=false,reason=null)=>q('real_review_admin',[token,action,action==='list'?null:who,revision,asset,decision,checks,reason]);
 try{
  await c.query("INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES($1,'attested-admin@example.invalid',true,'Test Admin','active'),($2,'attested-nbc@example.invalid',true,'Test NBC','active')",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES($1,'attested-admin@example.invalid',true),($2,'attested-nbc@example.invalid',true)",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_assignments(account_id,role,province,status) VALUES($1,'admin',NULL,'active'),($2,'nbc','KwaZulu-Natal','active')",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_sessions(account_id,token_hash,role,province,created_at,last_activity_at,activity_seq,absolute_expires_at) VALUES($1,$3,'admin',NULL,now(),now(),1,now()+interval '1 hour'),($2,$4,'nbc','KwaZulu-Natal',now(),now(),1,now()+interval '1 hour'),($1,$5,'admin',NULL,now(),now()-interval '6 minutes',1,now()+interval '1 hour')",[adminId,nbcId,admin,nbc,expired]);
  await q('record_owner_intake',[who,...id,'new_business']);
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,'+27820000490','verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[crypto.randomUUID(),who]);
  await q('pilot_whatsapp_save',[...id,'same',false]);
  await q('pilot_business_save',[...id,JSON.stringify({name:'Real Evidence Fixture',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''}),true]);
  assert.equal((await q('real_evidence_context',id)).status,403);
  assert.equal((await q('real_capture_grant',[nbc,who,crypto.randomUUID(),true])).status,403);
  assert.equal((await q('real_capture_grant',[admin,who,crypto.randomUUID(),false])).status,400);
  assert.equal((await q('real_capture_grant',[admin,who,crypto.randomUUID(),true])).status,409);
  assert.equal((await q('real_attestation_status',id)).result.state,'not_attested');
  const details={name:'Genuine declaration fixture',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''};
  const attest=(d,consent=true,genuine=true)=>q('real_attestation_save',[...id,crypto.randomUUID(),JSON.stringify(d),'real-evidence-pilot-v1',genuine,consent]);
  assert.equal((await attest(details,false)).status,400);
  assert.equal((await attest(details,true,false)).status,400);
  assert.equal((await attest({...details,name:'Teyza Sample'})).status,400);
  assert.equal((await attest(details)).result.state,'awaiting_review');
  assert.equal((await q('real_attestation_queue',[nbc])).status,403);
  assert.equal((await q('real_attestation_queue',[expired])).status,403);
  assert.equal((await q('real_attestation_queue',[admin])).result.items.find(x=>x.id===who).businessName,details.name);
  assert.equal((await q('real_evidence_context',id)).status,403);
  assert.equal((await q('real_capture_grant',[admin,who,crypto.randomUUID(),true])).status,200);
  assert.equal((await q('real_attestation_status',id)).result.state,'capture_permitted');
  assert.equal((await attest(details)).status,409);
  assert.equal((await q('real_attestation_queue',[admin])).result.items.some(x=>x.id===who),false);
  const g=await q('real_evidence_context',id);assert.equal(g.status,200);assert.deepEqual(g.assets,[]);assert.equal(g.name,details.name);
  assert.equal((await q('real_review_status',id)).result.state,'draft');
  assert.equal((await q('real_evidence_context',[id[0],id[1],'wrong-subject',id[3]])).status,403);
  const save=(slot,kind)=>q('real_evidence_save',[...id,g.contextHash,crypto.randomUUID(),slot,kind,crypto.randomBytes(12),crypto.randomBytes(16),crypto.randomBytes(16),1,true]);
  await save('selfie','selfie');await save('frontage','shop_front');const all=await save('legal','id');assert.equal(all.assets.length,3);
  const loc={latitude:-29.85,longitude:31.02,accuracyM:25,capturedAt:Date.now(),address:'Private test-only address',area:'Test area',city:'Durban',province:'KwaZulu-Natal',locationReviewRequired:true,onSiteDeclared:true,locationPublicationConsent:true,ownerAuthorityDeclared:true,duplicateReviewRequired:true};
  const claim=x=>q('real_location_save',[...id,g.contextHash,all.assets.map(a=>a.assetId),JSON.stringify(x),'new',null]);
  assert.equal((await claim({...loc,address:'Synthetic acceptance address'})).status,400);
  assert.equal((await claim({...loc,accuracyM:150})).status,400);
  assert.equal((await claim(loc)).status,200);
  const sent=(await q('real_review_submit',[...id,true])).result;assert.equal(sent.state,'pending_review');
  assert.equal((await save('selfie','selfie')).status,409);
  assert.equal((await view(nbc,'list')).status,403);assert.equal((await view(expired,'list')).status,403);
  assert.equal((await view(admin,'review',sent.revision,null,'evidence_accepted',true,'All required review checks')).status,409);
  const item=(await view(admin,'list')).result.items.find(x=>x.id===who);assert(item);
  for(const a of item.details.assets){
   const e=(await view(admin,'view',sent.revision,a.assetId)).result;assert.equal(e.assetId,a.assetId);assert(e.ciphertext);
   assert.equal((await view(admin,'ack_view',sent.revision,a.assetId)).status,200);
  }
  const done=(await view(admin,'review',sent.revision,null,'evidence_accepted',true,'All required review checks')).result;
  assert.equal(done.state,'evidence_accepted');assert.equal(done.businessApproved,false);
  assert.equal((await q('real_review_status',id)).result.state,'evidence_accepted');
  assert.equal((await view(admin,'view',sent.revision,item.details.assets[0].assetId)).status,409);
  for(const role of ['teyza_registration_intake','teyza_staff_app','teyza_evidence_pilot']){
   assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.real_evidence_assets','SELECT,INSERT,UPDATE,DELETE') AS r",[role])).rows[0].r,false);
   assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)','EXECUTE') AS r",[role])).rows[0].r,false);
  }
  assert.equal((await q('real_capture_withdraw',[...id,true])).result.withdrawn,true);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.real_evidence_assets WHERE intake_id=$1',[who])).rows[0].n,0);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.real_location_requests WHERE intake_id=$1',[who])).rows[0].n,0);
  assert.equal((await q('real_evidence_context',id)).status,403);
  assert.equal((await q('real_attestation_status',id)).result.state,'not_attested');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.real_business_attestations WHERE intake_id=$1',[who])).rows[0].n,0);
  for(const role of ['teyza_real_evidence','teyza_real_review','teyza_staff_app','teyza_registration_intake','teyza_evidence_pilot']){
   assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.real_business_attestations','SELECT,INSERT,UPDATE,DELETE') AS r",[role])).rows[0].r,false);
   assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.real_attestation_save(text,text,text,text,uuid,jsonb,text,boolean,boolean)','EXECUTE') AS r",[role])).rows[0].r,false);
   assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.real_attestation_queue(bytea)','EXECUTE') AS r",[role])).rows[0].r,false);
  }
 }finally{c.release();await pool.end();}
});
