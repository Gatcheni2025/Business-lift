'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),P=require('./registration-policy.cjs');
const now=Date.UTC(2026,11,6,10);
const owner={kind:'owner',ownerId:'owner-1',sessionVerified:true,disabled:false};
const admin={kind:'staff',role:'admin',scope:'full',staffId:'admin-1',sessionVerified:true,disabled:false};
const checks=Object.fromEntries(P.REVIEW_CHECKS.map(k=>[k,true]));
function fixture(){
 const proof=(o={})=>({ownerId:'owner-1',businessId:'biz-1',revision:1,recordedAt:now,...o});
 const file=kind=>proof({kind,storage:'private',assetId:'private-'+kind,mime:'image/jpeg',bytes:12345,scan:'accepted'});
 const r={id:'biz-1',ownerId:'owner-1',revision:3,evidenceRevision:1,status:'draft',
  account:proof({provider:'google',subject:'google-sub-1',email:'owner@example.invalid',emailVerified:true,disabled:false}),
  phone:proof({number:'+27712345678',channel:'sms',providerConfirmed:true,verifiedAt:now}),
  whatsapp:proof({choice:'same',number:'+27712345678',selfDeclaredAvailable:true,serviceConsent:true,consentAt:now}),
  business:proof({name:'Example Market',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',termsAccepted:true,locationPublicationConsent:true}),
  evidence:{selfie:{...file('selfie'),profilePublicationConsent:true},shopFront:{...file('shop_front'),publicationConsent:true},legal:file('id')},
  location:proof({countryCode:'ZA',province:'KwaZulu-Natal',address:'1 Example Road',area:'Example Township',city:'Durban',latitude:-29.8587,longitude:31.0218,accuracyM:20,capturedAt:now-1000,onSiteDeclared:true,geographyChecked:true,receiptId:'geo-1'}),
  claim:proof({kind:'existing',provider:'overture_maps',directorySearchCompleted:true,locationReceiptId:'geo-1',placeId:'ovt_'+'a'.repeat(64),serverLookupVerified:true,distanceM:25,ownerAuthorityDeclared:true}),
  services:proof({names:['Groceries','Household products']}),
  plan:proof({listingRequired:true,listingMonthlyCents:9900,sellingInterest:true,sellingMonthlyCents:9900,advertisingInterest:true,advertisingSevenDaysCents:2900,currency:'ZAR',mode:'voucher'}),
  voucher:proof({serverVerified:true,status:'reserved',reservationId:'voucher-1',months:12,valueCents:118800,currency:'ZAR',expiresAt:now+86400000})};
 return {r,proof};
}
function paid(){
 const {r,proof}=fixture();delete r.voucher;r.plan.mode='card';
 r.card=proof({provider:'paystack',environment:'live',serverVerified:true,status:'card_verified',currency:'ZAR',verificationCents:1000,monthlyCents:9900,termsVersion:P.TERMS,refundStatus:'processed',recurringAfterApproval:true,reusable:true,verificationReference:'provider-ref-1',privateAuthorizationRef:'private-token-ref',consentAt:now-10000,verifiedAt:now-5000,refundProcessedAt:now-1000});
 return r;
}
test('Complete voucher registration must be submitted and independently approved',()=>{
 const {r}=fixture();assert.equal(P.readiness(r,now).ready,true);
 const pending=P.submit(r,owner,3,now);assert.equal(pending.status,'pending_review');
 assert.equal(P.publicListing(pending,{}, {},now),null);
 const result=P.decide(pending,admin,{expected:4,decision:'approve',checks},now);
 assert.equal(result.record.status,'approved');
 assert.deepEqual(result.events.map(e=>e.kind),['activate_listing_after_approval','welcome_email','welcome_whatsapp']);
 assert.equal(result.events[0].mode,'voucher');
 assert.equal(new Set(result.events.map(e=>e.key)).size,3);
 assert.equal(P.publicListing(result.record,{}, {},now),null);
});
test('Every required proof is bound to current owner, business and evidence revision',()=>{
 for(const k of ['account','phone','whatsapp','business','location','claim','services','plan','voucher']){
  const {r}=fixture();r[k].ownerId='other';assert.equal(P.readiness(r,now).ready,false,k);
 }
 for(const k of ['selfie','shopFront','legal']){
  const {r}=fixture();r.evidence[k].revision=0;assert.equal(P.readiness(r,now).ready,false,k);
 }
});
test('Company vs individual, private scanned documents and selfie publication consent',()=>{
 const {r,proof}=fixture();r.business.legalType='company';r.business.companyName='Example Pty Ltd';r.business.registrationNumber='example-registration';
 assert.equal(P.readiness(r,now).checks.legal,false);
 r.evidence.legal=proof({...r.evidence.legal,kind:'company_registration'});
 assert.equal(P.readiness(r,now).ready,true);
 r.evidence.legal.storage='public';assert.equal(P.readiness(r,now).checks.legal,false);
 const fresh=fixture().r;fresh.evidence.selfie.profilePublicationConsent=false;assert.equal(P.readiness(fresh,now).ready,true);
 fresh.evidence.selfie.scan='pending';assert.equal(P.readiness(fresh,now).checks.selfie,false);
});
test('SMS verification and WhatsApp same, different or unavailable paths',()=>{
 const {r,proof}=fixture();r.phone.providerConfirmed=false;assert.equal(P.readiness(r,now).ready,false);
 r.phone.providerConfirmed=true;r.whatsapp=proof({choice:'different',number:'+27821234567',selfDeclaredAvailable:true,serviceConsent:true,consentAt:now});
 assert.equal(P.readiness(r,now).checks.whatsapp,false);
 r.whatsapp.secondNumberSmsVerified=true;r.whatsapp.verifiedAt=now;assert.equal(P.readiness(r,now).ready,true);
 r.whatsapp=proof({choice:'none',number:null,serviceConsent:false});assert.equal(P.readiness(r,now).ready,true);
 const pending=P.submit(r,owner,3,now);const approved=P.decide(pending,admin,{expected:4,decision:'approve',checks},now);
 assert.equal(approved.events.some(x=>x.kind==='welcome_whatsapp'),false);
});
test('Reject missing location receipt, stale capture, inaccurate GPS and unverified claims',()=>{
 for(const patch of [{accuracyM:101},{capturedAt:now-700000},{geographyChecked:false},{receiptId:''},{province:'Gauteng'}]){
  const {r}=fixture();Object.assign(r.location,patch);assert.equal(P.readiness(r,now).checks.location,false);
 }
 const {r}=fixture();r.claim.distanceM=350;assert.equal(P.readiness(r,now).checks.claim,false);
 r.claim.manualLocationReviewRequired=true;assert.equal(P.readiness(r,now).ready,true);
 r.claim.kind='new';r.claim.placeId=null;r.claim.duplicateReviewRequired=true;assert.equal(P.readiness(r,now).ready,true);
 r.claim.provider='google_places';assert.equal(P.readiness(r,now).ready,false);
});
test('Compulsory listing; voucher request is not payment; card must be verified and refunded',()=>{
 const {r}=fixture();r.plan.listingRequired=false;assert.equal(P.readiness(r,now).ready,false);
 r.plan.listingRequired=true;r.plan.mode='request_voucher';assert.equal(P.readiness(r,now).waitingForVoucher,true);assert.equal(P.readiness(r,now).ready,false);
 assert.equal(P.readiness(paid(),now).ready,true);
 for(const patch of [{verificationCents:9900},{refundStatus:'pending'},{serverVerified:false},{environment:'test'},{recurringAfterApproval:false},{reusable:false}]){
  const p=paid();Object.assign(p.card,patch);assert.equal(P.readiness(p,now).checks.billing,false);
 }
 const p=paid();p.voucher=fixture().r.voucher;assert.equal(P.readiness(p,now).checks.billing,false);
});
test('No self approval, NBC approval, stale revision or incomplete reviewer checklist',()=>{
 const pending=P.submit(fixture().r,owner,3,now);
 for(const actor of [owner,{...admin,role:'nbc',scope:'acquisition'},{...admin,ownerId:'owner-1'},{...admin,disabled:true}]){
  assert.throws(()=>P.decide(pending,actor,{expected:4,decision:'approve',checks},now),e=>e.status===403);
 }
 assert.throws(()=>P.decide(pending,admin,{expected:3,decision:'approve',checks},now));
 assert.throws(()=>P.decide(pending,admin,{expected:4,decision:'approve',checks:{}},now));
 assert.throws(()=>P.submit(fixture().r,{...owner,ownerId:'other'},3,now));
 const rejected=P.decide(pending,admin,{expected:4,decision:'needs_correction',reason:'Retake shop photo'},now);
 assert.equal(rejected.record.status,'needs_correction');assert.deepEqual(rejected.events,[]);
});
test('Public listing exposes only approved public derivatives and current entitlement, never identity or billing',()=>{
 const pending=P.submit(fixture().r,owner,3,now);
 const r=P.decide(pending,admin,{expected:4,decision:'approve',checks},now).record;
 const entitlement={ownerId:r.ownerId,businessId:r.id,active:true,plan:'listing',source:'voucher',startsAt:now,endsAt:now+86400000};
 const asset={businessId:r.id,revision:1,approved:true,publicDerivative:true,publicId:'public-profile'};
 const publicRow=P.publicListing(r,entitlement,{shopFront:asset,ownerProfile:asset},now);
 assert.equal(publicRow.teyzaVerified,true);assert.equal(publicRow.ownerProfileImageId,'public-profile');
 assert.equal(publicRow.directoryPlaceId,r.claim.placeId);
 for(const x of ['account','phone','whatsapp','evidence','card','voucher','ownerId','registrationNumber','claim','approval'])assert(!Object.hasOwn(publicRow,x));
 assert.equal(P.publicListing(r,{...entitlement,endsAt:now},{},now),null);
 assert.equal(P.publicListing(r,{...entitlement,source:'card'},{},now),null);
 r.evidence.selfie.profilePublicationConsent=false;
 r.evidence.shopFront.publicationConsent=false;
 assert.equal(P.readiness(r,now).ready,true);
 assert.equal(P.publicListing(r,entitlement,{ownerProfile:asset},now).ownerProfileImageId,null);
 assert.equal(P.publicListing(r,entitlement,{shopFront:asset},now).storefrontImageId,null);
});

test('Wizard locks later steps until each earlier server proof is complete',()=>{
 const {r}=fixture();delete r.phone;
 let state=P.wizardProgress(r,owner,now);
 assert.equal(state.currentStep,'phone');assert.equal(state.canFinish,false);
 assert.equal(state.steps.find(s=>s.id==='account').complete,true);
 for(const step of state.steps.slice(2))assert.equal(step.accessible,false);
 assert.doesNotThrow(()=>P.authorizeStepWrite(r,owner,{step:'phone',expected:3},now));
 assert.throws(()=>P.authorizeStepWrite(r,owner,{step:'selfie',expected:3},now));
 assert.throws(()=>P.authorizeStepWrite(r,owner,{step:'phone',expected:2},now));
 assert.throws(()=>P.authorizeStepWrite(r,{...owner,ownerId:'other'},{step:'phone',expected:3},now),e=>e.status===403);
 assert.throws(()=>P.submit(r,owner,3,now));
 const valid=fixture().r;state=P.wizardProgress(valid,owner,now);
 assert.equal(state.currentStep,'review');assert.equal(state.canFinish,true);
 const pending=P.submit(valid,owner,3,now);
 assert.equal(P.wizardProgress(pending,owner,now).canFinish,false);
 assert.throws(()=>P.authorizeStepWrite(pending,owner,{step:'phone',expected:4},now));
});
test('Google, Apple and Facebook identities keep the same provider and subject on return',()=>{
 for(const provider of ['google','apple','facebook']){
  const {r}=fixture();r.account.provider=provider;
  const ready=P.wizardProgress(r,owner,now);
  assert.equal(ready.canFinish,true);assert.equal(ready.loginProvider,provider);
  assert.throws(()=>P.handoff(r,owner,now));
  const pending=P.submit(r,owner,3,now);
  const result=P.handoff(pending,owner,now);
  assert.equal(result.provider,provider);assert.equal(result.title,'Waiting for approval');
  assert.equal(result.loginUrl,'teyza://open/business-registration/login?provider='+provider);
  assert.equal(result.downloads.ios,'https://teyza.co.za/i.html');
  assert.equal(result.downloads.android,'https://teyza.co.za/a.html');
  const actor={...owner,provider,providerSubject:r.account.subject};
  const login=P.ownerLoginStatus(pending,actor,now);
  assert.equal(login.title,'Waiting for approval');assert.equal(login.businessWorkspaceEligible,false);
  assert.equal(login.sellingEnabled,false);assert.equal(login.advertisingEnabled,false);
  assert.throws(()=>P.ownerLoginStatus(pending,{...actor,providerSubject:'different'},now),e=>e.status===403);
  assert.throws(()=>P.ownerLoginStatus(pending,{...actor,provider:provider==='google'?'apple':'google'},now),e=>e.status===403);
  assert.throws(()=>P.welcomeMessage(pending));
  const approved=P.decide(pending,admin,{expected:4,decision:'approve',checks},now).record;
  const msg=P.welcomeMessage(approved);
  assert(msg.body.includes(result.providerLabel+' account'));
  assert(msg.body.includes(result.downloads.ios)&&msg.body.includes(result.downloads.android));
  assert.equal(P.ownerLoginStatus(approved,actor,now).businessWorkspaceEligible,true);
 }
 const {r}=fixture();r.account.provider='untrusted';
 assert.equal(P.wizardProgress(r,owner,now).canFinish,false);
});

test('Teyza service interest is valid without declaring customer-facing product names',()=>{
 const {r,proof}=fixture();
 r.services=proof({names:[],selectionSource:'teyza_plan_selection'});
 r.plan.requestedServices=['teyza:listing','teyza:selling','teyza:advertising'];
 assert.equal(P.readiness(r,now).ready,true);
 const approved=P.decide(P.submit(r,owner,3,now),admin,{expected:4,decision:'approve',checks},now);
 assert.deepEqual(approved.events.map(e=>e.kind),['activate_listing_after_approval','welcome_email','welcome_whatsapp']);
 const listing=P.publicListing(approved.record,{ownerId:r.ownerId,businessId:r.id,active:true,plan:'listing',source:'voucher',startsAt:now,endsAt:now+86400000},{},now);
 assert.deepEqual(listing.services,[]);
 r.plan.requestedServices=['teyza:listing','teyza:advertising'];assert.equal(P.readiness(r,now).checks.services,false);
 r.plan.sellingInterest=false;assert.equal(P.readiness(r,now).ready,true);
 r.services.names=['Sell on Teyza'];assert.equal(P.readiness(r,now).checks.services,false);
});
