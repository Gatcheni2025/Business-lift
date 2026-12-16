// Public-mode evidence transport; no invitation or synthetic route.
import {checkedDraft,checkedSearch} from './registration-real-evidence.mjs';
import {noticeVersion,mountRealEntry} from './registration-real-entry.mjs';
const PREFIX='/api/registration/v1/public-evidence';
export function createPublicEvidenceApi({session,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 let entryUntil=0,evidenceUntil=0,entryUid=null,evidenceUid=null;
 async function call(action,body,upload){
  const user=session?.(),uid=user?.uid;if(!uid)throw Error('Sign in again.');
  const token=await user.getIdToken();if(session()?.uid!==uid)throw Error('Session changed.');
  const read=['entry-readiness','readiness'].includes(action);
  const headers={Authorization:'Bearer '+token,Accept:'application/json'};
  const init={method:read?'GET':'POST',credentials:'omit',cache:'no-store',redirect:'error',headers};
  if(upload){
   const {file,slot,kind,consent}=upload;
   if(!file||!['image/jpeg','image/png'].includes(file.type)||!Number.isSafeInteger(file.size)||file.size<1||file.size>10*1024*1024||!['selfie','frontage','legal'].includes(slot)||consent!==true)throw Error('Choose a valid image and confirm consent.');
   Object.assign(headers,{'Content-Type':file.type,'X-Teyza-Evidence-Slot':slot,'X-Teyza-Evidence-Kind':kind,'X-Teyza-Evidence-Consent':'true'});init.body=file;
  }else if(!read){headers['Content-Type']='application/json';init.body=JSON.stringify(body||{});}
  const response=await fetchImpl(PREFIX+'/'+action,init);
  if(session()?.uid!==uid||!response.ok)throw Error('Secure verification unavailable.');
  return response.json();
 }
 async function readiness(entry){
  if(entry){entryUntil=0;entryUid=null;}else{evidenceUntil=0;evidenceUid=null;}
  const uid=session()?.uid,r=await call(entry?'entry-readiness':'readiness');
  if(!uid||session()?.uid!==uid||r?.schema!==1||r.enabled!==true||r.syntheticOnly!==false||r.publicRegistrationEnabled!==false||
   !Number.isSafeInteger(r.expiresAt)||r.expiresAt<=clock()||(entry&&(r.noticeVersion!==noticeVersion||r.retentionDays!==7)))throw Error('Secure verification unavailable.');
  if(entry){entryUntil=r.expiresAt;entryUid=uid;}else{evidenceUntil=r.expiresAt;evidenceUid=uid;}return true;
 }
 async function entry(action,body){
  if(!entryUid||session()?.uid!==entryUid)throw Error('Sign in again.');
  if(clock()>=entryUntil)await readiness(true);
  const r=await call(action,body);
  if(r?.businessApproved!==false)throw Error('Unexpected verification result.');
  if(action==='entry-withdraw'){if(r.withdrawn!==true)throw Error('Withdrawal not confirmed.');entryUntil=evidenceUntil=0;return r;}
  if(r.schema!==1||r.publicRegistrationEnabled!==false||!['not_attested','awaiting_review','capture_permitted','context_changed'].includes(r.state))throw Error('Unexpected declaration status.');
  return r;
 }
 async function verified(action,body,upload){
  if(!evidenceUid||session()?.uid!==evidenceUid)throw Error('Sign in again.');
  if(clock()>=evidenceUntil)await readiness(false);
  return call(action,body,upload);
 }
 function membership(r){
  if(r?.schema!==1||!['choose_membership','voucher_reserved','card_selected','needs_support'].includes(r.state)||r.listingMonthlyCents!==9900||r.verificationCents!==1000||r.voucherValueCents!==118800||r.voucherMonths!==12||r.currency!=='ZAR'||r.businessApproved!==false||r.membershipActive!==false||typeof r.paymentsEnabled!=='boolean'||typeof r.finalSubmissionEnabled!=='boolean'||r.paymentsEnabled!==r.finalSubmissionEnabled)throw Error('Membership status unavailable.');
  if(r.welcomeReference!=null&&(typeof r.welcomeReference!=='string'||!/^TZ-WELCOME-[a-f0-9]{32}$/.test(r.welcomeReference)||!['choose_membership','voucher_reserved'].includes(r.state)))throw Error('Welcome voucher unavailable.');
  return r;
 }
 function final(r){
  if(r?.schema!==1||!['not_submitted','pending_review','needs_correction','rejected','withdrawn','approved','verification_expired'].includes(r.state)||!Number.isSafeInteger(r.revision)||r.businessApproved!==(r.state==='approved')||typeof r.membershipActive!=='boolean'||(r.membershipActive&&!r.businessApproved))throw Error('Final application status unavailable.');
  return r;
 }
 function card(r){
  if(r?.schema!==1||!['initializing','checkout','refund_required','verification_refunded','refunded_card_not_eligible'].includes(r.state)||r.verificationCents!==1000||r.monthlyCents!==9900||r.currency!=='ZAR'||r.businessApproved!==false||r.membershipActive!==false||
   (r.checkoutUrl!==undefined&&(r.state!=='checkout'||!/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]+$/.test(r.checkoutUrl))))throw Error('Payment status unavailable.');
  return r;
 }
 function review(r){
  if(!r||!['draft','pending_review','evidence_accepted','needs_correction','rejected','context_changed'].includes(r.state)||!Number.isSafeInteger(r.revision)||r.revision<0||r.businessApproved!==false)throw Error('Review not confirmed.');
  return r;
 }
 function billing(x){
  if(x?.schema!==1||!['voucher','card'].includes(x.mode)||x.monthlyCents!==9900||x.currency!=='ZAR'||typeof x.active!=='boolean'||typeof x.automaticRenewal!=='boolean'||typeof x.chargeInProgress!=='boolean'||(x.mode==='voucher'&&x.automaticRenewal)||
    ![x.paidUntil,x.nextChargeAt].every(n=>n===null||Number.isSafeInteger(n))||(x.authorizationUrl!==null&&(typeof x.authorizationUrl!=='string'||!/^https:\/\/checkout\.paystack\.com\/resume\/[A-Za-z0-9_-]+$/.test(x.authorizationUrl))))throw Error('Listing billing status unavailable.');
  return x;
 }
 async function startCard(tier){
  if(!['listing','plus'].includes(tier))throw Error('Unknown tier');
  const {ticket}=await call('membership-choose',{setupCard:true});
  if(!/^[a-f0-9]{64}$/.test(ticket))throw Error('No active card setup');
  window.location.replace('/membership/card#'+tier+'.'+ticket);
 }
 return {startCard,manageMembership:async membershipAction=>final(await call('billing-cancel',{membershipAction,confirm:true})),billingStatus:async()=>billing(await call('billing-status',{})),cancelBilling:async()=>billing(await call('billing-cancel',{confirm:true})),finalStatus:async()=>final(await call('final-status',{})),entry:{readiness:()=>readiness(true),status:()=>entry('entry-status',{}),save:(details,genuine,consent)=>entry('entry-save',{details,noticeVersion,genuine,consent}),withdraw:()=>entry('entry-withdraw',{confirm:true})},
 evidence:{startCard,manualLocation:true,finalApprovalOnly:true,readiness:()=>readiness(false),status:async()=>checkedDraft(await verified('status',{})),upload:async(file,slot,kind,consent)=>checkedDraft(await verified('upload',null,{file,slot,kind,consent})),
 search:async location=>checkedSearch(await verified('search',{location})),saveClaim:async(searchId,kind,placeId,ownerAuthorityDeclared)=>checkedDraft(await verified('claim',{searchId,kind,placeId,ownerAuthorityDeclared})),
 reviewStatus:async()=>review(await verified('review-status',{})),submit:async()=>review(await verified('submit',{confirm:true})),
 finalStatus:async()=>final(await call('final-status',{})),finalSubmit:async(reviewRevision,services,aboutBusiness)=>final(await verified('final-submit',{reviewRevision,services,termsVersion:'public-final-v1',confirm:true,...(aboutBusiness===undefined?{}:{aboutBusiness})})),
 cardStatus:async()=>card(await call('card-status',{})),cardStart:async()=>card(await verified('card-start',{termsVersion:'enhanced-listing-card-verification-v1-20261203',refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true})),
 savePlan:async mode=>{
  const x=await verified('membership-choose',{mode,reference:null,termsVersion:'za-membership-59-v1',confirm:true});
  if(x?.tier!==mode||x.registrationCents!==0)throw Error('Plan selection unavailable');
 },membershipStatus:async()=>membership(await verified('membership-status',{})),chooseMembership:async(mode,reference)=>membership(await verified('membership-choose',{mode,reference,termsVersion:'enhanced-listing-card-verification-v1-20261203',confirm:true})),
 withdraw:async()=>{const r=await verified('withdraw',{confirm:true});if(r?.withdrawn!==true||r.businessApproved!==false)throw Error('Withdrawal not confirmed.');entryUntil=evidenceUntil=0;return r;}}};
}
export async function mountPublicEvidence(root,{session,fetchImpl=globalThis.fetch,onStage=()=>{},onHandoff=()=>{}}={}){
 const a=createPublicEvidenceApi({session,fetchImpl});
 return mountRealEntry(root,{session,entryApi:a.entry,evidenceApi:a.evidence,publicMode:true,onStage,onHandoff});
}
