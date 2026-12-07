'use strict';
// Domain policy only. All evidence is read from server-owned storage/provider
// adapters in a transaction, never copied from an untrusted request body.
// Does not send SMS, charge cards, access documents, or publish a business.
const types=require('../teyza-mobile-v39/business-types');
const PROVINCES=Object.freeze(['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']);
const TERMS='enhanced-listing-card-verification-v1-20261203';
const PROVIDERS=Object.freeze({google:'Google',apple:'Apple',facebook:'Facebook'});
const APP_LINKS=Object.freeze({ios:'https://teyza.co.za/i.html',android:'https://teyza.co.za/a.html'});
const WIZARD=Object.freeze([
 ['account','Sign up or sign in',['account']],
 ['phone','Verify mobile number',['phone']],
 ['whatsapp','WhatsApp number',['whatsapp']],
 ['business','Business details',['business']],
 ['selfie','Owner selfie',['selfie']],
 ['frontage','Business frontage',['shopFront']],
 ['documents','Company registration / ID / passport',['legal']],
 ['location','Confirm location and directory match',['location','claim']],
 ['services','Select services',['services']],
 ['membership','Choose listing and optional services',['plan']],
 ['verification','Voucher or card verification',['billing']]
].map(([id,title,keys])=>Object.freeze({id,title,keys:Object.freeze(keys)})));
const PRICES=Object.freeze({listingMonthly:9900,sellingMonthly:9900,advertisingSevenDays:2900,verification:1000,voucher:118800,voucherMonths:12,currency:'ZAR'});
const clean=(s,min,max)=>typeof s==='string'&&s.trim().length>=min&&s.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(s);
const id=s=>clean(s,1,160)&&/^[A-Za-z0-9_.:-]+$/.test(s);
const time=(v,now)=>Number.isSafeInteger(v)&&v>0&&v<=now;
const email=v=>clean(v,3,254)&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const phone=v=>typeof v==='string'&&/^\+[1-9]\d{8,14}$/.test(v);
const placeId=v=>typeof v==='string'&&/^ovt_[a-f0-9]{64}$/.test(v);
const within=(v,a,b)=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
const err=(m,status=409)=>Object.assign(new Error(m),{status});
const requireThat=(v,m,status)=>{if(!v)throw err(m,status)};
const bound=(proof,r)=>proof?.ownerId===r.ownerId&&proof?.businessId===r.id&&proof?.revision===r.evidenceRevision;
const recorded=(proof,r,now)=>bound(proof,r)&&time(proof.recordedAt,now);
const privateAsset=(proof,r,now,kind)=>recorded(proof,r,now)&&proof.kind===kind&&proof.storage==='private'&&id(proof.assetId)&&['image/jpeg','image/png'].includes(proof.mime)&&Number.isSafeInteger(proof.bytes)&&proof.bytes>0&&proof.bytes<=10*1024*1024&&proof.scan==='accepted';
function validAccount(r,now){
 const p=r.account;return recorded(p,r,now)&&Object.hasOwn(PROVIDERS,p.provider)&&p.emailVerified===true&&email(p.email)&&id(p.subject)&&p.disabled===false;
}
function validPhone(r,now){
 const p=r.phone;return recorded(p,r,now)&&p.channel==='sms'&&phone(p.number)&&time(p.verifiedAt,now)&&p.verifiedAt<=p.recordedAt&&p.providerConfirmed===true;
}
function validWhatsApp(r,now){
 const p=r.whatsapp;if(!recorded(p,r,now)||!['same','different','none'].includes(p.choice))return false;
 if(p.choice==='none')return p.number===null&&p.serviceConsent===false;
 if(!phone(p.number)||typeof p.serviceConsent!=='boolean')return false;
 if(p.serviceConsent&&!time(p.consentAt,now))return false;
 // SMS proves possession, not that WhatsApp is installed. Availability is
 // explicitly self-reported; no covert or unverified WhatsApp lookup.
 if(p.choice==='same')return p.number===r.phone?.number&&validPhone(r,now)&&p.selfDeclaredAvailable===true;
 return p.number!==r.phone?.number&&p.selfDeclaredAvailable===true&&p.secondNumberSmsVerified===true&&time(p.verifiedAt,now);
}
function validBusiness(r,now){
 const b=r.business;
 if(!recorded(b,r,now)||!clean(b.name,2,120)||!types.valid(b.category,b.businessType)||!PROVINCES.includes(b.province)||!['company','individual'].includes(b.legalType)||b.termsAccepted!==true||b.locationPublicationConsent!==true)return false;
 if(b.legalType==='company')return clean(b.companyName,2,160)&&clean(b.registrationNumber,2,50);
 return !b.companyName&&!b.registrationNumber;
}
function validLegal(r,now){
 const p=r.evidence?.legal,kind=r.business?.legalType==='company'?'company_registration':p?.kind;
 return ['company_registration','id','passport'].includes(kind)&&
  (r.business?.legalType==='company'?kind==='company_registration':['id','passport'].includes(kind))&&privateAsset(p,r,now,kind);
}
function validLocation(r,now){
 const p=r.location;
 if(p?.source==='address_only')return r.status==='approved'&&r.approval?.checks?.location===true&&recorded(p,r,now)&&p.countryCode==='ZA'&&p.province===r.business?.province&&PROVINCES.includes(p.province)&&
  clean(p.address,5,250)&&clean(p.area,2,100)&&clean(p.city,2,100)&&p.latitude===null&&p.longitude===null&&p.accuracyM===null&&p.capturedAt===null&&p.geographyChecked===false&&p.addressConfirmed===true&&p.mapPublicationPending===true&&p.reviewMethod==='independent_admin_address'&&id(p.receiptId);
 if(p?.source==='manual')return recorded(p,r,now)&&p.countryCode==='ZA'&&p.province===r.business?.province&&PROVINCES.includes(p.province)&&
  clean(p.address,5,250)&&clean(p.area,2,100)&&clean(p.city,2,100)&&within(p.latitude,-35,-22)&&within(p.longitude,16,33)&&
  p.accuracyM===null&&p.capturedAt===null&&typeof p.onSiteDeclared==='boolean'&&p.geographyChecked===true&&p.reviewMethod==='independent_admin'&&id(p.receiptId);
 // Browser GPS is a signal, not proof of presence. A trusted gateway must
 // validate the country/province and issue a receipt at capture time.
 return recorded(p,r,now)&&p.countryCode==='ZA'&&p.province===r.business?.province&&
  clean(p.address,5,250)&&clean(p.area,2,100)&&clean(p.city,2,100)&&
  within(p.latitude,-90,90)&&within(p.longitude,-180,180)&&
  !(p.latitude===0&&p.longitude===0)&&within(p.accuracyM,0.01,100)&&
  time(p.capturedAt,now)&&p.recordedAt>=p.capturedAt&&p.recordedAt-p.capturedAt<=10*60*1000&&
  p.onSiteDeclared===true&&p.geographyChecked===true&&id(p.receiptId);
}
function validClaim(r,now){
 const p=r.claim;
 if(r.location?.source==='address_only')return r.status==='approved'&&r.approval?.checks?.noDuplicateBusiness===true&&r.approval?.checks?.claimOwnership===true&&recorded(p,r,now)&&p.kind==='new'&&p.placeId===null&&p.provider==='overture_maps'&&p.locationReceiptId===r.location.receiptId&&p.directorySearchCompleted===false&&p.serverLookupVerified===false&&p.addressOnlyReview===true&&p.duplicateReviewRequired===true&&p.ownerAuthorityDeclared===true;
 if(!recorded(p,r,now)||p.directorySearchCompleted!==true||p.provider!=='overture_maps'||p.locationReceiptId!==r.location?.receiptId)return false;
 if(p.kind==='new')return p.placeId===null&&p.duplicateReviewRequired===true;
 // Far-away/ambiguous matches remain manual review, not auto-approved.
 return p.kind==='existing'&&placeId(p.placeId)&&p.serverLookupVerified===true&&
  within(p.distanceM,0,100000)&&p.ownerAuthorityDeclared===true&&
  (p.distanceM<=250||p.manualLocationReviewRequired===true);
}
function validServices(r,now){
 const p=r.services;
 if(p?.selectionSource==='teyza_plan_selection'){
  if(!recorded(p,r,now)||!Array.isArray(p.names)||p.names.length!==0||!validPlan(r,now))return false;
  const expected=['teyza:listing',...(r.plan.sellingInterest?['teyza:selling']:[]),...(r.plan.advertisingInterest?['teyza:advertising']:[])];
  return Array.isArray(r.plan.requestedServices)&&JSON.stringify(r.plan.requestedServices)===JSON.stringify(expected);
 }
 return recorded(p,r,now)&&Array.isArray(p.names)&&p.names.length>=1&&p.names.length<=20&&p.names.every(v=>clean(v,2,80))&&
 new Set(p.names.map(v=>v.trim().toLowerCase())).size===p.names.length;
}
function validPlan(r,now){
 const p=r.plan;
 return recorded(p,r,now)&&p.listingRequired===true&&p.listingMonthlyCents===PRICES.listingMonthly&&p.currency==='ZAR'&&
 typeof p.sellingInterest==='boolean'&&typeof p.advertisingInterest==='boolean'&&
 p.sellingMonthlyCents===PRICES.sellingMonthly&&p.advertisingSevenDaysCents===PRICES.advertisingSevenDays&&
 ['voucher','request_voucher','card'].includes(p.mode);
}
function validVoucher(r,now){
 const p=r.voucher;
 return recorded(p,r,now)&&p.serverVerified===true&&p.status==='reserved'&&
 id(p.reservationId)&&p.months===12&&p.valueCents===118800&&p.currency==='ZAR'&&
 Number.isSafeInteger(p.expiresAt)&&p.expiresAt>now;
}
function validCard(r,now){
 const p=r.card;
 return recorded(p,r,now)&&p.provider==='paystack'&&p.environment==='live'&&
 p.serverVerified===true&&p.status==='card_verified'&&p.currency==='ZAR'&&
 p.verificationCents===1000&&p.monthlyCents===9900&&p.termsVersion===TERMS&&
 p.refundStatus==='processed'&&p.recurringAfterApproval===true&&p.reusable===true&&
 id(p.verificationReference)&&id(p.privateAuthorizationRef)&&time(p.consentAt,now)&&
 time(p.verifiedAt,now)&&p.verifiedAt>=p.consentAt&&time(p.refundProcessedAt,now)&&
 p.refundProcessedAt>=p.verifiedAt;
}
function readiness(r,now=Date.now()){
 requireThat(id(r?.id)&&id(r?.ownerId)&&Number.isSafeInteger(r.evidenceRevision)&&r.evidenceRevision>=1,'Invalid registration record');
 const base=validPlan(r,now);
 // A reserved/disputed voucher must never silently fall back to card billing.
 const voucherPath=r.plan?.mode==='voucher';
 const cardPath=r.plan?.mode==='card';
 const voucherConflict=r.voucher!=null;
 const checks={
  account:validAccount(r,now),phone:validPhone(r,now),whatsapp:validWhatsApp(r,now),
  business:validBusiness(r,now),
  selfie:privateAsset(r.evidence?.selfie,r,now,'selfie')&&typeof r.evidence.selfie.profilePublicationConsent==='boolean',
  shopFront:privateAsset(r.evidence?.shopFront,r,now,'shop_front')&&typeof r.evidence.shopFront.publicationConsent==='boolean',
  legal:validLegal(r,now),location:validLocation(r,now),claim:validClaim(r,now),
  services:validServices(r,now),plan:base,
  billing:base&&(voucherPath?validVoucher(r,now)&&r.card==null:cardPath&&!voucherConflict&&validCard(r,now))
 };
 const missing=Object.keys(checks).filter(k=>checks[k]!==true);
 return {checks,missing,ready:missing.length===0,
  waitingForVoucher:base&&r.plan.mode==='request_voucher',
  claimReviewRequired:true};
}
function ownerAuthorized(r,actor){
 requireThat(actor?.kind==='owner'&&actor.ownerId===r.ownerId&&actor.sessionVerified===true&&actor.disabled===false,'Sign in to your own business account.',403);
}
function adminAuthorized(r,actor){
 requireThat(actor?.kind==='staff'&&actor.role==='admin'&&actor.scope==='full'&&actor.sessionVerified===true&&actor.disabled===false&&id(actor.staffId)&&actor.ownerId!==r.ownerId,'Independent administrator approval required.',403);
}
function exactRevision(r,expected){
 requireThat(Number.isSafeInteger(expected)&&r.revision===expected,'Application changed. Refresh before continuing.');
}
function submit(r,actor,expected,now=Date.now()){
 ownerAuthorized(r,actor);exactRevision(r,expected);
 requireThat(['draft','needs_correction'].includes(r.status),'Application is not editable.');
 const ready=readiness(r,now);requireThat(ready.ready,'Complete registration: '+ready.missing.join(', '));
 return {...r,status:'pending_review',revision:r.revision+1,submittedAt:now,submittedEvidenceRevision:r.evidenceRevision,approval:null};
}
const REVIEW_CHECKS=Object.freeze(['ownerIdentity','phone','selfie','shopFront','legalDocument','location','claimOwnership','noDuplicateBusiness','billing']);
function decide(r,actor,{expected,decision,checks={},reason=''},now=Date.now()){
 adminAuthorized(r,actor);exactRevision(r,expected);
 requireThat(r.status==='pending_review'&&r.submittedEvidenceRevision===r.evidenceRevision,'Application is not pending review.');
 requireThat(['approve','needs_correction','reject'].includes(decision),'Invalid review decision.',422);
 if(decision!=='approve'){
  requireThat(clean(reason,3,500),'Enter a clear review reason.',422);
  return {record:{...r,status:decision==='reject'?'rejected':decision,revision:r.revision+1,review:{staffId:actor.staffId,decision,at:now,reason}},events:[]};
 }
 const ready=readiness(r,now);requireThat(ready.ready,'Registration no longer satisfies the approval requirements: '+ready.missing.join(', '));
 requireThat(REVIEW_CHECKS.every(k=>checks[k]===true),'Complete all independent Admin review checks.');
 // A transaction must claim the unique directory ID / duplicate identity,
 // consume the reserved voucher once, persist the approval and enqueue the
 // idempotent outbox events together. Never send or charge in this function.
 const approval={staffId:actor.staffId,at:now,evidenceRevision:r.evidenceRevision,checks:Object.fromEntries(REVIEW_CHECKS.map(k=>[k,true]))};
 const record={...r,status:'approved',revision:r.revision+1,approval};
 const key=(kind)=>'registration:'+r.id+':'+record.revision+':'+kind;
 const events=[{key:key('listing'),kind:'activate_listing_after_approval',businessId:r.id,mode:r.plan.mode},
  {key:key('welcome-email'),kind:'welcome_email',businessId:r.id}];
 if(r.whatsapp.choice!=='none'&&r.whatsapp.serviceConsent===true)
  events.push({key:key('welcome-whatsapp'),kind:'welcome_whatsapp',businessId:r.id});
 return {record,events};
}
function publicListing(r,entitlement,assets={},now=Date.now()){
 // Approval alone is not paid entitlement. Read the current entitlement
 // from the server; paid access and credit dates must be reconciled.
 if(r.status!=='approved'||r.approval?.evidenceRevision!==r.evidenceRevision||
  entitlement?.ownerId!==r.ownerId||entitlement?.businessId!==r.id||
  entitlement?.active!==true||entitlement?.plan!=='listing'||entitlement?.source!==r.plan?.mode||
  !time(entitlement.startsAt,now)||!Number.isSafeInteger(entitlement.endsAt)||entitlement.endsAt<=now||
  r.business?.locationPublicationConsent!==true||r.location?.mapPublicationPending===true)return null;
 const safeAsset=p=>p?.businessId===r.id&&p?.revision===r.evidenceRevision&&p?.approved===true&&p?.publicDerivative===true&&id(p.publicId)?p.publicId:null;
 return {id:r.id,name:r.business.name,category:r.business.category,businessType:r.business.businessType,
  province:r.business.province,area:r.location.area,city:r.location.city,address:r.location.address,
  latitude:r.location.latitude,longitude:r.location.longitude,services:r.services.names.map(v=>v.trim()),
  teyzaVerified:true,directoryPlaceId:r.claim.kind==='existing'?r.claim.placeId:null,
  storefrontImageId:r.evidence.shopFront.publicationConsent===true?safeAsset(assets.shopFront):null,
  ownerProfileImageId:r.evidence.selfie.profilePublicationConsent===true?safeAsset(assets.ownerProfile):null};
}

// Server-only projection. All completion values are derived from trusted evidence,
// not from the browser's step number, checkboxes, redirects or local storage.
function wizardProgress(r,actor,now=Date.now()){
 ownerAuthorized(r,actor);
 const ready=readiness(r,now),editable=['draft','needs_correction'].includes(r.status);
 let prefix=true;
 const steps=WIZARD.map(({id,title,keys})=>{
  const evidenceComplete=keys.every(k=>ready.checks[k]===true);
  const accessible=editable&&prefix;
  const complete=prefix&&evidenceComplete;
  prefix=prefix&&evidenceComplete;
  return {id,title,complete,accessible};
 });
 const first=steps.findIndex(s=>!s.complete);
 return {schema:1,revision:r.revision,status:r.status,
  steps,currentStep:first===-1?'review':steps[first].id,
  canFinish:editable&&ready.ready&&first===-1,
  waitingForVoucher:ready.waitingForVoucher,
  loginProvider:ready.checks.account?r.account.provider:null};
}
// Call inside the adapter's locked transaction BEFORE each evidence mutation,
// upload receipt, OTP send or membership/card action. Editing an earlier step
// requires an explicit correction transaction that invalidates dependants.
function authorizeStepWrite(r,actor,{step,expected},now=Date.now()){
 exactRevision(r,expected);
 const progress=wizardProgress(r,actor,now);
 requireThat(['draft','needs_correction'].includes(r.status),'Application is not editable.');
 requireThat(WIZARD.some(x=>x.id===step)&&progress.currentStep===step,'Complete the previous steps first.');
 return progress;
}
function verifiedProvider(r){
 requireThat(r.account&&Object.hasOwn(PROVIDERS,r.account.provider),'Registration sign-in provider unavailable.');
 return r.account.provider;
}
function handoff(r,actor,now=Date.now()){
 ownerAuthorized(r,actor);
 requireThat(['pending_review','approved'].includes(r.status)&&time(r.submittedAt,now)&&r.submittedEvidenceRevision===r.evidenceRevision,'Registration has not been submitted.');
 const provider=verifiedProvider(r);
 return {submitted:true,status:r.status,provider,providerLabel:PROVIDERS[provider],
  loginUrl:'teyza://open/business-registration/login?provider='+provider,
  downloads:{...APP_LINKS},title:r.status==='pending_review'?'Waiting for approval':'Business approved'};
}
// A mobile adapter must derive the actor and the stable provider subject from
// verified provider tokens and the account-link table. A URL hint is not proof.
function ownerLoginStatus(r,actor,now=Date.now()){
 ownerAuthorized(r,actor);
 requireThat(validAccount(r,now),'Verified registration identity unavailable.',403);
 const provider=verifiedProvider(r);
 requireThat(actor.provider===provider&&actor.providerSubject===r.account.subject,'Sign in with the same account you registered with.',403);
 const submitted=['pending_review','approved'].includes(r.status)&&r.submittedEvidenceRevision===r.evidenceRevision&&time(r.submittedAt,now);
 const approved=submitted&&r.status==='approved'&&r.approval?.evidenceRevision===r.evidenceRevision;
 const pending=submitted&&r.status==='pending_review';
 const title=approved?'Business approved':pending?'Waiting for approval':r.status==='needs_correction'?'Registration needs correction':r.status==='rejected'?'Application not approved':'Complete your website registration';
 return {status:approved?'approved':pending?'pending_review':r.status==='approved'?'account_review':r.status,title,
  provider,registrationUrl:'https://teyza.co.za/business-register.html',
  businessWorkspaceEligible:approved,requiresCurrentListingEntitlement:true,
  sellingEnabled:false,advertisingEnabled:false};
}
function welcomeMessage(r){
 requireThat(r.status==='approved'&&r.approval?.evidenceRevision===r.evidenceRevision,'Welcome is sent only after independent approval.');
 const provider=PROVIDERS[verifiedProvider(r)];
 return {subject:'Welcome to Teyza — your business has been approved',body:[
  'Welcome to Teyza!',
  'Congratulations! Your business has been verified and approved by Teyza.',
  'Download the Teyza App:',
  'iPhone / iOS: '+APP_LINKS.ios,
  'Android / Google Play: '+APP_LINKS.android,
  'Open Teyza and sign in with the same '+provider+' account you used during registration.',
  'Open your business profile, update your products or services and explore ways to attract local customers.',
  'Your listing becomes discoverable when its membership is active. Selling and advertising require separate activation.',
  'TEYZA — Connecting local businesses with local customers.'
 ].join('\n\n')};
}
module.exports={PRICES,TERMS,PROVINCES,REVIEW_CHECKS,PROVIDERS,APP_LINKS,WIZARD,readiness,wizardProgress,authorizeStepWrite,handoff,ownerLoginStatus,welcomeMessage,submit,decide,publicListing};
