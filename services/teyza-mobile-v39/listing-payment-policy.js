'use strict';
// Provider-neutral, server-side listing contract. Not an executable payment
// endpoint. A later isolated gateway adapter must use atomic leases, verified
// Paystack responses, and independently approved production activation.
// Never use for R99 selling membership, advertising or physical-goods orders.
const crypto=require('node:crypto'),Credit=require('./listing-credit');
const PLAN=Credit.PLAN,VERIFY=1000,MONTHLY=Credit.MONTHLY,CURRENCY='ZAR';
const TERMS='enhanced-listing-card-verification-v1-20261203';
const PURPOSE={verify:'enhanced_listing_card_verification',monthly:'enhanced_listing_monthly'};
const assert=(ok,msg)=>{if(!ok)throw Object.assign(Error(msg),{status:409});};
const validTime=v=>Number.isSafeInteger(v)&&v>0;
// Paystack paid_at can have second precision. Match the exact unique reference,
// identity, purpose and amount, and permit only its enclosing request second.
const providerSecond=v=>Math.floor(v/1000)*1000;
const validRef=v=>typeof v==='string'&&/^TZL-[a-f0-9]{32}$/.test(v);
const validEnv=v=>v==='test'||v==='live';
const validEmail=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const sameEmail=(a,b)=>validEmail(a)&&validEmail(b)&&a.toLowerCase()===b.toLowerCase();
const authCode=v=>typeof v==='string'&&/^AUTH_[A-Za-z0-9_-]{5,100}$/.test(v);
const customerCode=v=>typeof v==='string'&&/^CUS_[A-Za-z0-9_-]{5,100}$/.test(v);
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const ref=(uid,kind,identity,nonce)=>'TZL-'+sha(JSON.stringify([uid,kind,identity,nonce])).slice(0,32);
const identity=a=>sha(JSON.stringify([a?.uid,a?.shopName,a?.address,a?.category].map(v=>String(v||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '))));
function consentAccepted(c){
 return c?.accepted===true&&c.termsVersion===TERMS&&c.planId===PLAN&&c.verificationCents===VERIFY&&
  c.monthlyCents===MONTHLY&&c.currency===CURRENCY&&c.refundVerification===true&&
  c.recurringAfterApproval===true&&c.cancelFutureCharges===true;
}
function owner(uid,a){return typeof uid==='string'&&uid.length>0&&a?.uid===uid&&typeof a.shopName==='string'&&!!a.shopName.trim()&&typeof a.address==='string'&&!!a.address.trim()&&a.deletionPending!==true;}
function voucher(uid,a,now){
 const state=Credit.state(uid,a,now);
 return state&&['pending_verification','active','paused'].includes(state.status);
}
function noVoucher(uid,a,now){
 // A malformed or disputed claim must be reviewed, not converted silently to a charge.
 return !a?.businessListingCredit&&!a?.nbcRegistrationInviteId&&!voucher(uid,a,now);
}
function paymentMode({uid,account,now,requiredForNew=false}){
 if(!owner(uid,account))return 'account_review';
 if(voucher(uid,account,now))return 'invitation_credit';
 if(account.businessListingCredit||account.nbcRegistrationInviteId)return 'invitation_review';
 // This flag is a server-supplied, persisted enrollment decision; never read
 // it from request data. Existing free/basic businesses are grandfathered.
 return requiredForNew===true?'card_verification_required':'existing_basic';
}
function createCardIntent({uid,account,user,consent,environment,now,nonce,requiredForNew,previous=null}){
 assert(owner(uid,account)&&account.approvalStatus==='pending','Use a pending owner application.');
 assert(paymentMode({uid,account,now,requiredForNew})==='card_verification_required'&&noVoucher(uid,account,now),'A voucher or existing basic account must not be charged.');
 assert(user?.uid===uid&&user.disabled!==true&&user.emailVerified===true&&validEmail(user.email),'Verify the account email first.');
 assert(consentAccepted(consent),'Explicit card verification, refund and recurring billing consent is required.');
 assert(validEnv(environment)&&validTime(now)&&typeof nonce==='string'&&/^[a-f0-9]{32,64}$/.test(nonce),'Invalid server payment context.');
 // A prior pending/unknown/confirmed intent cannot be replaced blindly.
 assert(!previous,'Review the previous card request before starting another.');
 const businessIdentity=identity(account),reference=ref(uid,'verify',businessIdentity,nonce);
 const record={uid,businessIdentity,planId:PLAN,termsVersion:TERMS,environment,reference,email:user.email.toLowerCase(),
  consentAt:now,status:'verification_pending',verificationCents:VERIFY,monthlyCents:MONTHLY,currency:CURRENCY,refundVerification:true,recurringAfterApproval:true};
 return {record,request:{reference,email:record.email,amount:VERIFY,currency:CURRENCY,channels:['card'],
  metadata:{purpose:PURPOSE.verify,ownerUid:uid,planId:PLAN}}};
}
function verifiedCharge(record,tx,{reference,amount,purpose,now}){
 // tx MUST come from server-to-server Paystack transaction verification,
 // never a redirect, webhook body alone, client or Admin supplied value.
 const paidAt=Date.parse(tx?.paid_at||'');
 assert(tx?.status==='success'&&tx.reference===reference&&tx.domain===record.environment&&tx.amount===amount&&tx.currency===CURRENCY&&tx.channel==='card','Provider transaction does not match the listing request.');
 assert(sameEmail(tx.customer?.email,record.email)&&customerCode(tx.customer?.customer_code),'Transaction customer does not match the verified account.');
 assert(tx.metadata?.purpose===purpose&&tx.metadata?.ownerUid===record.uid&&tx.metadata?.planId===PLAN,'Transaction metadata does not match listing purpose.');
 assert(validTime(paidAt)&&paidAt<=now,'Provider payment time is invalid.');
 return paidAt;
}
function acceptCardVerification({record,transaction,now}){
 assert(record?.status==='verification_pending'&&validRef(record.reference)&&validTime(record.consentAt),'Card verification is not awaiting confirmation.');
 const paidAt=verifiedCharge(record,transaction,{reference:record.reference,amount:VERIFY,purpose:PURPOSE.verify,now});
 const a=transaction.authorization;
 assert(paidAt>=providerSecond(record.consentAt)&&a?.reusable===true&&a.channel==='card'&&authCode(a.authorization_code),'A reusable, verified card authorization is required.');
 // These provider credentials belong only in a server-only collection.
 return {...record,status:'card_verified',verifiedAt:paidAt,email:transaction.customer.email,authorizationCode:a.authorization_code,
  customerCode:transaction.customer.customer_code,refundStatus:'required',refundReference:'TZLR-'+sha(record.reference).slice(0,32)};
}
function refundRequest(record){
 assert(record?.status==='card_verified'&&record.refundStatus==='required'&&validRef(record.reference),'No verified card fee to refund.');
 return {transaction:record.reference,amount:VERIFY,currency:CURRENCY,reference:record.refundReference};
}
function acceptRefund(record,verified){
 // Adapter must retrieve the actual refund from Paystack, match the original
 // transaction, amount, currency, and deterministic refund reference.
 assert(record?.status==='card_verified'&&record.refundStatus==='required'&&verified?.status==='processed'&&
  verified.reference===record.refundReference&&verified.transactionReference===record.reference&&verified.amount===VERIFY&&verified.currency===CURRENCY,'Refund is not yet confirmed.');
 return {...record,refundStatus:'processed'};
}
function monthlyDue({uid,account,record,approval,now}){
 if(!owner(uid,account)||!noVoucher(uid,account,now)||account.approvalStatus!=='approved'||record?.uid!==uid||
  record.businessIdentity!==identity(account)||record.planId!==PLAN||record.termsVersion!==TERMS||
  record.verificationCents!==VERIFY||record.monthlyCents!==MONTHLY||record.currency!==CURRENCY||record.recurringAfterApproval!==true||
  record.refundStatus!=='processed'||record.cancelledAt||!authCode(record.authorizationCode)||!validEmail(record.email)||
  !validTime(record.verifiedAt)||!validTime(approval?.reviewedAt)||approval.sellerUid!==uid||approval.status!=='approved'||
  approval.reviewedAt<record.verifiedAt||approval.reviewedAt>now||providerSecond(record.consentAt)>record.verifiedAt)return false;
 if(record.status==='card_verified')return true;
 return record.status==='active'&&validTime(record.paidThrough)&&now>=record.paidThrough;
}
function prepareMonthly({uid,account,record,approval,now}){
 assert(monthlyDue({uid,account,record,approval,now}),'Monthly listing billing is not authorised or due.');
 const dueAt=record.status==='active'?record.paidThrough:approval.reviewedAt;
 const reference=ref(uid,'monthly',record.businessIdentity,dueAt);
 // The adapter must commit this lease in a transaction BEFORE contacting
 // Paystack; never retry a pending/uncertain request as a fresh charge.
 return {record:{...record,status:'monthly_pending',monthlyReference:reference,monthlyDueAt:dueAt,monthlyRequestedAt:now},
  request:{reference,amount:MONTHLY,currency:CURRENCY,email:record.email,authorization_code:record.authorizationCode,
   metadata:{purpose:PURPOSE.monthly,ownerUid:uid,planId:PLAN}}};
}
function acceptMonthly({uid,account,record,transaction,now}){
 assert(owner(uid,account)&&account.approvalStatus==='approved'&&noVoucher(uid,account,now)&&record?.uid===uid&&record.businessIdentity===identity(account)&&
  record.status==='monthly_pending'&&validRef(record.monthlyReference)&&!record.cancelledAt,'Pending listing payment no longer matches an approved business.');
 const paidAt=verifiedCharge(record,transaction,{reference:record.monthlyReference,amount:MONTHLY,purpose:PURPOSE.monthly,now});
 assert(paidAt>=providerSecond(record.monthlyDueAt)&&paidAt>=providerSecond(record.monthlyRequestedAt)&&transaction.customer.customer_code===record.customerCode,'Monthly payment proof does not match the approved billing period.');
 const paidThrough=Credit.endAt(paidAt,1);
 assert(validTime(paidThrough)&&paidThrough>paidAt,'Invalid paid listing period.');
 return {...record,status:'active',lastPaidAt:paidAt,paidThrough,lastPaidReference:record.monthlyReference,monthlyReference:null,monthlyRequestedAt:null,monthlyDueAt:null};
}
function cancel(record,now){
 assert(record&&validTime(now),'Invalid cancellation.');
 return {...record,cancelledAt:now};
}
function publicState(uid,account,record,now){
 if(!owner(uid,account)||record?.uid!==uid||record.businessIdentity!==identity(account)||record.planId!==PLAN)return null;
 const active=account.approvalStatus==='approved'&&!voucher(uid,account,now)&&validTime(record.paidThrough)&&now<record.paidThrough&&validTime(record.lastPaidAt);
 return {planId:PLAN,monthlyCents:MONTHLY,verificationCents:VERIFY,status:record.cancelledAt?'cancelled':record.status,
  active,paidThrough:active?record.paidThrough:null,refundStatus:record.refundStatus||null};
}
module.exports={PLAN,VERIFY,MONTHLY,CURRENCY,TERMS,PURPOSE,consentAccepted,paymentMode,createCardIntent,acceptCardVerification,refundRequest,acceptRefund,monthlyDue,prepareMonthly,acceptMonthly,cancel,publicState};
