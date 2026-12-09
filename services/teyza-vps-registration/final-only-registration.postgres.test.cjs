'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg'),P=require('./registration-policy.cjs');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('complete the free public registration before Admin review; preserve the voucher and queue final decisions',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 // Unique fixture claims: an earlier canonical-store test already approved ovt_aaaa... .
 const p1='ovt_'+crypto.randomBytes(32).toString('hex'),p2='ovt_'+crypto.randomBytes(32).toString('hex'),voucher='FIXTURE-NBC-VOUCHER-01',admin=crypto.randomBytes(32),nbc=crypto.randomBytes(32),adminId=crypto.randomUUID(),nbcId=crypto.randomUUID(),terms='enhanced-listing-card-verification-v1-20261203';
 const q=async(name,args)=>(await c.query('SELECT teyza_registration.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS r',args)).rows[0].r;
 const choose=(id,mode,code)=>q('public_membership_choose',[...id,mode,code,terms,true]);

 async function applicant(n,whatsapp){
  const who=crypto.randomUUID(),id=['final-only-'+n,'google.com','final-only-sub-'+n,'final-only-'+n+'@example.invalid'];
  assert.equal((await q('public_contact_admit',[who,...id,'new_business','public-contact-v1',true])).status,200);
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,$3,'verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[crypto.randomUUID(),who,'+2782000070'+n]);
  assert.equal((await q('public_whatsapp_save',[...id,whatsapp?'same':'none',whatsapp])).status,200);
  assert.equal((await q('public_real_attestation_save',[...id,crypto.randomUUID(),JSON.stringify({name:'Final workflow fixture '+n,category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''}),'real-evidence-pilot-v1',true,true])).status,200);
  const status=(await q('public_real_attestation_status',id)).result;assert.equal(status.state,'capture_permitted');
  const permit=(await c.query('SELECT auto_issued,reviewer_id FROM teyza_registration.real_capture_permits WHERE intake_id=$1',[who])).rows[0];
  assert.equal(permit.auto_issued,true);assert.equal(permit.reviewer_id,null);
  const g=await q('public_real_evidence_context',id);let result;
  for(const [slot,kind] of [['selfie','selfie'],['frontage','shop_front'],['legal','id']]){
   result=await q('public_real_evidence_save',[...id,g.contextHash,crypto.randomUUID(),slot,kind,crypto.randomBytes(12),crypto.randomBytes(16),crypto.randomBytes(16),1,true]);assert.equal(result.status,200);
  }
  const loc={locationSource:'manual',directorySearchPending:true,latitude:null,longitude:null,accuracyM:null,capturedAt:null,address:'Final workflow premises '+n,area:'Test area',city:'Durban',province:'KwaZulu-Natal',locationReviewRequired:true,onSiteDeclared:false,locationPublicationConsent:true,ownerAuthorityDeclared:true,duplicateReviewRequired:true};
  assert.equal((await q('public_real_location_save',[...id,g.contextHash,result.assets.map(a=>a.assetId),JSON.stringify(loc),'new',null])).status,200);
  const review=(await q('public_real_review_submit',[...id,true])).result;assert.equal(review.state,'pending_review');
  assert.equal((await q('real_review_admin',[admin,'ack_view',who,review.revision,result.assets[0].assetId,null,false,null])).status,409);
  assert.equal((await q('real_review_admin',[admin,'list',null,null,null,null,false,null])).result.items.some(x=>x.id===who),false);
  const offer=(await q('public_membership_status',id)).result;assert.match(offer.welcomeReference,/^TZ-WELCOME-[a-f0-9]{32}$/);
  assert.equal((await choose(id,'card',null)).status,409);
  assert.equal((await choose(id,'voucher',offer.welcomeReference)).result.state,'voucher_reserved');
  const submission=(await q('public_final_submit',[...id,review.revision,JSON.stringify(['teyza:listing','teyza:selling']),'public-final-v1',true])).result;assert.equal(submission.state,'pending_review');
  assert.equal(submission.membershipActive,false);
  assert.equal((await q('public_final_admin_context',[admin,who,submission.revision])).status,409);
  assert.equal((await q('real_review_admin',[admin,'list',null,null,null,null,false,null])).result.items.some(x=>x.id===who),true);
  for(const a of result.assets)assert.equal((await q('real_review_admin',[admin,'ack_view',who,review.revision,a.assetId,null,false,null])).status,200);
  return {who,id,review,assets:result.assets,code:offer.welcomeReference,g,loc};
 }
 try{
  await c.query('BEGIN');
  // Only in the disposable post-026 CI replay: provide a fresh empty historical
  // registry and finance snapshot. Keep all three history triggers enabled.
  if(true){
   await c.query("INSERT INTO teyza_registration.legacy_review_registry(singleton,source_sha256,data,coverage_accepted,source_freeze_accepted) VALUES(true,$1,$2,true,true)",['a'.repeat(64),JSON.stringify({ownerIds:[],emails:[],subjects:[],places:[],subscriptionCodes:[],accounts:[],totals:{}})]);
   assert.equal(await q('finance_snapshot_store',[JSON.stringify({schema:1,currency:'ZAR',subscriptions:[],receipts:{}})]),true);
   assert.equal(await q('combined_history_ready',[]),true);
   assert.equal((await c.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('guard_live_card_history','guard_final_history','guard_renewal_history') AND tgenabled='O'")).rows[0].n,3);
  }
  // Isolated reviewers: registration-store tests deliberately revoke the shared fixture admin.
  await c.query("INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES($1,'membership-admin@example.invalid',true,'Membership admin','active'),($2,'membership-nbc@example.invalid',true,'Membership NBC','active')",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES($1,'membership-admin@example.invalid',true),($2,'membership-nbc@example.invalid',true)",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_assignments(account_id,role,province,status) VALUES($1,'admin',NULL,'active'),($2,'nbc','KwaZulu-Natal','active')",[adminId,nbcId]);
  await c.query("INSERT INTO teyza.staff_sessions(account_id,token_hash,role,province,created_at,last_activity_at,activity_seq,absolute_expires_at) VALUES($1,$3,'admin',NULL,now(),now(),1,now()+interval '1 hour'),($2,$4,'nbc','KwaZulu-Natal',now(),now(),1,now()+interval '1 hour')",[adminId,nbcId,admin,nbc]);
  await c.query('INSERT INTO teyza.fixture_directory_places VALUES($1),($2)',[p1,p2]);
  await c.query("INSERT INTO teyza.nbc_voucher_reservations(place_id,reference,consultant,reserved_by,value_cents,months) VALUES($1,$2,'00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',118800,12)",[p1,voucher]);

  const a=await applicant(5,true),b=await applicant(6,false);
  const noEvents=async(x)=>(await c.query('SELECT count(*)::int AS n FROM teyza_registration.decision_notification_outbox WHERE intake_id=$1',[x.who])).rows[0].n;
  assert.equal(await noEvents(a),0);
  const accepted=await q('real_review_admin',[admin,'accept_saved_address',a.who,a.review.revision,null,'evidence_accepted',true,JSON.stringify({province:'KwaZulu-Natal',note:'Verified saved address with owner'})]);
  assert.equal(accepted.status,200,JSON.stringify(accepted));assert.equal(await noEvents(a),0);
  const pending=(await q('public_final_status',a.id)).result;assert.equal(pending.state,'pending_review');assert.equal(pending.revision,2);
  if(process.env.TEYZA_TEST_DOCUMENT_REVIEW==='1'){
   for(const asset of a.assets){
    assert.equal((await q('real_review_admin',[admin,'view',a.who,accepted.result.revision,asset.assetId,null,false,null])).status,200);
    assert.equal((await q('real_review_admin',[admin,'ack_view',a.who,accepted.result.revision,asset.assetId,null,false,null])).status,200);
    assert.equal((await q('real_review_admin',[nbc,'view',a.who,accepted.result.revision,asset.assetId,null,false,null])).status,403);
    assert.equal((await q('real_review_admin',[admin,'view',a.who,a.review.revision,asset.assetId,null,false,null])).status,409);
   }
   assert.equal((await q('real_review_admin',[admin,'review',a.who,accepted.result.revision,null,'evidence_accepted',true,'Repeated acceptance must be denied'])).status,409);
  }
  const ctx=(await q('public_final_admin_context',[admin,a.who,pending.revision])).result;
  assert.equal(ctx.evidenceReviewerMatches,true);
  const checks=Object.fromEntries(P.REVIEW_CHECKS.map(k=>[k,true]));
  const returning=process.env.TEYZA_TEST_PENDING_HISTORY==='1';
  if(returning){
   const row={uid:a.id[0],email:a.id[3],approvalStatus:'pending',authMatched:true,flags:[],disposition:'candidate_for_independent_review'};
   const registry={ownerIds:[a.id[0]],emails:[a.id[3]],subjects:[a.id[1]+':'+a.id[2]],places:[],subscriptionCodes:[],accounts:[row],totals:{}};
   const setRegistry=async x=>c.query('UPDATE teyza_registration.legacy_review_registry SET data=$1',[JSON.stringify(x)]);
   const eligible=()=>q('pending_legacy_registration_allowed',[a.who]);
   await setRegistry(registry);
   assert.equal(await eligible(),true);
   assert.deepEqual(await q('legacy_registration_verdict',[...a.id,null]),{complete:true,hasRegistration:true,identityConflict:false});
   for(const changed of [{approvalStatus:'approved'},{flags:['legacy_payment_review']},{authMatched:false},{email:'other@example.invalid'},{disposition:'hold_for_reconciliation'}]){
    await setRegistry({...registry,accounts:[{...row,...changed}]});assert.equal(await eligible(),false);
   }
   await setRegistry({...registry,accounts:[row,{...row,uid:'another-owner'}]});assert.equal(await eligible(),false);
   await setRegistry({...registry,subjects:[]});assert.equal(await eligible(),false);
   await setRegistry(registry);
   await q('finance_snapshot_store',[JSON.stringify({schema:1,currency:'ZAR',subscriptions:[{code:'SUB_fixture',email:a.id[3],status:'cancelled'}],receipts:{}})]);
   assert.equal(await eligible(),false);
   await q('finance_snapshot_store',[JSON.stringify({schema:1,currency:'ZAR',subscriptions:[],receipts:{}})]);
   await c.query("UPDATE teyza_registration.finance_provider_snapshot SET observed_at=clock_timestamp()-interval '2 hours'");
   assert.equal(await eligible(),false);
   await q('finance_snapshot_store',[JSON.stringify({schema:1,currency:'ZAR',subscriptions:[],receipts:{}})]);
   await c.query('UPDATE teyza_registration.legacy_review_registry SET source_freeze_accepted=false');
   assert.equal(await eligible(),false);
   await c.query('UPDATE teyza_registration.legacy_review_registry SET source_freeze_accepted=true');
   await c.query('SAVEPOINT payment_guard');
   await assert.rejects(()=>q('assert_new_history',[a.who,null]),e=>e.code==='23514');
   await c.query('ROLLBACK TO SAVEPOINT payment_guard');
   await c.query('RELEASE SAVEPOINT payment_guard');
   assert.equal(await eligible(),true);
   for(const role of ['teyza_public_evidence','teyza_staff_app','teyza_registration_payment','teyza_finance_sync']){
    assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.pending_legacy_registration_allowed(uuid)','EXECUTE') AS ok",[role])).rows[0].ok,false);
   }
  }
  const migrated=process.env.TEYZA_TEST_MIGRATION_HISTORY==='1';
  const migrationNote='Verified migrated owner and separate business; historical billing retained';
  let approved;
  if(migrated){
   assert.equal(returning,false);
   const oldUid='historical-fixture-owner',old={uid:oldUid,name:'Historical fixture business',email:a.id[3],approvalStatus:'approved',authMatched:true,flags:['legacy_payment_review'],disposition:'hold_for_reconciliation'};
   const registry={ownerIds:[oldUid],emails:[a.id[3]],subjects:[a.id[1]+':'+a.id[2]],places:[],subscriptionCodes:['SUB_fixture'],accounts:[old],totals:{}};
   const setRegistry=async x=>c.query('UPDATE teyza_registration.legacy_review_registry SET data=$1',[JSON.stringify(x)]);
   await setRegistry(registry);
   const finance={schema:1,currency:'ZAR',subscriptions:[{code:'SUB_fixture',email:a.id[3],status:'attention',plan:'Fixture plan',currency:'ZAR',amount:9900,interval:'monthly'}],receipts:{}};
   assert.equal(await q('finance_snapshot_store',[JSON.stringify(finance)]),true);
   const summary=()=>q('legacy_migration_review_summary',[a.who]);
   const ready=()=>q('legacy_migration_approval_ready',[a.who]);
   const decide=(staff=admin,note=migrationNote,revision=pending.revision,reviewChecks=checks)=>q('public_final_admin_migration_review',[staff,a.who,revision,JSON.stringify(reviewChecks),note,ctx.snapshotHash,null]);
   assert.equal((await summary()).state,'reconciliation_required');assert.equal(await ready(),false);
   assert.equal((await decide()).status,409);
   const key=crypto.createHash('sha256').update(a.id[1]+':'+a.id[2]).digest('hex');
   await c.query('INSERT INTO teyza_registration.legacy_migration_provider_bindings VALUES($1,$2,$3)',['a'.repeat(64),oldUid,key]);
   assert.equal(await ready(),true);
   const s=await summary();assert.equal(s.state,'migration_ready');assert.equal(s.historicalProviderBindingVerified,true);assert.equal(s.businesses[0].name,old.name);assert.equal(s.subscriptions[0].status,'attention');
   assert(!JSON.stringify(s).includes(oldUid));assert(!JSON.stringify(s).includes(a.id[3]));assert(!JSON.stringify(s).includes('SUB_fixture'));
   assert.equal((await q('public_final_admin_queue',[admin,0])).result.items.find(x=>x.id===a.who).historyReview.state,'migration_ready');
   assert.equal((await q('public_final_admin_queue',[nbc,0])).status,403);
   assert.equal((await decide(nbc)).status,403);
   assert.equal((await decide(admin,'short')).status,400);
   assert.equal((await decide(admin,migrationNote,pending.revision+1)).status,409);
   assert.equal((await decide(admin,migrationNote,pending.revision,{...checks,ownerIdentity:false})).status,400);
   for(const changed of [{flags:['deletion_request_hold']},{flags:null},{authMatched:false},{name:'Final workflow fixture 5'},{approvalStatus:'pending'}]){
    await setRegistry({...registry,accounts:[{...old,...changed}]});assert.equal(await ready(),false);
   }
   await setRegistry({...registry,ownerIds:[oldUid,a.id[0]]});assert.equal(await ready(),false);
   await setRegistry(registry);
   assert.equal((await q('public_final_admin_review',[admin,a.who,pending.revision,'approve',JSON.stringify(checks),migrationNote,true,ctx.snapshotHash,null])).status,409);
   assert.equal(await noEvents(a),0);
   assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.legacy_migration_review_intents')).rows[0].n,0);
   approved=await decide();
   assert.equal(approved.status,200,JSON.stringify(approved));
   assert.equal((await summary()).note,migrationNote);
   assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.legacy_migration_approval_audit WHERE intake_id=$1 AND reviewer_id=$2',[a.who,adminId])).rows[0].n,1);
   assert.equal((await decide()).status,409);
   assert.deepEqual((await c.query('SELECT data FROM teyza_registration.finance_provider_snapshot WHERE singleton')).rows[0].data,finance);
   assert.deepEqual((await c.query('SELECT data FROM teyza_registration.legacy_review_registry WHERE singleton')).rows[0].data,registry);
   assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.legacy_migration_review_intents')).rows[0].n,0);
   assert.equal((await q('public_final_status',a.id)).result.reason,null);
   for(const role of ['teyza_public_evidence','teyza_staff_app','teyza_registration_payment','teyza_finance_sync']){
    assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.public_final_admin_migration_review(bytea,uuid,integer,jsonb,text,text,integer)','EXECUTE') AS ok",[role])).rows[0].ok,false);
   }
  }else approved=await q('public_final_admin_review',[admin,a.who,pending.revision,'approve',JSON.stringify(checks),'Verified all evidence and ownership',true,ctx.snapshotHash,null]);
  assert.equal(approved.status,200,JSON.stringify(approved));assert.equal(approved.result.membershipActive,true);assert.equal(approved.result.mapPublicationPending,true);
   if(process.env.TEYZA_TEST_OPERATIONS==='1'){
    const initial=await q('public_owner_operations',[...a.id,null,null]);
    assert.equal(initial.status,200);assert.equal(initial.result.revision,0);
    assert.equal(initial.result.preferences.orderEmails,true);
    const p={...initial.result.preferences,cashAccepted:true,onlinePaymentRequested:true,pickupEnabled:true,deliveryEnabled:true,deliveryFeeCents:1500,deliveryRadiusKm:5};
    assert.equal((await q('public_owner_operations',[...b.id,null,null])).status,403);
    assert.equal((await q('public_owner_operations',[a.id[0],a.id[1],b.id[2],a.id[3],0,JSON.stringify(p)])).status,403);
    assert.equal((await q('public_owner_operations',[...a.id,0,JSON.stringify({...p,onlinePaymentsReady:true})])).status,400);
    assert.equal((await q('public_owner_operations',[...a.id,0,JSON.stringify({...p,deliveryRadiusKm:101})])).status,400);
    const saved=await q('public_owner_operations',[...a.id,0,JSON.stringify(p)]);
    assert.equal(saved.status,200);assert.equal(saved.result.revision,1);assert.deepEqual(saved.result.preferences,p);
    assert(Object.values(saved.result.readiness).every(x=>x===false));
    assert.equal((await q('public_owner_operations',[...a.id,0,JSON.stringify(p)])).status,409);
    assert.equal((await q('public_owner_operations',[...a.id,1,JSON.stringify({...p,cashAccepted:false})])).result.revision,2);
    assert.equal((await q('public_owner_operations',[...a.id,null,null])).result.preferences.cashAccepted,false);
    assert.equal((await c.query("SELECT has_table_privilege('teyza_public_evidence','teyza_registration.owner_operation_preferences','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false);
    assert.equal((await c.query("SELECT has_function_privilege('teyza_staff_app','teyza_registration.public_owner_operations(text,text,text,text,integer,jsonb)','EXECUTE') AS ok")).rows[0].ok,false);
   }
   if(process.env.TEYZA_TEST_GROWTH==='1'){
    const state=(await q('public_owner_growth',[...a.id,null,null])).result;
    assert.equal(state.checkoutReady,false);assert.equal(state.advertise,null);assert.equal(state.sell,null);
    const draft={registrationId:state.registrationId,service:'advertise',details:{title:'Fresh local offers',message:'Explore our local business today.',mode:'once',capped:true,blocks:2}};
    assert.equal((await q('public_owner_growth',[...b.id,0,JSON.stringify(draft)])).status,403);
    assert.equal((await q('public_owner_growth',[...a.id,0,JSON.stringify({...draft,registrationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'})])).status,400);
    assert.equal((await q('public_owner_growth',[...a.id,0,JSON.stringify({...draft,details:{...draft.details,blocks:53}})])).status,400);
    const saved=await q('public_owner_growth',[...a.id,0,JSON.stringify(draft)]);assert.equal(saved.status,200);
    assert.equal(saved.result.advertise.revision,1);assert.deepEqual(saved.result.advertise.details,draft.details);assert.equal(saved.result.checkoutReady,false);
    assert.equal((await q('public_owner_growth',[...a.id,0,JSON.stringify(draft)])).status,409);
    const selling=await q('public_owner_growth',[...a.id,0,JSON.stringify({registrationId:state.registrationId,service:'sell',details:{interested:true}})]);
    assert.equal(selling.status,200);assert.equal(selling.result.sell.revision,1);assert.equal(selling.result.checkoutReady,false);
    assert.equal((await c.query("SELECT has_table_privilege('teyza_public_evidence','teyza_registration.owner_growth_drafts','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false);
    if(process.env.TEYZA_TEST_COMMERCE==='1'){
     const reg=state.registrationId,firstId=crypto.randomUUID(),secondId=crypto.randomUUID(),productId=crypto.randomUUID();
     const claim=(who,service,revision,id,env='test')=>q('commerce_growth_claim',[...who,service,revision,id,env]);
     const lookup=(who,ref)=>q('commerce_growth_lookup',[...who,ref,'test']);
     const products=(who,id=null,rev=null,product=null)=>q('commerce_owner_catalogue',[...who,id,rev,product===null?null:JSON.stringify(product)]);
     assert.equal((await claim(b.id,'advertise',1,firstId)).status,403);
     assert.equal((await claim(a.id,'advertise',1,firstId)).status,409);

     // Exercise the root-only execution against the REAL migrated owner.
     // Prior approved business and Paystack subscription remain held.
     const historySql=require('node:fs').readFileSync(require('node:path').join(__dirname,'commerce/execute-verified-history.sql'),'utf8');
     const executeHistory=async()=>{const results=await c.query(historySql);return results.at(-1).rows[0].result;};
     const liveClearances=async()=>Number((await c.query("SELECT count(*) FROM teyza_registration.commerce_growth_clearance WHERE registration_id=$1 AND environment='live'",[reg])).rows[0].count);
     assert.equal(await liveClearances(),0);
     await executeHistory();
     assert.equal(await liveClearances(),0);
     // Use a savepoint to model a separately approved payment-free
     // continuation under the accepted frozen registry. Never change
     // the actual migrated-owner fixture outside this savepoint.
     await c.query('SAVEPOINT history_execution_fixture');
     await c.query('DELETE FROM teyza_registration.legacy_migration_approval_audit WHERE intake_id=$1',[a.who]);
     const pendingOwner={uid:a.id[0],email:a.id[3],approvalStatus:'pending',authMatched:true,flags:[],disposition:'candidate_for_independent_review'};
     const pendingRegistry={ownerIds:[a.id[0]],emails:[a.id[3]],subjects:[a.id[1]+':'+a.id[2]],places:[],subscriptionCodes:[],accounts:[pendingOwner],totals:{}};
     await c.query('UPDATE teyza_registration.legacy_review_registry SET data=$1',[JSON.stringify(pendingRegistry)]);
     assert.equal(await q('finance_snapshot_store',[JSON.stringify({schema:1,currency:'ZAR',subscriptions:[],receipts:{}})]),true);
     await c.query('INSERT INTO teyza_registration.pending_legacy_registration_audit(intake_id,historical_uid,source_sha256,reviewer_id,registration_id) VALUES($1,$2,$3,$4,$5)',[a.who,a.id[0],'a'.repeat(64),adminId,reg]);
     await executeHistory();
     assert.equal(await liveClearances(),2);
     await executeHistory();
     assert.equal(await liveClearances(),2);
     await c.query('ROLLBACK TO SAVEPOINT history_execution_fixture');
     assert.equal(await liveClearances(),0);
     if(process.env.TEYZA_TEST_COMMERCIAL_LAUNCH==='1'){
      const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'commerce/clear-new-commercial-accounts.sql'),'utf8');
      const launch=async cutoff=>(await c.query(source.replace(":'launch_cutoff'","'"+cutoff+"'"))).at(-1).rows[0].result;
      const parsed=async cutoff=>JSON.parse(await launch(cutoff));
      const past=new Date(Date.now()-86400000).toISOString(),future=new Date(Date.now()+86400000).toISOString();
      assert.equal((await parsed(past)).newAccountsCleared,0);
      assert.equal(await liveClearances(),0);
      await c.query('SAVEPOINT commercial_new_owner');
      await c.query('DELETE FROM teyza_registration.legacy_migration_approval_audit WHERE intake_id=$1',[a.who]);
      await c.query('DELETE FROM teyza_registration.pending_legacy_registration_audit WHERE intake_id=$1',[a.who]);
      await c.query('UPDATE teyza_registration.legacy_review_registry SET data=$1',[JSON.stringify({ownerIds:[],emails:[],subjects:[],places:[],subscriptionCodes:[],accounts:[],totals:{}})]);
      assert.equal(await q('finance_snapshot_store',[JSON.stringify({schema:1,currency:'ZAR',subscriptions:[],receipts:{}})]),true);
      assert.equal((await parsed(future)).newAccountsCleared,0);
      assert.equal((await parsed(past)).newAccountsCleared,1);
      assert.equal(await liveClearances(),2);
      assert.equal((await parsed(past)).newAccountsCleared,0);
      await c.query("UPDATE teyza_registration.commerce_growth_clearance SET revoked_at=clock_timestamp() WHERE registration_id=$1 AND environment='live' AND service='advertise'",[reg]);
      assert.equal((await parsed(past)).newAccountsCleared,0);
      assert.equal((await c.query("SELECT count(*)::int AS n FROM teyza_registration.commerce_growth_clearance WHERE registration_id=$1 AND environment='live' AND revoked_at IS NOT NULL",[reg])).rows[0].n,1);
      await c.query('ROLLBACK TO SAVEPOINT commercial_new_owner');
     }

     await c.query("INSERT INTO teyza_registration.commerce_growth_clearance(registration_id,service,environment,reconciliation_reference) VALUES($1,'advertise','test','synthetic-ci-only'),($1,'sell','test','synthetic-ci-only')",[reg]);
     const ad=await claim(a.id,'advertise',1,firstId);
     assert.equal(ad.status,200);assert.equal(ad.result.amountCents,5800);assert.equal(ad.result.created,true);
     const same=await claim(a.id,'advertise',1,secondId);
     assert.equal(same.result.reference,ad.result.reference);assert.equal(same.result.created,false);
     assert.equal((await lookup(b.id,ad.result.reference)).status,403);
     assert.equal(await q('commerce_growth_save_checkout',[ad.result.reference,'test','https://checkout.paystack.com/synthetic']),true);
     const bad=await q('commerce_growth_record_paid',[ad.result.reference,'test','123',new Date().toISOString(),2900,'ZAR']);
     assert.equal(bad.status,409);
     const verified=await q('commerce_growth_record_paid',[ad.result.reference,'test','123',new Date().toISOString(),5800,'ZAR']);
     assert.equal(verified.status,200);assert.equal(verified.result.state,'test_paid');
     assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.commerce_advertising_campaigns WHERE registration_id=$1',[reg])).rows[0].n,0);
     if(process.env.TEYZA_TEST_SELLING_RECURRING==='1'){
      await c.query('SAVEPOINT selling_subscription_fixture');
      const pay=crypto.randomUUID(),terms='teyza-selling-r99-monthly-v1',plan='PLN_syntheticSelling';
      const start=(who,id,version=terms)=>q('commerce_selling_claim',[...who,1,id,'test',plan,version]);
      assert.equal((await start(b.id,pay)).status,403);
      assert.equal((await start(a.id,pay,'bad')).status,400);
      const first=await start(a.id,pay);assert.equal(first.status,200);assert.equal(first.result.amountCents,9900);
      assert.equal((await start(a.id,crypto.randomUUID())).result.reference,first.result.reference);
      assert.equal((await q('commerce_selling_read',[...b.id,first.result.reference,'test'])).status,404);
      assert.equal(await q('commerce_growth_save_checkout',[first.result.reference,'test','https://checkout.paystack.com/synthetic']),true);
      const paid=new Date(),next=new Date(paid.getTime()+30*86400000);
      const firstArgs=[first.result.reference,'test','987',paid.toISOString(),'CUS_synthetic',9900,'ZAR',next.toISOString()];
      assert.equal((await q('commerce_selling_first_paid',firstArgs)).result.state,'test_paid');
      assert.equal((await q('commerce_selling_first_paid',firstArgs)).result.renewalState,'setup_required');
      assert.equal(await q('commerce_selling_reserve_setup',[first.result.reference,'test']),true);
      assert.equal(await q('commerce_selling_reserve_setup',[first.result.reference,'test']),false);
      assert.equal(await q('commerce_selling_finish_setup',[first.result.reference,'test','SUB_synthetic',next.toISOString()]),true);
      assert.equal((await q('commerce_selling_by_provider',['test',null,'SUB_synthetic'])).result.renewalState,'scheduled');
      if(process.env.TEYZA_TEST_PAYMENT_RUNTIME==='1'){
       const refs=await q('commerce_payment_references',[...a.id,'test']);
       assert.equal(refs.result.sellReference,first.result.reference);assert.equal(refs.result.advertiseReference,ad.result.reference);
       assert.equal((await q('commerce_payment_references',[...b.id,'test'])).status,403);
       assert.equal((await q('commerce_advertising_by_reference',[ad.result.reference,'test'])).result.service,'advertise');
       assert.equal((await q('commerce_advertising_by_reference',[first.result.reference,'test'])).status,404);
       assert.equal((await c.query("SELECT has_function_privilege('teyza_commerce_api','teyza_registration.commerce_advertising_by_reference(text,text)','EXECUTE') AS ok")).rows[0].ok,false);
      }

      assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.commerce_selling_entitlements WHERE payment_id=$1',[pay])).rows[0].n,0);
      assert.equal((await c.query("SELECT has_function_privilege('teyza_commerce_api','teyza_registration.commerce_selling_first_paid(text,text,text,timestamptz,text,integer,text,timestamptz)','EXECUTE') AS ok")).rows[0].ok,false);
      assert.equal((await c.query("SELECT has_table_privilege('teyza_commerce_payment','teyza_registration.commerce_selling_subscriptions','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false);
      assert.equal(await q('commerce_selling_status',['test','SUB_synthetic','non_renewing']),true);
      assert.equal(await q('commerce_selling_status',['test','SUB_synthetic','payment_failed']),false);
      await c.query('ROLLBACK TO SAVEPOINT selling_subscription_fixture');
     }
     const sell=await claim(a.id,'sell',1,crypto.randomUUID());assert.equal(sell.result.amountCents,9900);
     assert.equal((await claim(a.id,'sell',1,crypto.randomUUID(),'live')).status,503);
     const own=await products(a.id);assert.equal(own.status,200);assert.equal(own.result.sellingActive,false);
     const item={name:'Fixture bread',category:'Food',priceCents:1800,stock:10,published:true};
     assert.equal((await products(b.id)).status,403);
     assert.equal((await products(a.id,productId,0,item)).status,403);
     // A synthetic paid entitlement exercises catalogue access; this is a disposable rolled-back fixture, not a real provider transaction.
     const paidId=crypto.randomUUID();
     await c.query("INSERT INTO teyza_registration.commerce_growth_payments(payment_id,registration_id,service,environment,reference,email,draft_revision,draft,blocks,amount_cents,state,provider_transaction_id,paid_at) VALUES($1::uuid,$2,'sell','live','TZG-'||replace($1::uuid::text,'-',''),$3,1,'{\"interested\":true}'::jsonb,1,9900,'paid','456',clock_timestamp())",[paidId,reg,a.id[3]]);
     await c.query("INSERT INTO teyza_registration.commerce_selling_entitlements(payment_id,registration_id,starts_at,ends_at) VALUES($1,$2,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 month')",[paidId,reg]);
     if(process.env.TEYZA_TEST_SETTLEMENT_REVIEW==='1'){
      await c.query('SAVEPOINT settlement_review_fixture');
      const consent=crypto.randomUUID(),fingerprint='b'.repeat(64),bankFingerprint='c'.repeat(64);
      const args=[reg,'ACCT_synthetic',123456,fingerprint,bankFingerprint,'1234',0,new Date().toISOString(),consent,'membership-admin@example.invalid',true];
      const record=(...v)=>q('seller_settlement_review_record',v.length?v:args);
      assert.equal((await record(...args.slice(0,9),'membership-nbc@example.invalid',true)).status,403);
      assert.equal((await record(...args.slice(0,10),false)).status,400);
      assert.equal((await record(...args.slice(0,7),new Date(Date.now()-600000).toISOString(),...args.slice(8))).status,400);
      const first=await record();assert.equal(first.status,200);assert.equal(first.result.created,true);assert.equal(first.result.cardCheckoutEnabled,false);
      assert.equal((await record()).result.created,false);
      assert.equal((await record(reg,'ACCT_different',...args.slice(2))).status,409);
      const saved=(await c.query("SELECT provider_subaccount,bank_last4,commission_bps,reviewer_id FROM teyza_registration.seller_settlement_reviews WHERE registration_id=$1",[reg])).rows[0];
      assert.deepEqual(saved,{provider_subaccount:'ACCT_synthetic',bank_last4:'1234',commission_bps:0,reviewer_id:adminId});
      for(const role of ['teyza_real_review','teyza_staff_app','teyza_commerce_api','teyza_commerce_payment','teyza_commerce_moderator']){
       assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.seller_settlement_reviews','SELECT,INSERT,UPDATE,DELETE') AS allowed",[role])).rows[0].allowed,false);
       assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.seller_settlement_review_record(text,text,bigint,text,text,text,integer,timestamptz,uuid,text,boolean)','EXECUTE') AS allowed",[role])).rows[0].allowed,false);
      }
      await c.query('UPDATE teyza_registration.seller_settlement_reviews SET revoked_at=clock_timestamp() WHERE registration_id=$1',[reg]);
      assert.equal((await record()).status,409);
      await c.query('ROLLBACK TO SAVEPOINT settlement_review_fixture');
     }
     const added=await products(a.id,productId,0,item);assert.equal(added.status,200);assert.equal(added.result.sellingActive,true);assert.equal(added.result.products[0].priceCents,1800);
     assert.equal((await products(a.id,productId,0,item)).status,409);
     assert.equal((await products(a.id,productId,1,{...item,stock:8})).result.products[0].revision,2);
     assert.equal((await products(a.id,productId,1,item)).status,409);
     // Fixture business has not yet published map location, so no public product feed.
     assert.equal((await q('commerce_public_products',[reg])).status,404);
     if(process.env.TEYZA_TEST_COMMERCE_ORDERS==='1'){
      // Temporary location and cash preferences are synthetic and rolled back before existing fixture assertions.
      await c.query('SAVEPOINT commerce_order_fixture');
      await c.query("UPDATE teyza_registration.applications SET record=jsonb_set(jsonb_set(jsonb_set(jsonb_set(record,'{location,latitude}','-29.74'::jsonb),'{location,longitude}','30.99'::jsonb),'{location,mapPublicationPending}','false'::jsonb),'{business,locationPublicationConsent}','true'::jsonb) WHERE registration_id=$1",[reg]);
      const pref=(await q('public_owner_operations',[...a.id,null,null])).result;
      assert.equal((await q('public_owner_operations',[...a.id,pref.revision,JSON.stringify({...pref.preferences,cashAccepted:true,pickupEnabled:true,deliveryEnabled:true,deliveryFeeCents:3700,deliveryRadiusKm:5})])).status,200);
      assert.equal((await q('commerce_public_products',[reg])).result.products[0].id,productId);
      if(process.env.TEYZA_TEST_COMMERCE_RUNTIME==='1'){
       const feed=await q('commerce_local_catalogue',[-29.74,30.99,3000]);
       const shop=feed.result.entries.find(s=>s.id===reg);
       assert(shop);assert.equal(shop.source,'vps_commerce_v1');assert.equal(shop.deliveryFeeCents,3700);
       assert.equal(shop.products[0].id,productId);assert.equal(shop.commerce.onlinePaymentsReady,false);
       assert.equal((await q('commerce_local_catalogue',[-29.9,30.99,3000])).result.entries.some(s=>s.id===reg),false);
       assert.equal((await q('commerce_local_catalogue',[-29.74,30.99,90000])).status,400);
       assert.equal((await c.query("SELECT has_function_privilege('teyza_commerce_api','teyza_registration.commerce_growth_record_paid(text,text,text,timestamptz,integer,text)','EXECUTE') AS ok")).rows[0].ok,false);
       assert.equal((await c.query("SELECT has_function_privilege('teyza_commerce_payment','teyza_registration.commerce_growth_record_paid(text,text,text,timestamptz,integer,text)','EXECUTE') AS ok")).rows[0].ok,true);
       assert.equal((await c.query("SELECT has_table_privilege('teyza_commerce_payment','teyza_registration.commerce_growth_payments','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false);
      }

      const items=JSON.stringify([{id:productId,quantity:2}]),buyer='synthetic-commerce-buyer',buyer2='synthetic-other-buyer';
      const quote=(mode,lat,lon,rows=items)=>q('commerce_quote_local',[buyer,reg,mode,rows,lat,lon]);
      const collect=await quote('collection',null,null),delivery=await quote('delivery',-29.741,30.991);
      assert.equal(collect.result.totalCents,3600);assert.equal(collect.result.deliveryFeeCents,0);
      assert.equal(delivery.result.totalCents,7300);assert.equal(delivery.result.deliveryFeeCents,3700);
      assert.equal((await quote('delivery',-29.9,30.99)).status,409);
      assert.equal((await quote('collection',null,null,JSON.stringify([{id:productId,quantity:99}]))).status,409);
      const request=(mode,lat,lon,key,quoteId,id,phone='0712345678')=>q('commerce_order_request',[buyer,reg,mode,items,lat,lon,key,quoteId,phone,mode==='delivery'?'12 Synthetic Main Road':'',id]);
      const id=crypto.randomUUID(),order=await request('delivery',-29.741,30.991,'test-order',delivery.result.quoteId,id);
      assert.equal(order.status,200);assert.equal(order.result.status,'requested');assert.equal(order.result.totalCents,7300);
      assert.equal((await request('delivery',-29.741,30.991,'test-order',delivery.result.quoteId,crypto.randomUUID())).result.id,id);
      assert.equal((await request('delivery',-29.741,30.991,'test-order',delivery.result.quoteId,crypto.randomUUID(),'0712345679')).status,409);
      const buyerId=[buyer,'google.com','synthetic-buyer-sub','buyer@example.invalid'];
      const update=(who,id,next)=>q('commerce_order_update',[...who,id,next]);
      assert.equal((await update(buyerId,id,'confirmed')).status,403);
      assert.equal((await update(b.id,id,'confirmed')).status,403);
      assert.equal((await update(a.id,id,'confirmed')).result.status,'confirmed');
      assert.equal((await products(a.id)).result.products[0].stock,6);
      assert.equal((await update(a.id,id,'completed')).status,409);
      assert.equal((await update(a.id,id,'preparing')).result.status,'preparing');
      assert.equal((await update(a.id,id,'ready')).status,409);
      assert.equal((await update(a.id,id,'out_for_delivery')).result.status,'out_for_delivery');
      assert.equal((await update(a.id,id,'completed')).result.status,'completed');
      assert.equal((await q('commerce_order_list',[...buyerId,false])).result.orders[0].status,'completed');
      assert.equal((await q('commerce_order_list',[buyer2,'google.com','other-sub','other@example.invalid',false])).result.orders.length,0);
      assert.equal((await q('commerce_order_list',[...a.id,true])).result.orders[0].id,id);
      const id2=crypto.randomUUID(),c2=await quote('collection',null,null);
      assert.equal((await request('collection',null,null,'test-order-2',c2.result.quoteId,id2)).status,200);
      assert.equal((await update(a.id,id2,'confirmed')).status,200);
      assert.equal((await products(a.id)).result.products[0].stock,4);
      assert.equal((await update(a.id,id2,'cancelled')).status,200);
      assert.equal((await products(a.id)).result.products[0].stock,6);
      assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.commerce_order_events WHERE order_id=$1',[id])).rows[0].n,5);
      assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.length,0);
      const campaign=crypto.randomUUID();
      await c.query("INSERT INTO teyza_registration.commerce_growth_payments(payment_id,registration_id,service,environment,reference,email,draft_revision,draft,blocks,amount_cents,state,provider_transaction_id,paid_at) VALUES($1::uuid,$2,'advertise','live','TZG-'||replace($1::uuid::text,'-',''),$3,1,$4::jsonb,1,2900,'paid','789',clock_timestamp())",[campaign,reg,a.id[3],JSON.stringify({...draft.details,blocks:1})]);
      await c.query("INSERT INTO teyza_registration.commerce_advertising_campaigns(payment_id,registration_id,title,message,starts_at,ends_at) VALUES($1,$2,'Fresh local offers','Explore our local business today.',now(),now()+interval '7 days')",[campaign,reg]);
      assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.length,0);
      if(process.env.TEYZA_TEST_GROWTH_ADMIN==='1'){
       const queue=await q('approved_growth_admin_queue',[admin]);
       assert.equal(queue.status,200);assert.equal(queue.result.advertisements.find(x=>x.id===campaign).amountCents,2900);
       assert.equal((await q('approved_growth_admin_queue',[nbc])).status,403);
       assert.equal((await q('approved_growth_admin_publish',[nbc,campaign,'Independently reviewed paid campaign',true])).status,403);
       assert.equal((await q('approved_growth_admin_publish',[admin,campaign,'Independently reviewed paid campaign',false])).status,400);
       assert.equal((await q('approved_growth_admin_publish',[admin,campaign,'Independently reviewed paid campaign',true])).result.state,'published');
       assert.equal((await q('approved_growth_admin_publish',[admin,campaign,'Independently reviewed paid campaign',true])).status,409);
       assert.equal((await c.query('SELECT reviewer_id FROM teyza_registration.growth_ad_review_audit WHERE payment_id=$1',[campaign])).rows[0].reviewer_id,adminId);
      }else assert.equal(await q('commerce_publish_ad',[campaign]),true);
      assert.equal(await q('commerce_publish_ad',[campaign]),false);
      assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads[0].id,campaign);
      assert.equal((await q('commerce_public_ads',[-29.9,30.99,3000])).result.ads.length,0);
      assert.equal((await c.query("SELECT has_function_privilege('teyza_commerce_api','teyza_registration.commerce_publish_ad(uuid)','EXECUTE') AS ok")).rows[0].ok,false);
      await c.query('ROLLBACK TO SAVEPOINT commerce_order_fixture');
     }

     for(const table of ['commerce_products','commerce_growth_payments','commerce_selling_entitlements'])
      assert.equal((await c.query("SELECT has_table_privilege('teyza_commerce_api',$1,'SELECT,INSERT,UPDATE,DELETE') AS ok",['teyza_registration.'+table])).rows[0].ok,false);
     assert.equal((await c.query("SELECT has_function_privilege('teyza_public_evidence','teyza_registration.commerce_growth_record_paid(text,text,text,timestamptz,integer,text)','EXECUTE') AS ok")).rows[0].ok,false);
    }

   }
   if(process.env.TEYZA_TEST_PUBLIC_CARDS==='1'){
    const qname='Final workflow fixture 5';
    const row=async()=> (await q('public_approved_business_search',[qname])).result.entries[0];
    const before=await row();assert.equal(before.publicPhone,null);assert.equal(before.publicWhatsApp,null);assert.equal(before.cashAccepted,false);assert.equal(before.onlinePaymentsAccepted,false);
    const ops=(await q('public_owner_operations_v2',[...a.id,null,null])).result;
    const next={...ops.preferences,cashAccepted:true,publishCall:true,publishWhatsApp:false,onlinePaymentRequested:true};
    assert.equal((await q('public_owner_operations_v2',[...b.id,ops.revision,JSON.stringify(next)])).status,403);
    const save=await q('public_owner_operations_v2',[...a.id,ops.revision,JSON.stringify(next)]);assert.equal(save.status,200);
    const visible=await row();assert.equal(visible.cashAccepted,true);assert.equal(visible.onlinePaymentsAccepted,false);assert.match(visible.publicPhone,/^\+27[0-9]{9}$/);assert.equal(visible.publicWhatsApp,null);
    assert.equal((await q('public_owner_operations',[...a.id,null,null])).result.preferences.publishCall,undefined);
    const off=await q('public_owner_operations_v2',[...a.id,save.result.revision,JSON.stringify({...next,publishCall:false})]);assert.equal(off.status,200);
    assert.equal((await row()).publicPhone,null);
    assert.equal((await c.query("SELECT has_function_privilege('teyza_approved_listing_reader','teyza_registration.listing_card_public_fields(text)','EXECUTE') AS ok")).rows[0].ok,false);
   }
   if(process.env.TEYZA_TEST_VERIFIED_SEARCH==='1'){
    const search=(await q('public_approved_business_search',['Final workflow fixture 5'])).result;
    assert.equal(search.provider,'teyza_verified_search');assert.equal(search.entries.length,1);
    assert.equal(search.entries[0].name,'Final workflow fixture 5');assert.equal(search.entries[0].mapPublicationPending,true);
    assert.equal(search.entries[0].teyzaVerified,true);assert.equal(Object.hasOwn(search.entries[0],'latitude'),false);
    assert.equal((await q('public_approved_business_search',['Final workflow fixture 6'])).result.entries.length,0);
    assert.equal((await q('public_approved_business_search',['x'])).status,400);
    assert.equal((await c.query("SELECT has_function_privilege('teyza_approved_listing_reader','teyza_registration.public_approved_business_search(text)','EXECUTE') AS ok")).rows[0].ok,true);
   }
   if(process.env.TEYZA_TEST_OWNER_PROFILE==='1'){
    const owner=(await q('public_final_status',a.id)).result;
    assert.equal(owner.businessProfile.name,'Final workflow fixture 5');
    assert.equal(owner.businessProfile.address,'Final workflow premises 5');
    assert.equal(owner.businessProfile.freeListingActive,true);assert(owner.businessProfile.membershipEndsAt);
    assert.equal(owner.mapPublicationPending,true);
    assert.deepEqual(Object.keys(owner.businessProfile).sort(),['name','category','businessType','address','area','city','province','freeListingActive','membershipEndsAt'].sort());
    assert.equal((await q('public_final_status',[a.id[0],a.id[1],b.id[2],a.id[3]])).status,403);
    assert.equal((await q('public_final_status',b.id)).result.businessProfile,null);
    assert.equal((await c.query("SELECT has_function_privilege('teyza_public_evidence','teyza_registration.final_owner_projection(uuid)','EXECUTE') AS ok")).rows[0].ok,false);
   }
  if(returning){
   assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.pending_legacy_registration_audit WHERE intake_id=$1 AND reviewer_id=$2',[a.who,adminId])).rows[0].n,1);
   assert.equal(await q('pending_legacy_registration_allowed',[a.who]),false);
   assert.equal((await q('public_final_admin_review',[admin,a.who,pending.revision,'approve',JSON.stringify(checks),'Verified all evidence and ownership',true,ctx.snapshotHash,null])).status,409);
   assert.equal((await c.query('SELECT data->\u0027accounts\u0027->0->>\u0027approvalStatus\u0027 AS status FROM teyza_registration.legacy_review_registry')).rows[0].status,'pending');
  }
  if(process.env.TEYZA_TEST_DOCUMENT_REVIEW==='1')assert.equal((await q('real_review_admin',[admin,'view',a.who,accepted.result.revision,a.assets[0].assetId,null,false,null])).status,409);
  const events=(await c.query('SELECT channel,decision,status,payload FROM teyza_registration.decision_notification_outbox WHERE intake_id=$1 ORDER BY channel',[a.who])).rows;
  assert.deepEqual(events.map(x=>x.channel),['email','whatsapp']);assert(events.every(x=>x.decision==='approved'&&x.status==='held'&&x.payload.mapPublicationPending===true&&x.payload.freeListingActive===true));
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.consumed_vouchers WHERE reservation_id=$1',[a.code])).rows[0].n,1);
  const correction=await q('real_review_admin',[admin,'review',b.who,b.review.revision,null,'needs_correction',false,'Please upload a clearer premises photograph']);
  assert.equal(correction.status,200);
  const status=(await q('public_final_status',b.id)).result;assert.equal(status.state,'needs_correction');assert.equal(status.reason,'Please upload a clearer premises photograph');
  const rejectedEvents=(await c.query('SELECT channel,decision,reason FROM teyza_registration.decision_notification_outbox WHERE intake_id=$1',[b.who])).rows;
  assert.deepEqual(rejectedEvents,[{channel:'email',decision:'needs_correction',reason:status.reason}]);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.public_membership_intents WHERE intake_id=$1',[b.who])).rows[0].n,0);
  assert.equal((await q('public_real_evidence_save',[...b.id,b.g.contextHash,crypto.randomUUID(),'frontage','shop_front',crypto.randomBytes(12),crypto.randomBytes(16),crypto.randomBytes(16),1,true])).status,200);
  assert.equal((await q('public_real_review_status',b.id)).result.state,'needs_correction');
  assert.equal((await c.query('SELECT reference FROM teyza_registration.welcome_listing_vouchers WHERE intake_id=$1',[b.who])).rows[0].reference,b.code);
  if(process.env.TEYZA_TEST_DECISION_DELIVERY==='1'){
   const future=new Date(Date.now()+100000).toISOString(),start=new Date(Date.now()-600000).toISOString();
   const claim=(channel,stamp=start)=>q('claim_registration_decision',[channel,stamp,crypto.randomUUID()]);
   assert.equal((await claim('email',future)).status,'invalid');
   const email=await claim('email');assert.equal(email.status,'claimed');assert.equal(email.recipient,a.id[3]);assert.equal(email.probe,null);
   assert.equal(await q('settle_registration_decision',[email.attempt,'accepted','12345']),true);
   assert.equal(await q('settle_registration_decision',[email.attempt,'accepted','12345']),false);
   const wa=await claim('whatsapp');assert.equal(wa.status,'claimed');assert.equal(wa.recipient,'+27820000705');
   assert.equal(await q('settle_registration_decision',[wa.attempt,'needs_review',null]),true);
   assert.equal((await claim('whatsapp')).status,'empty');
   const correctionEmail=await claim('email');assert.equal(correctionEmail.decision,'needs_correction');
   assert.equal(correctionEmail.reason,status.reason);assert.equal(await q('settle_registration_decision',[correctionEmail.attempt,'accepted','23456']),true);
   assert.equal((await claim('email')).status,'empty');
   assert.equal((await c.query("SELECT rolcanlogin FROM pg_roles WHERE rolname='teyza_registration_notifier'")).rows[0].rolcanlogin,false);
   assert.equal((await c.query("SELECT has_table_privilege('teyza_registration_notifier','teyza_registration.decision_notification_outbox','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false);
  }
  if(process.env.TEYZA_TEST_APPROVED_LOCATION==='1'){
   const state=(await q('public_final_status',a.id)).result,reg=state.registrationId;
   const owner=(ids,capture=null,registration=reg)=>q('approved_location_owner',[...ids,registration,capture===null?null:JSON.stringify(capture)]);
   const before=(await c.query('SELECT record,revision,evidence_revision FROM teyza_registration.applications WHERE registration_id=$1',[reg])).rows[0];
   const membership=(await c.query('SELECT * FROM teyza_registration.public_listing_entitlements WHERE registration_id=$1',[reg])).rows;
   assert.equal(before.record.location.mapPublicationPending,true);
   if(process.env.TEYZA_TEST_PUBLIC_PHOTOS==='1'){
    await c.query('SAVEPOINT public_photo_fixture');
    // Synthetic JPEG contract fixture. The real isolated scanner is exercised separately.
    const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150),Buffer.from('ffd9','hex')]);
    const digest=crypto.createHash('sha256').update(jpeg).digest('hex'),ref=crypto.randomUUID(),note='Owner separately authorized public storefront image';
    const publish=(email='membership-admin@example.invalid',confirmed=true)=>q('public_business_photo_manage',[reg,'publish',jpeg,ref,email,note,confirmed]);
    assert.equal((await publish('membership-nbc@example.invalid')).status,403);
    assert.equal((await publish('membership-admin@example.invalid',false)).status,400);
    assert.equal((await q('public_business_photo_read',[reg,digest])),null);
    assert.equal((await publish()).result.state,'published');
    assert.equal((await publish()).result.created,false);
    const publicUrl='https://teyza.co.za/public-business-logos/'+reg+'-'+digest+'.jpg';
    const search=(await q('public_approved_business_search',['Final workflow fixture 5'])).result.entries.find(x=>x.id===reg);
    assert.equal(search.logoUrl,publicUrl);assert.equal(search.mapPublicationPending,true);
    assert.deepEqual(await q('public_business_photo_read',[reg,digest]),jpeg);
    assert.equal(await q('public_business_photo_read',[reg,'a'.repeat(64)]),null);
    for(const role of ['teyza_approved_listing_reader','teyza_real_review','teyza_staff_app','teyza_commerce_api','teyza_commerce_payment','teyza_commerce_moderator']){
     assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.public_business_photos','SELECT,INSERT,UPDATE,DELETE') AS ok",[role])).rows[0].ok,false);
     assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.public_business_photo_manage(text,text,bytea,uuid,text,text,boolean)','EXECUTE') AS ok",[role])).rows[0].ok,false);
    }
    assert.equal((await q('public_business_photo_manage',[reg,'withdraw',null,crypto.randomUUID(),'membership-admin@example.invalid','Owner requested image removal',true])).result.state,'withdrawn');
    assert.equal(await q('public_business_photo_read',[reg,digest]),null);
    assert.equal((await q('public_approved_business_search',['Final workflow fixture 5'])).result.entries.find(x=>x.id===reg).logoUrl,undefined);
    assert.equal((await publish()).result.state,'superseded');
    assert.equal(await q('public_business_photo_read',[reg,digest]),null);
    if(process.env.TEYZA_TEST_PUBLIC_PROFILE_STUDIO==='1'){
     const photoRef=crypto.randomUUID();
     assert.equal((await q('admin_public_storefront',[nbc,reg,photoRef,jpeg,note,true])).status,403);
     assert.equal((await q('admin_public_storefront',[admin,reg,photoRef,jpeg,note,false])).status,400);
     assert.equal((await q('admin_public_storefront',[admin,reg,photoRef,jpeg,note,true])).result.state,'published');
     assert.deepEqual(await q('public_business_photo_read',[reg,digest]),jpeg);
     assert.equal((await q('admin_public_contacts',[nbc,reg,true,false,'Owner approved public phone calls',true])).status,403);
     assert.equal((await q('admin_public_contacts',[admin,reg,true,false,'Owner approved public phone calls',false])).status,400);
     assert.equal((await q('admin_public_contacts',[admin,reg,true,false,'Owner approved public phone calls',true])).status,200);
     const fields=(await q('public_approved_business_search',['Final workflow fixture 5'])).result.entries.find(x=>x.id===reg);
     assert.match(fields.publicPhone,/^\+27[0-9]{9}$/);assert.equal(fields.publicWhatsApp,null);
     const b=(await q('admin_ad_studio',[admin,0,'Final workflow fixture 5'])).result.businesses.find(x=>x.id===reg);
     assert.equal(b.publicProfile.callPublished,true);assert.equal(b.publicProfile.logoUrl,publicUrl);assert.equal(b.publicProfile.publicPhone,undefined);
     assert.equal((await q('admin_public_contacts',[admin,reg,false,false,'Owner withdrew public phone permission',true])).status,200);
     assert.equal((await q('public_approved_business_search',['Final workflow fixture 5'])).result.entries.find(x=>x.id===reg).publicPhone,null);
    }
    await c.query('ROLLBACK TO SAVEPOINT public_photo_fixture');
   }
   if(process.env.TEYZA_TEST_ADDRESS_AD==='1'){
    await c.query('SAVEPOINT address_ad_fixture');
    const confirm=(id,yes)=>q('owner_confirm_ad_address',[...id,reg,yes]);
    assert.equal((await confirm(b.id,true)).status,403);
    assert.equal((await confirm(a.id,false)).result.state,'capture_required');
    assert.equal((await confirm(a.id,true)).result.state,'not_required');
    assert.equal((await confirm(a.id,true)).result.state,'not_required');
    assert.equal(await q('advertising_address_ready',[reg]),true);
    const unchanged=(await c.query('SELECT record,revision,evidence_revision FROM teyza_registration.applications WHERE registration_id=$1',[reg])).rows[0];
    assert.deepEqual(unchanged,before);
    if(process.env.TEYZA_TEST_PREMIUM_AD==='1'){
     await c.query('SAVEPOINT premium_ad_fixture');
     const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150),Buffer.from('ffd9','hex')]);
     const details={title:'Fresh premium offer',message:'Visit our business for this offer.',mode:'once',capped:true,blocks:1,offerPrice:'R25',area:'Durban'};
     const d=(await q('owner_ad_creative_read',[...a.id,reg])).result;
     const rev=d.advertise?.revision||0;
     const save=(who,revision=rev,consent=true)=>q('owner_ad_creative_save',[...who,reg,revision,JSON.stringify(details),jpeg,consent]);
     assert.equal((await save(b.id)).status,403);assert.equal((await save(a.id,rev,false)).status,400);
     const saved=await save(a.id);assert.equal(saved.status,200);assert.equal(saved.result.advertise.details.offerPrice,'R25');
     assert.equal((await save(a.id)).status,409);
     assert.equal((await q('owner_ad_creative_read',[...b.id,reg])).status,403);
     await c.query("INSERT INTO teyza_registration.commerce_growth_clearance(registration_id,service,environment,reconciliation_reference) VALUES($1,'advertise','live','synthetic-ci-premium') ON CONFLICT DO NOTHING",[reg]);
     const campaignId=crypto.randomUUID(),pay=await q('commerce_growth_claim',[...a.id,'advertise',rev+1,campaignId,'live']);assert.equal(pay.status,200);assert.equal(pay.result.amountCents,2900);
     assert.equal((await q('public_paid_ad_image',[campaignId])),null);
     assert.equal(await q('commerce_growth_save_checkout',[pay.result.reference,'live','https://checkout.paystack.com/synthetic']),true);
     assert.equal((await q('commerce_growth_record_paid',[pay.result.reference,'live','876543',new Date().toISOString(),2900,'ZAR'])).result.state,'paid');
     assert.equal(await q('public_paid_ad_image',[campaignId]),null);
     const review=(await q('approved_growth_admin_queue',[admin])).result.advertisements.find(x=>x.id===campaignId);
     assert.equal(review.offerPrice,'R25');assert.equal(Buffer.from(review.imageBase64,'base64').equals(jpeg),true);
     assert.equal((await q('approved_growth_admin_publish',[admin,campaignId,'Reviewed complete premium paid advertisement',true])).result.state,'published');
     assert.deepEqual(await q('public_paid_ad_image',[campaignId]),jpeg);
     const ad=(await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.find(x=>x.id===campaignId);
     assert.equal(ad.offerPrice,'R25');assert.equal(ad.area,'Durban');assert.match(ad.imageUrl,/ad-image\?id=/);
     if(process.env.TEYZA_TEST_ADMIN_AD_STUDIO==='1'){
      const other=crypto.randomBytes(32),otherId=crypto.randomUUID(),promo=crypto.randomUUID();
      await c.query("INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES($1,'studio-reviewer@example.invalid',true,'Studio reviewer','active')",[otherId]);
      await c.query("INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES($1,'studio-reviewer@example.invalid',true)",[otherId]);
      await c.query("INSERT INTO teyza.staff_assignments(account_id,role,province,status) VALUES($1,'admin',NULL,'active')",[otherId]);
      await c.query("INSERT INTO teyza.staff_sessions(account_id,token_hash,role,province,created_at,last_activity_at,activity_seq,absolute_expires_at) VALUES($1,$2,'admin',NULL,now(),now(),1,now()+interval '1 hour')",[otherId,other]);
      const data={title:'Teyza special promotion',message:'Visit this verified local business.',offerPrice:'R19',area:'Durban',blocks:1,confirmed:true,...(process.env.TEYZA_TEST_AD_TEMPLATES==='1'?{templateKey:'food_dark'}:{})};
      const create=token=>q('admin_ad_create',[token,promo,reg,JSON.stringify(data),jpeg,'Authorized complimentary promotion by business owner']);
      const decide=(token,decision)=>q('admin_ad_decide',[token,promo,decision,'Independent content review completed',true]);
      const payments=(await c.query('SELECT count(*)::int AS n FROM teyza_registration.commerce_growth_payments')).rows[0].n;
      assert.equal(await q('admin_ad_upload_allowed',[nbc]),false);
      assert.equal((await create(nbc)).status,403);
      assert.equal((await create(admin)).result.state,'pending_review');
      assert.equal((await create(admin)).result.state,'pending_review');
      assert.equal((await q('admin_ad_studio',[nbc,0,''])).status,403);
      const studio=(await q('admin_ad_studio',[admin,0,''])).result;
      assert.equal(studio.staffAds.find(x=>x.id===promo).canPublish,process.env.TEYZA_TEST_AD_REVISIONS==='1');
      assert.equal(studio.paidAds.find(x=>x.id===campaignId).offerPrice,'R25');
      assert.equal(await q('public_paid_ad_image',[promo]),null);
      assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.some(x=>x.id===promo),false);
      if(process.env.TEYZA_TEST_AD_REVISIONS==='1'){
       assert.equal((await decide(admin,'publish')).result.state,'published');
       assert.equal((await decide(other,'publish')).status,409);
      }else{
       assert.equal((await decide(admin,'publish')).status,403);
       assert.equal((await decide(other,'publish')).result.state,'published');
      }
      const feed=(await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads;
      assert.equal(feed.find(x=>x.id===promo).campaignType,'admin_promotion');
      assert.equal(feed.find(x=>x.id===promo).publicationState,'published');
      if(process.env.TEYZA_TEST_AD_TEMPLATES==='1')assert.equal(feed.find(x=>x.id===promo).templateKey,'food_dark');
      assert.equal(feed.find(x=>x.id===campaignId).campaignType,'paid_seller');
      assert.deepEqual(await q('public_paid_ad_image',[promo]),jpeg);
      assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.commerce_growth_payments')).rows[0].n,payments);
      assert.equal((await decide(other,'withdraw')).result.state,'withdrawn');
      if(process.env.TEYZA_TEST_AD_TEMPLATES==='1'){
       const direct=crypto.randomUUID(),args=[admin,direct,reg,JSON.stringify({...data,templateKey:'corporate_blue'}),jpeg,'Authorized complimentary business promotion'];
       assert.equal((await q('admin_ad_save_publish',[nbc,...args.slice(1)])).status,403);
       assert.equal((await q('admin_ad_save_publish',args)).result.state,'published');
       assert.equal((await q('admin_ad_save_publish',args)).result.state,'published');
       assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.find(x=>x.id===direct).templateKey,'corporate_blue');
       assert.equal((await q('admin_ad_decide',[admin,direct,'withdraw','Withdraw completed fixture',true])).status,200);
       if(process.env.TEYZA_TEST_EXTERNAL_ADS==='1'){
        const external=crypto.randomUUID(),extArgs=[admin,external,null,JSON.stringify({...data,advertiserName:'Independent local advertiser'}),jpeg,'Authorized independent promotion'];
        assert.equal((await q('admin_ad_save_publish',[nbc,...extArgs.slice(1)])).status,403);
        assert.equal((await q('admin_ad_create',[admin,external,null,JSON.stringify(data),jpeg,'Authorized independent promotion'])).status,400);
        assert.equal((await q('admin_ad_create',extArgs)).result.state,'pending_review');
        assert.equal(await q('public_paid_ad_image',[external]),null);
        assert.equal((await q('admin_ad_save_publish',extArgs)).result.state,'published');
        assert.equal((await q('admin_ad_save_publish',extArgs)).result.state,'published');
        const ext=(await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.find(x=>x.id===external);
        assert.equal(ext.shopId,null);assert.equal(ext.destinationType,'advertisement');assert.equal(ext.businessName,'Independent local advertiser');
        assert.deepEqual(await q('public_paid_ad_image',[external]),jpeg);
        assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.commerce_growth_payments')).rows[0].n,payments);
        assert.equal((await q('admin_ad_decide',[admin,external,'withdraw','Withdraw completed fixture',true])).status,200);
        assert.equal(await q('public_paid_ad_image',[external]),null);
       }
      }
      assert.equal(await q('public_paid_ad_image',[promo]),null);
      assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.some(x=>x.id===promo),false);
      assert.equal((await c.query("SELECT has_table_privilege('teyza_real_review','teyza_registration.admin_ad_campaigns','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false);
      if(process.env.TEYZA_TEST_AD_REVISIONS==='1'){
       const original=(await c.query('SELECT p.draft,p.amount_cents,c.starts_at,c.ends_at FROM teyza_registration.commerce_growth_payments p JOIN teyza_registration.commerce_advertising_campaigns c USING(payment_id) WHERE p.payment_id=$1',[campaignId])).rows[0];
       const revised={...details,title:'Updated premium offer',offerPrice:'R33',...(process.env.TEYZA_TEST_AD_TEMPLATES==='1'?{templateKey:'retail_sale'}:{})};
       const draftRev=saved.result.advertise.revision;
       const jpeg2=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150,2),Buffer.from('ffd9','hex')]);
       assert.equal((await q('owner_ad_creative_save',[...a.id,reg,draftRev,JSON.stringify({...revised,blocks:2}),jpeg2,true])).status,409);
       const edit=await q('owner_ad_creative_save',[...a.id,reg,draftRev,JSON.stringify(revised),jpeg2,true]);
       assert.equal(edit.status,200);assert.equal(edit.result.campaign.editPending,true);
       assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.find(x=>x.id===campaignId).offerPrice,'R25');
       const revision=(await q('approved_growth_admin_queue',[admin])).result.advertisements.find(x=>x.revisionReview);
       assert.equal(revision.offerPrice,'R33');if(process.env.TEYZA_TEST_AD_TEMPLATES==='1')assert.equal(revision.templateKey,'retail_sale');assert.notEqual(revision.id,campaignId);
       assert.equal((await q('approved_growth_admin_publish',[nbc,revision.id,'Reviewed revised advertisement',true])).status,403);
       assert.equal((await q('approved_growth_admin_publish',[admin,revision.id,'Reviewed revised advertisement',true])).result.state,'published');
       assert.deepEqual(await q('public_paid_ad_image',[campaignId]),jpeg2);
       assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.find(x=>x.id===campaignId).offerPrice,'R33');
       if(process.env.TEYZA_TEST_AD_TEMPLATES==='1')assert.equal((await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.find(x=>x.id===campaignId).templateKey,'retail_sale');
       assert.deepEqual((await c.query('SELECT p.draft,p.amount_cents,c.starts_at,c.ends_at FROM teyza_registration.commerce_growth_payments p JOIN teyza_registration.commerce_advertising_campaigns c USING(payment_id) WHERE p.payment_id=$1',[campaignId])).rows[0],original);
       assert.equal((await q('public_approved_business_search',[reg])).result.entries[0].id,reg);
       assert.equal((await q('admin_publish_verified_map_pin',[nbc,reg,-29.74,30.99,'Verified public address using map reference',true])).status,403);
       await c.query('SAVEPOINT map_pin_admin_fixture');
       assert.equal((await q('admin_publish_verified_map_pin',[admin,reg,-29.74,30.99,'Verified public address using map reference',true])).result.state,'published');
       assert.equal((await q('public_approved_business_search',[reg])).result.entries[0].mapPublicationPending,false);
       await c.query('ROLLBACK TO SAVEPOINT map_pin_admin_fixture');
      }
     }
     await c.query('ROLLBACK TO SAVEPOINT premium_ad_fixture');
    }
    const campaign=crypto.randomUUID();
    const draft={title:'Address offer',message:'Visit our registered business address.',mode:'once',capped:true,blocks:1};
    await c.query("INSERT INTO teyza_registration.commerce_growth_payments(payment_id,registration_id,service,environment,reference,email,draft_revision,draft,blocks,amount_cents,state,provider_transaction_id,paid_at) VALUES($1::uuid,$2,'advertise','live','TZG-'||replace($1::uuid::text,'-',''),$3,1,$4::jsonb,1,2900,'paid','987654',clock_timestamp())",[campaign,reg,a.id[3],JSON.stringify(draft)]);
    await c.query("INSERT INTO teyza_registration.commerce_advertising_campaigns(payment_id,registration_id,title,message,starts_at,ends_at) VALUES($1,$2,$3,$4,now(),now()+interval '7 days')",[campaign,reg,draft.title,draft.message]);
    assert.equal((await q('approved_growth_admin_queue',[admin])).result.advertisements.find(x=>x.id===campaign).locationReady,true);
    assert.equal((await q('approved_growth_admin_publish',[admin,campaign,'Reviewed address-based paid advertisement',true])).result.state,'published');
    const ad=(await q('commerce_public_ads',[-29.74,30.99,3000])).result.ads.find(x=>x.id===campaign);
    assert.equal(ad.locationScope,'address');assert.equal(ad.address,before.record.location.address);
    assert.equal(ad.latitude,process.env.TEYZA_TEST_AD_REVISIONS==='1'?null:undefined);
    assert.equal((await q('public_final_status',a.id)).result.mapPublicationPending,true);
    assert.equal((await c.query("SELECT has_table_privilege('teyza_commerce_api','teyza_registration.owner_ad_address_confirmations','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false);
    await c.query('ROLLBACK TO SAVEPOINT address_ad_fixture');
   }
   assert.equal((await owner(b.id)).status,403);
   assert.equal((await owner(a.id)).result.state,'capture_required');
   const gps={latitude:-29.85,longitude:31.02,accuracyM:20,capturedAt:Date.now(),onSite:true,publicationConsent:true};
   for(const invalid of [{...gps,accuracyM:101},{...gps,onSite:false},{...gps,latitude:0},{...gps,capturedAt:Date.now()-600000},{...gps,publicationConsent:false}])
    assert.equal((await owner(a.id,invalid)).status,400);
   assert.equal((await owner(a.id,gps)).result.state,'pending_review');
   assert.equal((await owner(a.id,gps)).status,409);
   const request=(await c.query('SELECT request_id FROM teyza_registration.approved_location_followups WHERE registration_id=$1',[reg])).rows[0].request_id;
   if(process.env.TEYZA_TEST_OWNER_PIN==='1'){
    await c.query('SAVEPOINT owner_pin_fixture');
    const pin={method:'owner_pin',latitude:-29.85,longitude:31.02,addressConfirmed:true,publicationConsent:true};
    const confirm=(id,pinValue=pin)=>q('owner_confirm_shop_pin',[...id,reg,JSON.stringify(pinValue)]);
    assert.equal((await confirm(b.id)).status,403);
    assert.equal((await confirm(a.id,{...pin,addressConfirmed:false})).status,400);
    assert.equal((await confirm(a.id,{...pin,latitude:0})).status,400);
    assert.equal((await confirm(a.id)).result.state,'not_required');
    assert.equal((await confirm(a.id)).result.state,'not_required');
    assert.equal((await confirm(a.id,{...pin,latitude:-29.9})).status,409);
    const pinned=(await c.query('SELECT record,revision,evidence_revision FROM teyza_registration.applications WHERE registration_id=$1',[reg])).rows[0];
    assert.equal(pinned.record.location.source,'owner_pin');
    assert.equal(pinned.record.location.geographyChecked,false);assert.equal(pinned.record.location.mapPublicationPending,false);
    assert.equal(pinned.record.location.address,before.record.location.address);
    assert.deepEqual(pinned.record.approval,before.record.approval);assert.deepEqual(pinned.record.claim,before.record.claim);
    assert.equal(pinned.evidence_revision,before.evidence_revision);
    assert.deepEqual((await c.query('SELECT * FROM teyza_registration.public_listing_entitlements WHERE registration_id=$1',[reg])).rows,membership);
    assert.equal((await c.query('SELECT state FROM teyza_registration.approved_location_followups WHERE request_id=$1',[request])).rows[0].state,'superseded');
    assert.equal((await q('public_final_status',a.id)).result.mapPublicationPending,false);
    assert.equal((await c.query("SELECT has_function_privilege('teyza_commerce_payment','teyza_registration.owner_confirm_shop_pin(text,text,text,text,text,jsonb)','EXECUTE') AS ok")).rows[0].ok,false);
    await c.query('ROLLBACK TO SAVEPOINT owner_pin_fixture');
   }
   assert.equal(await q('approved_location_review',[request,'membership-nbc@example.invalid','approve','Verified physical address and directory',true]),false);
   assert.equal(await q('approved_location_review',[request,'membership-admin@example.invalid','approve','Verified physical address and directory',false]),false);
   if(process.env.TEYZA_TEST_GROWTH_ADMIN==='1'){
    const queue=await q('approved_growth_admin_queue',[admin]);
    assert.equal(queue.status,200);assert.equal(queue.result.locations.find(x=>x.id===request).latitude,gps.latitude);
    assert.equal((await q('approved_growth_admin_queue',[Buffer.alloc(32)])).status,403);
    assert.equal((await q('approved_growth_admin_location',[nbc,request,'approve','Verified physical address and directory',true])).status,403);
    assert.equal((await q('approved_growth_admin_location',[admin,request,'approve','Verified physical address and directory',false])).status,400);
    assert.equal((await q('approved_growth_admin_location',[admin,request,'approve','Verified physical address and directory',true])).result.state,'approved');
    assert.equal((await q('approved_growth_admin_location',[admin,request,'approve','Verified physical address and directory',true])).status,409);
    for(const role of ['teyza_staff_app','teyza_commerce_api','teyza_commerce_payment','teyza_commerce_moderator']){
     assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.approved_growth_admin_location(bytea,uuid,text,text,boolean)','EXECUTE') AS ok",[role])).rows[0].ok,false);
     assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.approved_growth_admin_publish(bytea,uuid,text,boolean)','EXECUTE') AS ok",[role])).rows[0].ok,false);
    }
   }else assert.equal(await q('approved_location_review',[request,'membership-admin@example.invalid','approve','Verified physical address and directory',true]),true);
   assert.equal(await q('approved_location_review',[request,'membership-admin@example.invalid','approve','Verified physical address and directory',true]),false);
   const after=(await c.query('SELECT record,revision,evidence_revision FROM teyza_registration.applications WHERE registration_id=$1',[reg])).rows[0];
   assert.equal(after.record.location.mapPublicationPending,false);assert.equal(after.record.location.latitude,gps.latitude);
   assert.equal(after.revision,before.revision+1);assert.equal(after.evidence_revision,before.evidence_revision);
   assert.deepEqual(after.record.approval,before.record.approval);
   assert.deepEqual(after.record.voucher,before.record.voucher);
   assert.deepEqual((await c.query('SELECT * FROM teyza_registration.public_listing_entitlements WHERE registration_id=$1',[reg])).rows,membership);
   assert.equal((await q('public_final_status',a.id)).result.mapPublicationPending,false);
   assert.equal((await owner(a.id)).result.state,'not_required');
   for(const role of ['teyza_commerce_api','teyza_commerce_payment','teyza_staff_app']){
    assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.approved_location_followups','SELECT,INSERT,UPDATE,DELETE') AS ok",[role])).rows[0].ok,false);
    assert.equal((await c.query("SELECT has_function_privilege($1,'teyza_registration.approved_location_review(uuid,text,text,text,boolean)','EXECUTE') AS ok",[role])).rows[0].ok,false);
   }
  }
  for(const role of ['teyza_public_evidence','teyza_real_review','teyza_staff_app'])assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.decision_notification_outbox','SELECT,INSERT,UPDATE,DELETE') AS ok",[role])).rows[0].ok,false);
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});
