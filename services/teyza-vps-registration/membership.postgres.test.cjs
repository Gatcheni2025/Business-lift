'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Pool}=require('pg'),P=require('./registration-policy.cjs');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
for(const tier of ['plus','listing'])test(tier+' starts only on a verified R59 payment after approval',async()=>{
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
  assert.equal((await q('public_membership_status',id)).result.welcomeReference,null);
  const select=(confirm)=>q('membership_select',[...id,tier,'za-membership-59-v1',confirm]);
  assert.equal((await select(false)).status,400);
  assert.equal((await select(true)).status,200);
  const submission=(await q('public_final_submit_with_about',[...id,review.revision,JSON.stringify(tier==='plus'?['teyza:listing','teyza:selling']:['teyza:listing']),'public-final-v1',true,'Fresh coffee and cakes'])).result;assert.equal(submission.state,'pending_review');
  assert.equal(submission.membershipActive,false);
  assert.equal((await q('public_final_admin_context',[admin,who,submission.revision])).status,409);
  assert.equal((await q('real_review_admin',[admin,'list',null,null,null,null,false,null])).result.items.some(x=>x.id===who),true);
  for(const a of result.assets)assert.equal((await q('real_review_admin',[admin,'ack_view',who,review.revision,a.assetId,null,false,null])).status,200);
  return {who,id,review,assets:result.assets,g,loc};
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
  assert.equal(await q('member_claim',[]),null);
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  assert.equal(await require('./membership-worker.cjs').sweep(c,async()=>{throw Error('Unexpected charge')},Buffer.alloc(32)),0);
  await c.query('RESET ROLE');
  // Exercise the actual SQL notification trigger, restricted mail role and Zoho adapter.
  // Only the provider transport is replaced. No mail leaves the disposable test.
  const sent=[];
  async function drainMail(){
   await c.query('SET LOCAL ROLE teyza_member_mail');
   const settings={enabled:true,rolloutStart:'2020-01-01T00:00:00Z',email:{region:'us',accountId:'12345',clientId:'fixture',clientSecret:'fixture',refreshToken:'fixture'}};
   const response=x=>({ok:true,json:async()=>x});
   const result=await require('./registration-decision-worker.cjs').run({db:c,settings,membershipOnly:true,fetchImpl:async(url,options)=>{
    if(String(url).includes('/oauth/v2/token'))return response({access_token:'fixture'});
    assert.equal(String(url),'https://mail.zoho.com/api/accounts/12345/messages');
    sent.push(JSON.parse(options.body));return response({status:{code:200},data:{messageId:'123456'}});
   }});
   await c.query('RESET ROLE');
   return result.accepted;
  }
  assert.equal(await drainMail(),0);
  const blocked=await q('public_final_admin_review',[admin,a.who,pending.revision,'approve',JSON.stringify(checks),'Verified all evidence and ownership',true,ctx.snapshotHash,null]);
  assert.equal(blocked.status,409);
  assert.equal(await noEvents(a),0);
  assert.equal((await q('public_final_status',a.id)).result.membership.paymentState,'card_required');
  const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
  const ticket=hash('fixture');
  await c.query('SET LOCAL ROLE teyza_public_evidence');
  assert.equal(await q('member_card_ticket',[...a.id,ticket]),true);
  await c.query('RESET ROLE');
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  assert.equal(await q('member_card_start',[ticket,'other']),null);
  const start=await q('member_card_start',[ticket,tier]);
  assert.equal(start.email,a.id[3]);
  assert.equal(await q('member_card_start',[ticket,tier]),null);
  const accessCode='ARC_fixture123';
  assert.equal(await q('member_card_access',[start.setup,hash(accessCode)]),true);
  const binding={...await q('member_card_binding',[hash(accessCode)]),accessCode};
  await c.query('RESET ROLE');
  const W=require('./membership-worker.cjs'),zeroKey=crypto.randomBytes(32),secret='sk_live_'+crypto.randomBytes(16).toString('hex');
  const d={accessCode:binding.accessCode,channel:'zero_charge_authorization',currency:'ZAR',domain:'live',status:'success',amount:0,
   customer:{email:binding.email},paid_at:binding.consentedAt,authorization:{channel:'card',reusable:true,active:true,authorization_code:'AUTH_fixture'}};
  const bind=async(change={},b=binding,wrong=false)=>{
   const raw=Buffer.from(JSON.stringify({event:'zero_charge_authorization.success',data:{...d,...change}}));
   const sig=crypto.createHmac('sha512',wrong?'bad':secret).update(raw).digest('hex');
   return W.acceptZeroAuthorization(c,raw,sig,secret,zeroKey,b);
  };
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  assert.equal(await bind({},binding,true),false);
  for(const change of [{domain:'test'},{amount:1},{accessCode:'ARC_different'},{customer:{}},{currency:'NGN'},
    {authorization:{...d.authorization,reusable:false}},{authorization:{...d.authorization,active:false}}]){
   assert.equal(await bind(change),false);
  }
  assert.equal(await bind({},{...binding,firstChargeOnApproval:false}),false);
  assert.equal(await bind(),true);
  assert.equal(await bind(),false);
  assert.equal(await q('member_claim',[]),null);
  await c.query('RESET ROLE');
  await c.query('SAVEPOINT zero_setup');
  const result=await q('public_final_admin_review',[admin,a.who,pending.revision,'approve',JSON.stringify(checks),'Verified all evidence and ownership',true,ctx.snapshotHash,null]);
  assert.equal(result.status,200);
  assert.equal(await drainMail(),1);
  assert.equal(await drainMail(),0);
  assert.equal(sent.length,1);
  assert.equal(sent[0].toAddress,a.id[3]);
  assert.match(sent[0].subject,/approved/);
  assert.match(sent[0].content,/first payment of R59/);
  assert.doesNotMatch(sent[0].content,/payment confirmed|free listing membership has been activated/i);
  console.log('Verified a single approval email to the authenticated owner using simulated Zoho.');
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  const dispatched=[];
  const api=async(route,body)=>{dispatched.push([route,body]);throw Error('simulated uncertain outcome');};
  assert.equal(await W.sweep(c,api,zeroKey),1);
  assert.equal(await W.sweep(c,api,zeroKey),0);
  assert.equal(dispatched.length,1);
  assert.equal(dispatched[0][0],'/transaction/charge_authorization');
  assert.equal(dispatched[0][1].amount,5900);
  assert.equal(dispatched[0][1].authorization_code,'AUTH_fixture');
  await c.query('ROLLBACK TO SAVEPOINT zero_setup');
  const approved=await q('public_final_admin_review',[admin,a.who,pending.revision,'approve',JSON.stringify(checks),'Verified all evidence and ownership',true,ctx.snapshotHash,null]);
  assert.equal(approved.status,200,JSON.stringify(approved));
  assert.equal(approved.result.membershipActive,false);
  assert.equal(approved.result.membership.tier,tier);
  // Use the real payment role with a local provider double. No network requests.
  await c.query('SAVEPOINT hosted');
  const worker=require('./membership-worker.cjs'),key=zeroKey,calls=[];
  let first;
  async function provider(route,body){
   calls.push(route);
   if(route==='/transaction/charge_authorization'&&!first){
    first=body;
    return {reference:body.reference,authorization_url:'https://checkout.paystack.com/fixture123'};
   }
   if(route==='/transaction/charge_authorization')return {status:'pending'};
   return {...first,amount:5900,domain:'live',channel:'card',id:79021,status:'success',
     customer:{email:first.email},paid_at:new Date().toISOString(),
     authorization:{reusable:true,authorization_code:'AUTH_fixture',channel:'card'}};
  }
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  assert.equal(await worker.sweep(c,provider,key),0);
  assert.equal(first.amount,5900);
  await c.query('RESET ROLE');
  assert.equal((await q('public_final_status',a.id)).result.membership.checkoutUrl,null);
  assert.equal((await q('public_final_status',b.id)).result.membership?.checkoutUrl??null,null);
  assert.equal((await q('public_final_status',a.id)).result.membershipActive,false);
  await c.query("UPDATE teyza_registration.membership_attempts SET checked_at=now()-interval '1 minute'");
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  assert.equal(await worker.sweep(c,provider,key),0);
  assert.equal(await worker.sweep(c,provider,key),0);
  const docs=new Map();
  for(let i=0;i<2;i++)await worker.notify(c,{doc:path=>({create:async value=>{assert.equal(docs.has(path),false);docs.set(path,value);}})});
  assert.equal(docs.size,2);
  await c.query('RESET ROLE');
  assert.equal((await q('public_final_status',a.id)).result.membershipActive,true);
  await c.query("UPDATE teyza_registration.memberships SET due_at=clock_timestamp()-interval '1 day' WHERE intake_id=$1",[a.who]);
  await c.query("UPDATE teyza_registration.public_listing_entitlements SET starts_at=now()-interval '32 days',ends_at=now()-interval '1 day' WHERE registration_id=$1",[a.who]);
  await c.query('SET LOCAL ROLE teyza_registration_payment');
  assert.equal(await worker.sweep(c,provider,key),0);
  assert.equal(await worker.sweep(c,provider,key),0);
  assert.deepEqual(calls,['/transaction/charge_authorization','/transaction/verify/'+first.reference,'/transaction/charge_authorization']);
  await c.query('ROLLBACK TO SAVEPOINT hosted');
  const attempt=await q('member_claim',[]);
  assert.equal(attempt.cents,5900);
  assert.equal(await q('member_claim',[]),null);
  await c.query('SELECT pg_sleep(0.02)');
  const stamp=(await c.query("select clock_timestamp() as ts")).rows[0].ts;
  const paid=amount=>q('member_paid',[attempt.reference,amount,attempt.email,'2000111',stamp,null]);
  assert.equal(await paid(9900),false);
  assert.equal(await paid(5900),true);
  assert.equal(await paid(5900),false);
  const status=(await q('public_final_status',a.id)).result;
  assert.equal(status.membershipActive,true);
  assert.equal(status.membership.renewalCents,tier==='plus'?9900:5900);
  assert.equal(status.membership.receipts.length,1);
  assert.equal(await q('commerce_selling_active',[a.who]),tier==='plus');
  await c.query("UPDATE teyza_registration.memberships SET due_at=clock_timestamp()-interval '1 day' WHERE intake_id=$1",[a.who]);
  await c.query("UPDATE teyza_registration.public_listing_entitlements SET starts_at=now()-interval '32 days',ends_at=now()-interval '1 day' WHERE registration_id=$1",[a.who]);
  assert.equal((await q('member_claim',[])).cents,tier==='plus'?9900:5900);
  assert.equal(await q('member_claim',[]),null);
  assert.equal((await q('member_manage',[...a.id,'cancel'])).status,200);
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});
