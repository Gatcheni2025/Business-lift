'use strict';
// Integration only against disposable PostgreSQL service in CI.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {Pool}=require('pg'),S=require('./registration-store.cjs'),P=require('./registration-policy.cjs');
const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
const now=Date.now(),admin=Buffer.alloc(32,0x11),nbc=Buffer.alloc(32,0x22),expired=Buffer.alloc(32,0x33);
const owner={kind:'owner',ownerId:'00000000-0000-4000-8000-000000000003',provider:'google',providerSubject:'subject-1',identityIssuer:'synthetic-google',sessionVerified:true,disabled:false};
const owner2={...owner,ownerId:'00000000-0000-4000-8000-000000000004',providerSubject:'subject-2'};
async function application(actor){
 const draft=await S.createDraft(pool,actor,now);let id=draft.registrationId,expected=draft.revision;
 const proof=o=>({ownerId:actor.ownerId,businessId:id,revision:1,recordedAt:now,...o});
 async function step(name,proofs){const next=await S.storeVerifiedStep(pool,actor,{id,step:name,expected,proofs},now);expected=next.revision;return next;}
 await step('phone',{phone:proof({number:'+27712345678',channel:'sms',providerConfirmed:true,verifiedAt:now})});
 await step('whatsapp',{whatsapp:proof({choice:'same',number:'+27712345678',selfDeclaredAvailable:true,serviceConsent:true,consentAt:now})});
 await step('business',{business:proof({name:'Synthetic market',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',termsAccepted:true,locationPublicationConsent:true})});
 for(const [stage,key,kind] of [['selfie','selfie','selfie'],['frontage','shopFront','shop_front'],['documents','legal','id']]){
  const asset=id+'-'+kind;
  await pool.query("INSERT INTO teyza_registration.private_evidence(asset_id,registration_id,evidence_revision,kind,object_ref,mime,bytes,scan_state) VALUES($1,$2,1,$3,$4,'image/jpeg',100,'accepted')",[asset,id,kind,'private/'+asset]);
  await step(stage,{[key]:proof({kind,storage:'private',assetId:asset,mime:'image/jpeg',bytes:100,scan:'accepted',profilePublicationConsent:true,publicationConsent:true})});
 }
 await step('location',{
  location:proof({countryCode:'ZA',province:'KwaZulu-Natal',address:'1 Example Road',area:'Example Township',city:'Durban',latitude:-29.8587,longitude:31.0218,accuracyM:20,capturedAt:now-1000,onSiteDeclared:true,geographyChecked:true,receiptId:'geo-1'}),
  claim:proof({kind:'existing',provider:'overture_maps',directorySearchCompleted:true,locationReceiptId:'geo-1',placeId:'ovt_'+'a'.repeat(64),serverLookupVerified:true,distanceM:25,ownerAuthorityDeclared:true})
 });
 await step('services',{services:proof({names:['Groceries']})});
 await step('membership',{plan:proof({listingRequired:true,listingMonthlyCents:9900,sellingInterest:true,sellingMonthlyCents:9900,advertisingInterest:false,advertisingSevenDaysCents:2900,currency:'ZAR',mode:'voucher'})});
 const ready=await step('verification',{voucher:proof({serverVerified:true,status:'reserved',reservationId:'fixture-'+id,months:12,valueCents:118800,currency:'ZAR',expiresAt:now+86400000})});
 assert.equal(ready.canFinish,true);
 const receipt=await S.submit(pool,actor,{id,expected},now);
 assert.equal(receipt.title,'Waiting for approval');
 return {id,expected:expected+1};
}
test('real PostgreSQL registration submission, Admin-only queue, atomic review and duplicate rollback',async()=>{
 try{
  assert.equal((await S.adminQueue(pool,admin)).result.counts.total,0);
  assert.deepEqual(await S.readOwnerStatus(pool,owner,{},now),{schema:1,status:'unavailable'});
  assert.deepEqual(await S.readOwnerStatus(pool,owner,{checkHistoricalRegistration:async()=>({complete:true,hasRegistration:false})},now),{schema:1,status:'not_registered',registrationHistoryChecked:true});
  assert.deepEqual(await S.readOwnerStatus(pool,owner,{checkHistoricalRegistration:async()=>({complete:true,hasRegistration:true})},now),{schema:1,status:'account_review'});
  for(const token of [nbc,expired,Buffer.alloc(32,0x44)])assert.equal((await S.adminQueue(pool,token)).status,403);
  assert.equal(await S.readRegistration(pool,owner),null);
  const a=await application(owner);
  const projected=await S.readRegistration(pool,owner);
  assert.equal(projected.registrationId,a.id);
  assert.equal(projected.status,'pending_review');
  assert.equal(projected.details.legalType,'individual');
  assert.equal(projected.details.planMode,'voucher');
  assert.equal(projected.details.maskedPhone,'+27 ••• •• 5678');
  assert(!JSON.stringify(projected).includes('private/'));
  assert(!JSON.stringify(projected).includes('+27712345678'));
  assert.equal(await S.readRegistration(pool,owner2),null);
  assert.equal((await S.readRegistration(pool,owner,{receipt:true})).submitted,true);
  await assert.rejects(()=>S.readRegistration(pool,{...owner,providerSubject:'subject-2'}),e=>e.status===403);
  assert.deepEqual(await S.readOwnerStatus(pool,owner,{},now),{schema:1,status:'pending_review'});
  const view=await pool.connect();
  try {
   await view.query('SET ROLE teyza_staff_app');
   const listed=await view.query("SELECT teyza_registration.admin_queue($1,'all',0) AS r",[admin]);
   assert.equal(listed.rows[0].r.result.counts.pending,1);
   const details=await view.query('SELECT teyza_registration.admin_detail($1,$2) AS r',[admin,a.id]);
   assert.equal(details.rows[0].r.result.reviewEnabled,false);
   assert.equal(details.rows[0].r.result.businessName,'Synthetic market');
   assert.equal(details.rows[0].r.result.evidence.length,3);
   assert(!JSON.stringify(details).includes('private/'));
   const denied=await view.query('SELECT teyza_registration.admin_detail($1,$2) AS r',[nbc,a.id]);
   assert.equal(denied.rows[0].r.status,403);
   await assert.rejects(()=>view.query('SELECT * FROM teyza_registration.applications'),e=>e.code==='42501');
   await assert.rejects(()=>view.query('SELECT * FROM teyza_registration.private_evidence'),e=>e.code==='42501');
  }finally{await view.query('RESET ROLE');view.release();}
  const queue=await S.adminQueue(pool,admin);
  assert.equal(queue.result.counts.pending,1);
  assert.equal(queue.result.items[0].business_name,'Synthetic market');
  assert(!JSON.stringify(queue).includes('owner@example.invalid'));assert(!JSON.stringify(queue).includes('private/'));
  const checks=Object.fromEntries(P.REVIEW_CHECKS.map(x=>[x,true]));
  await assert.rejects(()=>S.review(pool,nbc,{...a,decision:'approve',checks},now),e=>e.status===403);
  await assert.rejects(()=>S.review(pool,admin,{...a,decision:'approve',checks:{}},now));
  const approved=await S.review(pool,admin,{...a,decision:'approve',checks},now);
  assert.equal(approved.status,'approved');assert.equal(approved.eventsHeld,3);
  assert.deepEqual(await S.readOwnerStatus(pool,owner,{},now),{schema:1,status:'approved'});
  const second=await application(owner2);
  await assert.rejects(()=>S.review(pool,admin,{...second,decision:'approve',checks},now),e=>e.code==='23505');
  assert.equal((await S.adminQueue(pool,admin)).result.counts.pending,1);
  assert.equal((await S.adminQueue(pool,admin)).result.counts.approved,1);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teyza_registration.outbox')).rows[0].n,3);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teyza_registration.consumed_vouchers')).rows[0].n,1);
  assert.equal((await pool.query('SELECT connected FROM teyza.app_registration_feed')).rows[0].connected,false);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teyza.app_business_registrations')).rows[0].n,0);
  await pool.query("UPDATE teyza.staff_credentials SET enabled=false WHERE account_id='00000000-0000-4000-8000-000000000001'");
  assert.equal((await S.adminQueue(pool,admin)).status,403);
 }finally{await pool.end();}
});
