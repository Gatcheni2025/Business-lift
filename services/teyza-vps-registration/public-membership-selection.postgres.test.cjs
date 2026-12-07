'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('only an independently reviewed matching business can reserve an existing NBC voucher; no automatic billing',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 const p1='ovt_'+'a'.repeat(64),p2='ovt_'+'b'.repeat(64),voucher='FIXTURE-NBC-VOUCHER-01',admin=crypto.randomBytes(32),nbc=crypto.randomBytes(32),adminId=crypto.randomUUID(),nbcId=crypto.randomUUID(),terms='enhanced-listing-card-verification-v1-20261203';
 const q=async(name,args)=>(await c.query('SELECT teyza_registration.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS r',args)).rows[0].r;
 const choose=(id,mode,code)=>q('public_membership_choose',[...id,mode,code,terms,true]);
 async function reviewOwner(n,place){
  const who=crypto.randomUUID(),id=['membership-fixture-'+n,'google.com','membership-sub-'+n,'membership-'+n+'@example.invalid'];
  assert.equal((await q('public_contact_admit',[who,...id,'new_business','public-contact-v1',true])).status,200);
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,$3,'verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[crypto.randomUUID(),who,'+2782000060'+n]);
  assert.equal((await q('public_whatsapp_save',[...id,'none',false])).status,200);
  assert.equal((await q('public_real_attestation_save',[...id,crypto.randomUUID(),JSON.stringify({name:'Membership fixture '+n,category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''}),'real-evidence-pilot-v1',true,true])).status,200);
  assert.equal((await q('public_membership_status',id)).status,409);
  assert.equal((await q('real_capture_grant',[admin,who,crypto.randomUUID(),true])).status,200);
  const g=await q('public_real_evidence_context',id);
  let result;
  for(const [slot,kind] of [['selfie','selfie'],['frontage','shop_front'],['legal','id']]){
   result=await q('public_real_evidence_save',[...id,g.contextHash,crypto.randomUUID(),slot,kind,crypto.randomBytes(12),crypto.randomBytes(16),crypto.randomBytes(16),1,true]);
   assert.equal(result.status,200);
  }
  const loc={latitude:-29.85,longitude:31.02,accuracyM:25,capturedAt:Date.now(),address:'Fixture premises '+n,area:'Test area',city:'Durban',province:'KwaZulu-Natal',locationReviewRequired:true,onSiteDeclared:true,locationPublicationConsent:true,ownerAuthorityDeclared:true,duplicateReviewRequired:true};
  assert.equal((await q('public_real_location_save',[...id,g.contextHash,result.assets.map(a=>a.assetId),JSON.stringify(loc),'existing',place])).status,200);
  const submitted=(await q('public_real_review_submit',[...id,true])).result;
  assert.equal(submitted.state,'pending_review');
  assert.equal((await choose(id,'voucher',voucher)).status,409);
  for(const asset of result.assets)assert.equal((await q('real_review_admin',[admin,'ack_view',who,submitted.revision,asset.assetId,null,false,null])).status,200);
  assert.equal((await q('real_review_admin',[admin,'review',who,submitted.revision,null,'evidence_accepted',true,'Verified all evidence'])).status,200);
  return {who,id};
 }
 try{
  await c.query('BEGIN');
  // Isolated reviewers: registration-store tests deliberately revoke the shared fixture admin.
  await c.query("INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES($1,'membership-admin@example.invalid',true,'Membership admin','active'),($2,'membership-nbc@example.invalid',true,'Membership NBC','active')",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES($1,'membership-admin@example.invalid',true),($2,'membership-nbc@example.invalid',true)",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_assignments(account_id,role,province,status) VALUES($1,'admin',NULL,'active'),($2,'nbc','KwaZulu-Natal','active')",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_sessions(account_id,token_hash,role,province,created_at,last_activity_at,activity_seq,absolute_expires_at) VALUES($1,$3,'admin',NULL,now(),now(),1,now()+interval '1 hour'),($2,$4,'nbc','KwaZulu-Natal',now(),now(),1,now()+interval '1 hour')",[adminId,nbcId,admin,nbc]);
  await c.query('INSERT INTO teyza.fixture_directory_places VALUES($1),($2)',[p1,p2]);
  await c.query("INSERT INTO teyza.nbc_voucher_reservations(place_id,reference,consultant,reserved_by,value_cents,months) VALUES($1,$2,'00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',118800,12)",[p1,voucher]);
  const a=await reviewOwner(1,p1),b=await reviewOwner(2,p2),d=await reviewOwner(3,p1);
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  assert.equal((await q('public_membership_status',a.id)).result.state,'choose_membership');
  assert.equal((await choose(b.id,'voucher',voucher)).status,409);
  assert.equal((await choose(a.id,'voucher','wrong')).status,409);
  const m=(await choose(a.id,'voucher',voucher)).result;
  assert.equal(m.state,'voucher_reserved');assert.equal(m.membershipActive,false);assert.equal(m.paymentsEnabled,false);assert.equal(m.finalSubmissionEnabled,false);
  assert(!JSON.stringify(m).includes(voucher));
  assert.equal((await choose(a.id,'voucher',voucher)).result.state,'voucher_reserved');
  assert.equal((await choose(a.id,'card',null)).status,409);
  assert.equal((await choose(d.id,'voucher',voucher)).status,409);
  for(let i=0;i<4;i++)assert.equal((await choose(b.id,'voucher','wrong')).status,409);
  assert.equal((await choose(b.id,'voucher','wrong')).status,429);
  assert.equal((await choose(b.id,'card',null)).result.state,'card_selected');
  assert.equal((await q('public_membership_status',[a.id[0],a.id[1],b.id[2],a.id[3]])).status,403);
  await c.query('SET LOCAL ROLE teyza_real_review');
  assert.equal((await q('public_membership_admin_status',[nbc,a.who])).status,403);
  assert.equal((await q('public_membership_admin_status',[admin,a.who])).result.state,'voucher_reserved');
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  assert.equal((await q('public_real_capture_withdraw',[...a.id,true])).status,200);
  assert.equal((await choose(d.id,'voucher',voucher)).result.state,'voucher_reserved');
  await c.query('RESET ROLE');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.public_membership_intents WHERE intake_id=$1',[a.who])).rows[0].n,0);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.consumed_vouchers WHERE reservation_id=$1',[voucher])).rows[0].n,0);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM teyza.nbc_voucher_reservations WHERE reference=$1 AND value_cents=118800 AND months=12",[voucher])).rows[0].n,1);
  for(const role of ['teyza_public_evidence','teyza_real_review','teyza_staff_app']){
   assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.public_membership_intents','SELECT,INSERT,UPDATE,DELETE') AS ok",[role])).rows[0].ok,false);
   assert.equal((await c.query("SELECT has_table_privilege($1,'teyza.nbc_voucher_reservations','SELECT,INSERT,UPDATE,DELETE') AS ok",[role])).rows[0].ok,false);
  }
  assert.equal((await c.query("SELECT has_function_privilege('teyza_real_review','teyza_registration.public_membership_choose(text,text,text,text,text,text,text,boolean)','EXECUTE') AS ok")).rows[0].ok,false);
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});
