'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg'),P=require('./registration-policy.cjs');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('only an independently reviewed matching business can reserve an existing NBC voucher; no automatic billing',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 // Unique fixture claims: an earlier canonical-store test already approved ovt_aaaa... .
 const p1='ovt_'+crypto.randomBytes(32).toString('hex'),p2='ovt_'+crypto.randomBytes(32).toString('hex'),voucher='FIXTURE-NBC-VOUCHER-01',admin=crypto.randomBytes(32),nbc=crypto.randomBytes(32),adminId=crypto.randomUUID(),nbcId=crypto.randomUUID(),terms='enhanced-listing-card-verification-v1-20261203';
 const q=async(name,args)=>(await c.query('SELECT teyza_registration.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS r',args)).rows[0].r;
 const choose=(id,mode,code)=>q('public_membership_choose',[...id,mode,code,terms,true]);
 async function reviewOwner(n,place){
  const addressOnly=process.env.TEYZA_TEST_ADDRESS_ONLY==='1'&&n===4;
  const manual=addressOnly||(process.env.TEYZA_TEST_MANUAL_LOCATION==='1'&&n===3);
  const who=crypto.randomUUID(),id=['membership-fixture-'+n,'google.com','membership-sub-'+n,'membership-'+n+'@example.invalid'];
  assert.equal((await q('public_contact_admit',[who,...id,'new_business','public-contact-v1',true])).status,200);
  await c.query("INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at) VALUES($1,$2,$3,'verified',now()-interval '3 minutes',now()+interval '2 minutes',now()-interval '2 minutes','twilio',now()-interval '3 minutes')",[crypto.randomUUID(),who,'+2782000060'+n]);
  assert.equal((await q('public_whatsapp_save',[...id,'none',false])).status,200);
  assert.equal((await q('public_real_attestation_save',[...id,crypto.randomUUID(),JSON.stringify({name:'Membership fixture '+n,category:'spaza',businessType:'spaza_shop',province:manual?'Gauteng':'KwaZulu-Natal',legalType:'individual',companyName:'',registrationNumber:''}),'real-evidence-pilot-v1',true,true])).status,200);
  assert.equal((await q('public_membership_status',id)).status,409);
  assert.equal((await q('real_capture_grant',[admin,who,crypto.randomUUID(),true])).status,200);
  const g=await q('public_real_evidence_context',id);
  let result;
  for(const [slot,kind] of [['selfie','selfie'],['frontage','shop_front'],['legal','id']]){
   result=await q('public_real_evidence_save',[...id,g.contextHash,crypto.randomUUID(),slot,kind,crypto.randomBytes(12),crypto.randomBytes(16),crypto.randomBytes(16),1,true]);
   assert.equal(result.status,200);
  }
  const loc={latitude:-29.85,longitude:31.02,accuracyM:25,capturedAt:Date.now(),address:'Fixture premises '+n,area:'Test area',city:'Durban',province:'KwaZulu-Natal',locationReviewRequired:true,onSiteDeclared:true,locationPublicationConsent:true,ownerAuthorityDeclared:true,duplicateReviewRequired:true};
  let submitted;
  if(manual){
   Object.assign(loc,{locationSource:'manual',directorySearchPending:true,latitude:null,longitude:null,accuracyM:null,capturedAt:null,onSiteDeclared:false});
   assert.equal((await q('public_real_location_save',[...id,g.contextHash,result.assets.map(a=>a.assetId),JSON.stringify(loc),'new',null])).status,200);
   const pending=(await q('public_real_review_submit',[...id,true])).result;
   assert.equal((await q('real_review_admin',[admin,'review',who,pending.revision,null,'evidence_accepted',true,'Cannot accept pending location'])).status,409);
   if(addressOnly){
    const args=[admin,'accept_saved_address',who,pending.revision,null,'evidence_accepted',true,JSON.stringify({province:'KwaZulu-Natal',note:'Confirmed the saved address with the owner'})];
    assert.equal((await q('real_review_admin',args)).status,409);
    for(const asset of result.assets)assert.equal((await q('real_review_admin',[admin,'ack_view',who,pending.revision,asset.assetId,null,false,null])).status,200);
    assert.equal((await q('real_review_admin',[nbc,...args.slice(1)])).status,403);
    const accepted=await q('real_review_admin',args);assert.equal(accepted.status,200,JSON.stringify(accepted));assert.equal(accepted.result.mapPublicationPending,true);
    assert.equal((await q('public_real_evidence_context',id)).location.details.address,loc.address);
    assert.equal((await q('public_real_evidence_context',id)).location.details.latitude,null);
    return {who,id,reviewRevision:accepted.result.revision};
   }else if(process.env.TEYZA_TEST_ADMIN_LOCATION==='1'){
    const context=await q('real_review_admin',[admin,'location_context',who,pending.revision,null,null,false,null]);
    assert.equal(context.status,200);assert.equal(context.result.location.address,loc.address);
    assert.equal((await q('real_review_admin',[nbc,'location_context',who,pending.revision,null,null,false,null])).status,403);
    const data={latitude:-29.85,longitude:31.02,kind:'existing',placeId:place,ownerConfirmedClaim:true,reason:'Independently verified fixture premises',snapshotHash:context.result.snapshotHash};
    const resolve=(token,revision,proof,payload)=>q('real_review_admin',[token,'resolve_location',who,revision,null,null,proof,JSON.stringify(payload)]);
    assert.equal((await resolve(nbc,pending.revision,true,data)).status,403);
    assert.equal((await resolve(admin,pending.revision,false,data)).status,400);
    assert.equal((await resolve(admin,pending.revision,true,{...data,ownerConfirmedClaim:false})).status,409);
    assert.equal((await resolve(admin,pending.revision,true,{...data,latitude:0})).status,400);
    const result=await resolve(admin,pending.revision,true,data);assert.equal(result.status,200,JSON.stringify(result));submitted=result.result;
    assert.equal(submitted.businessApproved,false);assert.equal(submitted.revision,pending.revision+1);
    assert.equal((await resolve(admin,pending.revision,true,data)).status,409);
    const audit=(await c.query('SELECT original_location,resolved_location,reviewer_id FROM teyza_registration.admin_location_resolutions WHERE intake_id=$1',[who])).rows[0];
    assert.equal(audit.original_location.latitude,null);assert.equal(audit.resolved_location.latitude,-29.85);assert.equal(audit.reviewer_id,adminId);
    assert.equal((await q('public_real_review_status',id)).result.state,'pending_review');
    assert.equal((await q('public_real_evidence_context',id)).location.details.address,loc.address);
   }else{
    assert.equal((await q('real_review_admin',[admin,'review',who,pending.revision,null,'needs_correction',false,'Provide a pin and retry the directory'])).status,200);
    Object.assign(loc,{directorySearchPending:false,latitude:-29.85,longitude:31.02});
   }
  }
  if(!submitted){
   assert.equal((await q('public_real_location_save',[...id,g.contextHash,result.assets.map(a=>a.assetId),JSON.stringify(loc),'existing',place])).status,200);
   submitted=(await q('public_real_review_submit',[...id,true])).result;
  }
  assert.equal(submitted.state,'pending_review');
  assert.equal((await choose(id,'voucher',voucher)).status,409);
  for(const asset of result.assets)assert.equal((await q('real_review_admin',[admin,'ack_view',who,submitted.revision,asset.assetId,null,false,null])).status,200);
  assert.equal((await q('real_review_admin',[admin,'review',who,submitted.revision,null,'evidence_accepted',true,'Verified all evidence'])).status,200);
  return {who,id,reviewRevision:submitted.revision+1};
 }
 try{
  await c.query('BEGIN');
  // Only in the disposable post-026 CI replay: provide a fresh empty historical
  // registry and finance snapshot. Keep all three history triggers enabled.
  if(process.env.TEYZA_TEST_MANUAL_LOCATION==='1'){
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
  const a=await reviewOwner(1,p1),b=await reviewOwner(2,p2),d=await reviewOwner(3,p1);
  const unpinned=process.env.TEYZA_TEST_ADDRESS_ONLY==='1'?await reviewOwner(4,null):null;
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  const offered=(await q('public_membership_status',a.id)).result;assert.equal(offered.state,'choose_membership');
  if(process.env.TEYZA_TEST_WELCOME==='1'){
   const second=(await q('public_membership_status',b.id)).result;
   assert.match(offered.welcomeReference,/^TZ-WELCOME-[a-f0-9]{32}$/);assert.match(second.welcomeReference,/^TZ-WELCOME-[a-f0-9]{32}$/);assert.notEqual(offered.welcomeReference,second.welcomeReference);
   assert.equal((await q('public_membership_status',a.id)).result.welcomeReference,offered.welcomeReference);
   assert.equal((await choose(a.id,'voucher',second.welcomeReference)).status,409);
  }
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
  // Final approval candidate runs only after the new migration is installed.
  // The same evidence reviewer and accepted voucher are required.
  const context=await q('public_final_admin_context',[admin,d.who,1]);assert.equal(context.status,409);
  const planSelection=process.env.TEYZA_TEST_SERVICE_SELECTION==='1';
  const submit=(x,services=planSelection?(x===unpinned?['teyza:listing','teyza:selling','teyza:advertising']:x===b?['teyza:listing','teyza:advertising']:['teyza:listing']):['Groceries'])=>q('public_final_submit',[...x.id,x.reviewRevision,JSON.stringify(services),'public-final-v1',true]);
  const checks=Object.fromEntries(P.REVIEW_CHECKS.map(k=>[k,true]));
  const decide=(token,x,rev,decision,history,snapshot,distance=25)=>q('public_final_admin_review',[token,x.who,rev,decision,JSON.stringify(checks),'Verified ownership and historical records',history,snapshot,distance]);
  if(unpinned){
   assert.equal((await choose(unpinned.id,'voucher',voucher)).status,409);
   const welcome=process.env.TEYZA_TEST_WELCOME==='1';
   let welcomeCode=null;
   if(welcome){
    assert.equal((await q('admin_issue_welcome_voucher',[nbc,unpinned.who])).status,403);
    const issued=(await q('admin_issue_welcome_voucher',[admin,unpinned.who])).result;
    welcomeCode=issued.welcomeReference;assert.match(welcomeCode,/^TZ-WELCOME-[a-f0-9]{32}$/);
    assert.equal((await q('admin_issue_welcome_voucher',[admin,unpinned.who])).result.welcomeReference,welcomeCode);
    assert.equal((await q('public_membership_status',unpinned.id)).result.welcomeReference,welcomeCode);
    assert.equal((await q('public_membership_status',b.id)).result.welcomeReference,null);
    assert.equal((await choose(d.id,'voucher',welcomeCode)).status,409);
    assert.equal((await choose(unpinned.id,'voucher',welcomeCode)).result.state,'voucher_reserved');
    assert.equal((await choose(unpinned.id,'voucher',welcomeCode)).result.state,'voucher_reserved');
    assert.equal((await choose(unpinned.id,'card',null)).status,409);
   }else{
   assert.equal((await choose(unpinned.id,'card',null)).result.state,'card_selected');
   const id=crypto.randomUUID(),payment=(await q('card_begin',[...unpinned.id,id,'live',terms,true,true,true])).result;
   assert.equal(await q('card_record_paid',[id,payment.reference,'65432',new Date().toISOString(),Buffer.alloc(40,3),1]),true);
   assert.equal(await q('card_claim_refund',[id,payment.refundReference,'65432']),true);
   assert.equal(await q('card_record_refunded',[id,payment.refundReference,'65432']),true);
   }
   if(planSelection)for(const bad of [['teyza:selling'],['teyza:listing','teyza:selling','teyza:selling'],['teyza:listing','teyza:unknown'],['teyza:listing','Groceries'],['TEYZA:LISTING']])assert.equal((await submit(unpinned,bad)).status,400);
   assert.equal((await submit(unpinned)).result.state,'pending_review');
   const ctx=(await q('public_final_admin_context',[admin,unpinned.who,1])).result;
   assert.equal(ctx.location.mapPublicationPending,true);
   if(planSelection){const row=(await q('public_final_admin_queue',[admin,0])).result.items.find(x=>x.id===unpinned.who);assert.deepEqual(row.requestedTeyzaServices,['teyza:listing','teyza:selling','teyza:advertising']);}
   assert.equal((await decide(admin,unpinned,1,'approve',true,ctx.snapshotHash,null)).status,200);
   const record=(await c.query('SELECT record FROM teyza_registration.applications WHERE registration_id=$1',[unpinned.who])).rows[0].record;
   if(planSelection){assert.deepEqual(record.services.names,[]);assert.equal(record.services.selectionSource,'teyza_plan_selection');assert.deepEqual(record.plan.requestedServices,['teyza:listing','teyza:selling','teyza:advertising']);assert.equal(record.plan.sellingInterest,true);assert.equal(record.plan.advertisingInterest,true);}
   assert.equal(record.location.latitude,null);assert.equal(record.location.geographyChecked,false);assert.equal(record.location.mapPublicationPending,true);assert.equal(record.claim.directorySearchCompleted,false);
   assert.equal(P.readiness(record,Date.now()).ready,true,P.readiness(record,Date.now()).missing.join(','));
   assert.equal((await q('public_approved_nearby',[-29.85,31.02,3000,'spaza'])).result.entries.some(x=>x.id===unpinned.who),false);
   assert(!(await c.query('SELECT teyza_registration.listing_billing_candidates() AS r')).rows.some(x=>x.r===unpinned.who));
   assert.equal(await q('listing_billing_claim',[unpinned.who,crypto.randomUUID()]),null);
   if(welcome){
    assert.equal((await q('public_final_status',unpinned.id)).result.membershipActive,true);
    assert.equal(record.plan.mode,'voucher');assert.equal(record.voucher.reservationId,welcomeCode);assert.equal(record.card,undefined);
    assert.equal((await c.query('SELECT source FROM teyza_registration.applications WHERE registration_id=$1',[unpinned.who])).rows[0].source,'self_registered');
    assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.consumed_vouchers WHERE reservation_id=$1',[welcomeCode])).rows[0].n,1);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.public_card_verifications WHERE intake_id=$1',[unpinned.who])).rows[0].n,0);
    assert.equal((await c.query("SELECT count(*)::int AS n FROM teyza_registration.public_listing_entitlements WHERE registration_id=$1 AND source='voucher' AND ends_at=((starts_at AT TIME ZONE 'Africa/Johannesburg')+interval '12 months') AT TIME ZONE 'Africa/Johannesburg'",[unpinned.who])).rows[0].n,1);
    assert.equal((await q('admin_issue_welcome_voucher',[admin,unpinned.who])).status,409);
    assert.equal((await q('public_listing_billing_status',unpinned.id)).result.automaticRenewal,false);
    for(const role of ['teyza_public_evidence','teyza_real_review','teyza_staff_app'])assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.welcome_listing_vouchers','SELECT,INSERT,UPDATE,DELETE') AS ok",[role])).rows[0].ok,false);
   }
  }
  // Card selection alone never completes submission; TEST refunds cannot approve.
  assert.equal((await submit(b)).status,409);
  const paymentId=crypto.randomUUID(),card=(await q('card_begin',[...b.id,paymentId,'test',terms,true,true,true])).result;
  assert.equal(await q('card_record_paid',[paymentId,card.reference,'12345',new Date().toISOString(),Buffer.alloc(40,1),1]),true);
  assert.equal(await q('card_claim_refund',[paymentId,card.refundReference,'12345']),true);
  assert.equal(await q('card_record_refunded',[paymentId,card.refundReference,'12345']),true);
  assert.equal((await submit(b)).status,409);
  assert.equal((await submit(d)).result.state,'pending_review');
  assert.equal((await submit(d)).result.revision,1);
  assert.equal((await q('public_final_admin_queue',[nbc,0])).status,403);
  const finalContext=(await q('public_final_admin_context',[admin,d.who,1])).result;
  assert.equal(finalContext.placeId,p1);assert.equal(finalContext.evidenceReviewerMatches,true);
  assert.equal((await decide(nbc,d,1,'approve',true,finalContext.snapshotHash)).status,403);
  assert.equal((await decide(admin,d,1,'approve',false,finalContext.snapshotHash)).status,409);
  assert.equal((await decide(admin,d,2,'approve',true,finalContext.snapshotHash)).status,409);
  assert.equal((await decide(admin,d,1,'approve',true,'f'.repeat(64))).status,409);
  await c.query('SET LOCAL ROLE teyza_real_review');
  const approvalResponse=await decide(admin,d,1,'approve',true,finalContext.snapshotHash);
  assert.equal(approvalResponse.status,200,JSON.stringify(approvalResponse));const approved=approvalResponse.result;
  assert.equal(approved.state,'approved');assert.equal(approved.membershipActive,true);assert.equal(approved.registrationId,d.who);
  assert.equal((await decide(admin,d,1,'approve',true,finalContext.snapshotHash)).status,409);
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  assert.equal((await q('public_final_status',d.id)).result.state,'approved');
  assert.equal((await q('public_final_status',[d.id[0],d.id[1],b.id[2],d.id[3]])).status,403);
  await c.query('SET LOCAL ROLE teyza_approved_listing_reader');
  const listing=(await q('public_approved_listing_page',[0])).result.items.find(x=>x.id===d.who);
  assert(listing);if(planSelection)assert.deepEqual(listing.services,[]);assert.equal(listing.teyzaVerified,true);assert.equal(listing.sellingEnabled,false);assert(!JSON.stringify(listing).includes(d.id[3]));
  const nearby=await q('public_approved_nearby',[-29.85,31.02,3000,'spaza']);
  assert.equal(nearby.status,200);assert(nearby.result.entries.some(x=>x.id===d.who&&x.teyzaVerified&&!x.sellingEnabled));
  assert.equal((await q('public_approved_nearby',[-33.92,18.42,3000,'spaza'])).result.entries.some(x=>x.id===d.who),false);
  assert.equal((await q('public_approved_nearby',[-29.85,31.02,3000,'wholesale'])).result.entries.some(x=>x.id===d.who),false);
  await c.query('RESET ROLE');
  const record=(await c.query('SELECT record FROM teyza_registration.applications WHERE registration_id=$1',[d.who])).rows[0].record;
  assert.equal(P.readiness(record,Date.now()).ready,true,P.readiness(record,Date.now()).missing.join(','));
  if(planSelection){assert.deepEqual(record.plan.requestedServices,['teyza:listing']);assert.equal(record.plan.sellingInterest,false);assert.equal(record.plan.advertisingInterest,false);}
  if(process.env.TEYZA_TEST_MANUAL_LOCATION==='1'){assert.equal(record.business.province,'KwaZulu-Natal');assert.equal(record.location.declaredProvince,'Gauteng');assert.equal(record.location.source,'manual');assert.equal(record.location.accuracyM,null);assert.equal(record.location.capturedAt,null);assert.equal(record.location.onSiteDeclared,false);}
  assert.equal(record.evidence.shopFront.publicationConsent,false);assert.equal(record.evidence.selfie.profilePublicationConsent,false);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.consumed_vouchers WHERE reservation_id=$1',[voucher])).rows[0].n,1);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.public_listing_entitlements WHERE registration_id=$1',[d.who])).rows[0].n,1);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM teyza_registration.applications WHERE registration_id=$1',[d.who])).rows[0].n,1);
  // The actual approval path enrolls a live, refunded card once. No
  // provider is contacted in this disposable PostgreSQL test.
  const livePayment=crypto.randomUUID(),live=(await q('card_begin',[...b.id,livePayment,'live',terms,true,true,true])).result;
  assert.equal(await q('card_record_paid',[livePayment,live.reference,'54321',new Date().toISOString(),Buffer.alloc(40,2),1]),true);
  assert.equal(await q('card_claim_refund',[livePayment,live.refundReference,'54321']),true);
  assert.equal(await q('card_record_refunded',[livePayment,live.refundReference,'54321']),true);
  assert.equal((await submit(b)).result.state,'pending_review');
  const bc=(await q('public_final_admin_context',[admin,b.who,1])).result;
  await c.query('SET LOCAL ROLE teyza_real_review');
  assert.equal((await decide(admin,b,1,'approve',true,bc.snapshotHash)).result.membershipActive,false);
  await c.query('SET LOCAL ROLE teyza_approved_listing_reader');
  assert.equal((await q('public_approved_nearby',[-29.85,31.02,3000,'spaza'])).result.entries.some(x=>x.id===b.who),false);
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  const due=(await c.query('SELECT teyza_registration.listing_billing_candidates() AS r')).rows.map(x=>x.r);
  assert(due.includes(b.who));assert(!due.includes(d.who));
  const charge=await q('listing_billing_claim',[b.who,crypto.randomUUID()]);
  assert(charge);assert.equal(charge.paymentId,livePayment);
  assert.equal(await q('listing_billing_claim',[b.who,crypto.randomUUID()]),null);
  assert.equal(await q('listing_billing_paid',[charge.reference,'54322',new Date().toISOString(),1000,'ZAR','live']),false);
  assert.equal(await q('listing_billing_paid',[charge.reference,'54322',new Date().toISOString(),9900,'ZAR','test']),false);
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  assert.equal((await q('public_listing_billing_status',[...b.id])).result.chargeInProgress,true);
  assert.equal((await q('public_listing_billing_cancel',[...d.id,true])).status,409);
  assert.equal((await q('public_listing_billing_cancel',[b.id[0],b.id[1],d.id[2],b.id[3],true])).status,403);
  // Cancel while a charge is already dispatched; reconcile that charge
  // but never dispatch another, and preserve the confirmed paid period.
  const cancelled=(await q('public_listing_billing_cancel',[...b.id,true])).result;
  assert.equal(cancelled.automaticRenewal,false);assert.equal(cancelled.chargeInProgress,true);
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  assert.equal(await q('listing_billing_paid',[charge.reference,'54322',new Date().toISOString(),9900,'ZAR','live']),true);
  assert.equal(await q('listing_billing_paid',[charge.reference,'54322',new Date().toISOString(),9900,'ZAR','live']),true);
  assert.equal(await q('listing_billing_claim',[b.who,crypto.randomUUID()]),null);
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  const paid=(await q('public_listing_billing_status',[...b.id])).result;
  assert.equal(paid.active,true);assert.equal(paid.automaticRenewal,false);assert.equal(paid.nextChargeAt,null);
  assert.equal((await q('public_listing_billing_status',[...d.id])).result.automaticRenewal,false);
  await c.query('SET LOCAL ROLE teyza_approved_listing_reader');
  assert((await q('public_approved_nearby',[-29.85,31.02,3000,'spaza'])).result.entries.some(x=>x.id===b.who&&x.teyzaVerified&&!x.sellingEnabled));
  await c.query('RESET ROLE');
  assert.equal((await c.query("SELECT count(*)::int AS n FROM teyza_registration.public_listing_charges WHERE registration_id=$1",[b.who])).rows[0].n,1);
  assert.equal((await c.query("SELECT has_table_privilege('teyza_registration_payment','teyza_registration.public_listing_charges','SELECT,INSERT,UPDATE,DELETE') AS ok")).rows[0].ok,false);
  // Purging private evidence does not remove the approved listing or durable status.
  await c.query('DELETE FROM teyza_registration.real_capture_permits WHERE intake_id=$1',[d.who]);
  assert.equal((await q('public_final_status',d.id)).result.membershipActive,true);
  await c.query("UPDATE teyza_registration.public_listing_entitlements SET revoked_at=now() WHERE registration_id=$1",[d.who]);
  assert.equal((await q('public_approved_listing_page',[0])).result.items.some(x=>x.id===d.who),false);
  assert.equal((await q('public_approved_nearby',[-29.85,31.02,3000,'spaza'])).result.entries.some(x=>x.id===d.who),false);
  for(const role of ['teyza_public_evidence','teyza_real_review','teyza_staff_app']){
   assert.equal((await c.query("SELECT has_table_privilege($1,'teyza_registration.public_membership_intents','SELECT,INSERT,UPDATE,DELETE') AS ok",[role])).rows[0].ok,false);
   assert.equal((await c.query("SELECT has_table_privilege($1,'teyza.nbc_voucher_reservations','SELECT,INSERT,UPDATE,DELETE') AS ok",[role])).rows[0].ok,false);
  }
  assert.equal((await c.query("SELECT has_function_privilege('teyza_real_review','teyza_registration.public_membership_choose(text,text,text,text,text,text,text,boolean)','EXECUTE') AS ok")).rows[0].ok,false);
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});
