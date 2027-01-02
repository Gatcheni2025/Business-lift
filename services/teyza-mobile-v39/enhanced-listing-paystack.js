'use strict';
// Paid enhanced listing is NOT selling, ads, cash credit or shopper billing.
// All external mutations follow a durable Firestore lease. Unknown outcomes
// remain pending for reconciliation; no replacement payment is ever automatic.
const crypto=require('node:crypto'),D=require('./domain'),L=require('./listing-payment-policy'),C=require('./listing-credit'),Sign=require('./webhook-signature');
const ROOT='teyzaEnhancedListingBilling',REFS='teyzaEnhancedListingReferences',CONTROL='teyzaEnhancedListingControl/rollout';
const actions=new Set(['enhanced_listing_status','enhanced_listing_checkout','enhanced_listing_refresh','enhanced_listing_cancel']);
const PROD='business-lift-3c19c',MAX_PILOT=20,NATIONAL='national_v1',MINUTE=60000,SWEEP_BATCH=24,SWEEP_MAX=120,SWEEP_BUDGET_MS=330000,RETURN_URL=require('./public-base-url').publicUrl('/business-listing-pay.html?payment=return');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const identity=a=>sha(JSON.stringify([a?.uid,a?.shopName,a?.address,a?.category].map(v=>String(v||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '))));
const ms=v=>v instanceof Date?v.getTime():typeof v?.toMillis==='function'?v.toMillis():v;
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const reference=v=>typeof v==='string'&&/^TZL-[a-f0-9]{32}$/.test(v);
const stamp=v=>Number.isSafeInteger(v)&&v>0;
function checkoutUrl(v){try{const u=new URL(v);return u.origin==='https://checkout.paystack.com'&&!u.username&&!u.password&&/^\/[A-Za-z0-9_-]+$/.test(u.pathname)&&!u.search&&!u.hash;}catch{return false;}}
function rolloutReady(c,environment,now){
 return c?.enabled===true&&c.workerEnabled===true&&c.environment===environment&&c.termsVersion===L.TERMS&&c.catalogPublished===true&&c.termsPublished===true&&c.providerAccepted===true&&c.storePolicyReviewed===true&&stamp(c.enrollmentNotBefore)&&c.enrollmentNotBefore<=now;
}
function nationalMode(c){return c?.enrollmentMode===NATIONAL&&!Object.hasOwn(c,'allowedUids')&&!Object.hasOwn(c,'selfEnrollmentEnabled');}
function nationalReady(c,environment,now){return nationalMode(c)&&rolloutReady(c,environment,now);}
function enrolledNational(r,uid,environment){
 return r?.nationalEnrollment===true&&r.selfEnrollment===true&&r.uid===uid&&r.environment===environment&&r.planId===L.PLAN&&r.termsVersion===L.TERMS&&r.consentVersion===L.TERMS&&r.verificationCents===L.VERIFY&&r.monthlyCents===L.MONTHLY&&r.currency===L.CURRENCY&&r.refundVerification===true&&r.recurringAfterApproval===true&&stamp(r.consentAt)&&r.consent?.accepted===true&&r.consent?.refundVerification===true&&r.consent?.recurringAfterApproval===true&&r.consent?.cancelFutureCharges===true;
}
function scope(c,uid,environment,now,record=null){
 if(!id(uid)||!rolloutReady(c,environment,now))return false;
 if(c.enrollmentMode!==undefined)return nationalMode(c)&&enrolledNational(record,uid,environment)&&record.consentAt>=c.enrollmentNotBefore&&record.consentAt<=now;
 // The explicit legacy test/pilot mode remains bounded and fail-closed.
 return Array.isArray(c.allowedUids)&&c.allowedUids.length>0&&c.allowedUids.length<=MAX_PILOT&&new Set(c.allowedUids).size===c.allowedUids.length&&c.allowedUids.every(id)&&c.allowedUids.includes(uid);
}
function canSelfEnroll(c,uid,environment,now){
 if(c?.enrollmentMode!==undefined)return id(uid)&&nationalReady(c,environment,now);
 return c?.selfEnrollmentEnabled===true&&Array.isArray(c.allowedUids)&&!c.allowedUids.includes(uid)&&c.allowedUids.length<MAX_PILOT&&scope({...c,allowedUids:[...c.allowedUids,uid]},uid,environment,now);
}
// A single indexed due-time field keeps a nationwide inventory off the hot
// path. Pending/uncertain provider references remain reconcilable even after
// pause or cancellation. No scheduled replacement POST or second charge.
function nextSweepAt(r,now){
 if(!r||!stamp(now))return null;
 if(r.status==='verification_pending'||r.status==='monthly_pending'||(r.status==='card_verified'&&r.refundStatus==='required')){
  const since=r.status==='verification_pending'?r.consentAt:r.status==='monthly_pending'?r.monthlyRequestedAt:r.verifiedAt;
  const age=stamp(since)?Math.max(0,now-since):0;
  return now+(age>=86400000?24*60:age>=60*MINUTE?60:15)*MINUTE;
 }
 if(r.cancelledAt||r.reviewRequired===true)return null;
 if(r.status==='card_verified'&&r.refundStatus==='processed')return now+60*MINUTE; // review transaction expedites approved owners
 if(r.status==='active'&&stamp(r.paidThrough))return Math.max(now+15*MINUTE,r.paidThrough);
 return null;
}
// Once a real owner opted in, prevent premature approval from stranding the
// existing charge-after-approval contract. Cancellation returns to free/basic
// review; voucher holders never owe the verification fee or monthly charge.
function paidRegistrationApprovalReady(uid,account,r,now){
 if(!r||r.selfEnrollment!==true||r.cancelledAt||account?.businessListingCredit||account?.nbcRegistrationInviteId)return true;
 return r.uid===uid&&r.businessIdentity===identity(account)&&r.planId===L.PLAN&&r.termsVersion===L.TERMS&&
  ['card_verified','active'].includes(r.status)&&r.refundStatus==='processed'&&r.reviewRequired!==true&&
  r.recurringAfterApproval===true&&r.verificationCents===L.VERIFY&&r.monthlyCents===L.MONTHLY&&r.currency===L.CURRENCY&&
  typeof r.authorizationCode==='string'&&/^AUTH_[A-Za-z0-9_-]{5,100}$/.test(r.authorizationCode)&&stamp(r.verifiedAt)&&r.verifiedAt<=now;
}
function ownerEligible(user,uid){
 const c=user?.customClaims||{};
 return user?.uid===uid&&user.disabled!==true&&user.emailVerified===true&&typeof user.email==='string'&&!!user.email&&!c.teyzaAdmin&&!c.teyzaAcquisitionAdmin&&!c.teyzaNbcOnboarding&&!c.teyzaSupportAgent&&!c.teyzaPhoneBootstrap;
}
function reviewProof(uid,v,audit,setup){
 if(v?.ownerUid!==uid||v.status!=='approved'||!id(v.submissionId)||!id(v.reviewedBy)||v.reviewedBy===uid||!stamp(v.reviewedAt)||audit?.sellerUid!==uid||audit.submissionId!==v.submissionId||audit.status!=='approved'||audit.reviewedBy!==v.reviewedBy||!stamp(audit.reviewedAt)||Math.abs(audit.reviewedAt-v.reviewedAt)>60000||setup?.requiredVersion!==2||!stamp(setup.completedAt)||setup.moderationBlocked===true||setup.selfieSubmissionId!==v.submissionId)return null;
 return {sellerUid:uid,status:'approved',reviewedAt:audit.reviewedAt};
}
function paidState(uid,a,now){
 const e=a?.enhancedListingPaidEntitlement;
 if(!e||a.uid!==uid||a.approvalStatus!=='approved'||a.deletionPending===true||a.businessListingCredit||a.nbcRegistrationInviteId||e.ownerUid!==uid||e.planId!==L.PLAN||e.environment!=='live'||e.provider!=='paystack'||e.businessIdentity!==identity(a)||!reference(e.lastPaidReference)||!stamp(e.lastPaidAt)||e.lastPaidAt>now||e.paidThrough!==C.endAt(e.lastPaidAt,1)||now>=e.paidThrough)return null;
 return {active:true,planId:L.PLAN,monthlyCents:L.MONTHLY,startsAt:e.lastPaidAt,endsAt:e.paidThrough};
}
function publicEntitlement(uid,a,r,now){
 if(r.environment!=='live'||r.status!=='active'||!L.publicState(uid,a,r,now)?.active)return null;
 return {ownerUid:uid,planId:L.PLAN,provider:'paystack',environment:'live',businessIdentity:r.businessIdentity,lastPaidReference:r.lastPaidReference,lastPaidAt:r.lastPaidAt,paidThrough:r.paidThrough};
}
function createEnhancedListing({db,clock=Date.now,getSecret=()=>'',getSigningSecret=()=>'',getProjectId=()=>process.env.GCLOUD_PROJECT||process.env.GCP_PROJECT||'',getAuthUser=async()=>null,send=fetch,refresh=async()=>{},rate=async()=>{}}){
 const doc=p=>db.doc(p),read=async(p,tx)=>{const s=await(tx?tx.get(doc(p)):doc(p).get());return s.exists?s.data():null;};
 const txRun=fn=>db.runTransaction(fn);
 function environment(){
  const key=getSecret(),project=getProjectId();
  if(!/^sk_(test|live)_[A-Za-z0-9_]+$/.test(key||'')||!project)D.fail(503,'Enhanced listing payment is unavailable.');
  const mode=key.startsWith('sk_live_')?'live':'test';
  if((mode==='test'&&project===PROD)||(mode==='live'&&project!==PROD))D.fail(503,'Payment environment does not match the Firebase project.');
  return mode;
 }
 async function provider(p,method='GET',body){
  environment();const key=getSecret(),u=new URL(p,'https://api.paystack.co');
  if(u.origin!=='https://api.paystack.co')D.fail(503,'Unexpected payment provider.');
  let out;
  try{
   const res=await send(u.href,{method,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(20000)});
   out=await res.json();if(!res.ok||out?.status!==true||out.data==null)throw Error('Provider response');
  }catch{D.fail(503,'Payment provider confirmation unavailable. Review the original reference; do not repeat payment.');}
  return out.data;
 }
 async function verify(ref){
  if(!reference(ref))D.fail(409,'Original listing reference required.');
  const t=await provider('/transaction/verify/'+encodeURIComponent(ref));
  try{if(typeof t.metadata==='string')t.metadata=JSON.parse(t.metadata);}catch{D.fail(409,'Payment metadata unavailable.');}
  return t;
 }
 async function bundle(uid,tx){
  const [account,record,control,setup,verification,deletion]=await Promise.all(['teyzaSellerAccounts/'+uid,ROOT+'/'+uid,CONTROL,'teyzaSellerOnboarding/'+uid,'teyzaMobileVerification/'+uid,'teyzaAccountDeletionRequests/'+uid].map(p=>read(p,tx)));
  const audit=id(verification?.submissionId)?await read('teyzaSellerReviewAudit/'+verification.submissionId,tx):null;
  return {account,record,control,setup,verification,deletion,approval:reviewProof(uid,verification,audit,setup)};
 }
 const required=(x,uid,mode,now,allowIntake=false)=>(scope(x.control,uid,mode,now,x.record)||(allowIntake&&!x.record&&canSelfEnroll(x.control,uid,mode,now)))&&x.account?.uid===uid&&stamp(ms(x.account.createdAt))&&ms(x.account.createdAt)>=x.control.enrollmentNotBefore&&!x.deletion&&x.account.deletionPending!==true&&x.setup?.requiredVersion===2&&stamp(x.setup.completedAt)&&x.setup.moderationBlocked!==true;
 const ownerAccount=(a,uid)=>a?.uid===uid&&typeof a.shopName==='string'&&typeof a.address==='string';
 const put=(tx,uid,r)=>{
  const {nextSweepAt:oldDue,...record}=r;
  const due=nextSweepAt(record,clock());
  tx.set(doc(ROOT+'/'+uid),{...record,...(due===null?{}:{nextSweepAt:due})});
 };
 function status(uid,x,mode,now){
  const {account,record,control}=x,ready=mode!==null&&required(x,uid,mode,now,true);
  return {sellerUid:uid,shopName:ownerAccount(account,uid)?account.shopName:'',approvalStatus:account?.approvalStatus||null,mode:ownerAccount(account,uid)?L.paymentMode({uid,account,now,requiredForNew:ready}):'account_review',checkoutAvailable:ready&&account.approvalStatus==='pending'&&!record&&L.paymentMode({uid,account,now,requiredForNew:ready})==='card_verification_required',termsVersion:L.TERMS,verificationCents:L.VERIFY,monthlyCents:L.MONTHLY,currency:L.CURRENCY,credit:C.state(uid,account,now),billing:record?{status:record.cancelledAt?'cancelled':record.status,refundStatus:record.refundStatus||null,checkoutPending:record.status==='verification_pending',paidThrough:L.publicState(uid,account,record,now)?.paidThrough||null,reviewRequired:record.reviewRequired===true||record.status==='monthly_pending',automaticRenewal:!record.cancelledAt&&scope(control,uid,record.environment,now,record)}:null,canCancel:!!record&&!record.cancelledAt,canResumeCheckout:ready&&account.approvalStatus==='pending'&&L.paymentMode({uid,account,now,requiredForNew:ready})==='card_verification_required'&&record?.environment===mode&&record?.businessIdentity===identity(account)&&record?.status==='verification_pending'&&!record.cancelledAt&&checkoutUrl(record.checkoutUrl),activePaidListing:paidState(uid,account,now)};
 }
 async function getStatus(uid){let mode=null;try{mode=environment();}catch{}return status(uid,await bundle(uid),mode,clock());}
 async function freshUser(uid){const u=await getAuthUser(uid);if(!ownerEligible(u,uid))D.fail(403,'Sign in with the original verified business owner account.');return u;}
 async function start(uid,data){
  const mode=environment(),user=await freshUser(uid),nonce=crypto.randomBytes(16).toString('hex');
  const result=await txRun(async tx=>{
   const x=await bundle(uid,tx),now=clock();
   if(!required(x,uid,mode,now,true))D.fail(403,'Paid listing checkout is not enabled for this business.');
   if(x.record){
    if(x.account.approvalStatus==='pending'&&L.paymentMode({uid,account:x.account,now,requiredForNew:true})==='card_verification_required'&&x.record.environment===mode&&x.record.email.toLowerCase()===user.email.toLowerCase()&&x.record.status==='verification_pending'&&!x.record.cancelledAt&&x.record.businessIdentity===identity(x.account)&&checkoutUrl(x.record.checkoutUrl))return {existing:true,checkoutUrl:x.record.checkoutUrl};
    D.fail(409,'Review the existing payment request; do not initiate a second verification.');
   }
   const intent=L.createCardIntent({uid,account:x.account,user,consent:data.consent,environment:mode,now,nonce,requiredForNew:true});
   const rr=await read(REFS+'/'+intent.record.reference,tx);if(rr)D.fail(409,'Payment reference collision.');
   const record={...intent.record,...(nationalMode(x.control)?{selfEnrollment:true,nationalEnrollment:true}:!scope(x.control,uid,mode,now)?{selfEnrollment:true}:{}),checkoutDispatchAt:now,createdAt:now,updatedAt:now,consentVersion:L.TERMS,consent:data.consent?{accepted:true,refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true}:null};
   if(nationalMode(x.control)){
    if(!nationalReady(x.control,mode,now))D.fail(409,'National enrollment is paused.');
    // No global owner list and no shared capacity counter. The private
    // per-owner intent and reference index are the enrollment lease.
   }else if(!scope(x.control,uid,mode,now)){
    if(!canSelfEnroll(x.control,uid,mode,now))D.fail(409,'Initial paid listing intake is full.');
    tx.update(doc(CONTROL),{allowedUids:[...x.control.allowedUids,uid]});
   }
   put(tx,uid,record);tx.set(doc(REFS+'/'+record.reference),{uid,kind:'verification',environment:mode});return {intent};
  });
  if(result.existing)return {checkoutUrl:result.checkoutUrl};
  const {intent}=result;
  const fresh=await bundle(uid),freshIdentity=await freshUser(uid);
  if(!required(fresh,uid,mode,clock())||fresh.record?.reference!==intent.record.reference||fresh.record.cancelledAt||fresh.account.approvalStatus!=='pending'||fresh.account.businessListingCredit||fresh.account.nbcRegistrationInviteId||identity(fresh.account)!==intent.record.businessIdentity||String(freshIdentity.email).toLowerCase()!==intent.record.email)D.fail(409,'The original payment request changed. Review it before continuing.');
  // The lease is persisted before this one call. A timeout is not a failed charge.
  const response=await provider('/transaction/initialize','POST',{...intent.request,callback_url:RETURN_URL,metadata:JSON.stringify(intent.request.metadata)});
  if(response.reference!==intent.record.reference||!checkoutUrl(response.authorization_url))D.fail(409,'Original checkout requires support review.');
  const url=response.authorization_url;
  await txRun(async tx=>{
   const r=await read(ROOT+'/'+uid,tx);if(r?.reference!==intent.record.reference||r.status!=='verification_pending'||r.cancelledAt)D.fail(409,'Checkout state changed. Contact support if payment occurred.');
   put(tx,uid,{...r,checkoutUrl:url,updatedAt:clock()});
  });
  return {checkoutUrl:url};
 }
 async function reconcileVerification(uid,r){
  const t=await verify(r.reference);
  if(t.status!=='success')return;
  await txRun(async tx=>{
   const current=await read(ROOT+'/'+uid,tx);
   if(current?.reference!==r.reference||current.status!=='verification_pending')return;
   let next;
   try{next=L.acceptCardVerification({record:current,transaction:t,now:clock()});}
   catch(e){
    // A real R10 charge can have a non-reusable card. Refund only after
    // exact original provider proof; never authorize R99 in this case.
    const paidAt=Date.parse(t.paid_at||'');
    if(t.reference!==current.reference||t.domain!==current.environment||t.amount!==L.VERIFY||t.currency!==L.CURRENCY||t.channel!=='card'||t.metadata?.purpose!==L.PURPOSE.verify||t.metadata?.ownerUid!==uid||t.metadata?.planId!==L.PLAN||typeof t.customer?.email!=='string'||t.customer.email.toLowerCase()!==current.email.toLowerCase()||!stamp(paidAt)||paidAt<Math.floor(current.consentAt/1000)*1000||paidAt>clock())throw e;
    next={...current,status:'card_verified',verifiedAt:paidAt,refundStatus:'required',refundReference:'TZLR-'+sha(current.reference).slice(0,32),reviewRequired:true};
   }
   delete next.checkoutUrl;
   // Even a cancelled/deleted/now-voucher owner receives the promised R10 refund.
   put(tx,uid,{...next,verificationTransactionId:t.id,updatedAt:clock()});
  });
 }
 async function reconcileRefund(uid,r){
  if(r.status!=='card_verified'||r.refundStatus!=='required'||r.environment!==environment())return;
  if(!stamp(r.verificationTransactionId))D.fail(409,'Verification transaction identity requires review.');
  if(!r.refundDispatchAt){
   const intent=await txRun(async tx=>{
    const current=await read(ROOT+'/'+uid,tx);
    if(current?.reference!==r.reference||current.status!=='card_verified'||current.refundStatus!=='required'||current.refundDispatchAt)return null;
    const request=L.refundRequest(current);
    put(tx,uid,{...current,refundDispatchAt:clock(),updatedAt:clock()});
    return request;
   });
   if(intent)await provider('/refund','POST',intent);
   // No second POST even if the provider returned an error after accepting.
  }
  const rows=await provider('/refund?reference='+encodeURIComponent(r.refundReference));
  if(!Array.isArray(rows)||rows.length!==1)return;
  const f=rows[0],id=typeof f.transaction==='object'?f.transaction.id:f.transaction;
  if(f.reference!==r.refundReference||f.domain!==r.environment||f.amount!==L.VERIFY||f.currency!==L.CURRENCY||id!==r.verificationTransactionId)D.fail(409,'Original refund evidence does not match.');
  if(f.status!=='processed')return;
  await txRun(async tx=>{
   const current=await read(ROOT+'/'+uid,tx);
   if(current?.reference!==r.reference||current.status!=='card_verified'||current.refundStatus!=='required')return;
   const next=L.acceptRefund(current,{status:f.status,reference:f.reference,transactionReference:r.reference,amount:f.amount,currency:f.currency});
   put(tx,uid,{...next,refundProcessedAt:clock(),updatedAt:clock()});
  });
 }
 async function reconcileMonthly(uid,r){
  const t=await verify(r.monthlyReference);
  if(t.status!=='success')return;
  const granted=await txRun(async tx=>{
   const x=await bundle(uid,tx),current=x.record;
   if(current?.monthlyReference!==r.monthlyReference||current.status!=='monthly_pending')return false;
   // Re-evaluate current ownership, deletion, voucher and approval. A charge
   // already in flight may settle after cancellation: flag for human refund
   // review instead of granting access or making another charge.
   let next;
   try{
    if(x.deletion||!x.approval)throw Error('Current owner or approval changed');
    next=L.acceptMonthly({uid,account:x.account,record:current,transaction:t,now:clock()});
   }catch{
    put(tx,uid,{...current,reviewRequired:true,updatedAt:clock()});return false;
   }
   const entitlement=publicEntitlement(uid,x.account,next,clock());
   put(tx,uid,{...next,reviewRequired:false,updatedAt:clock()});
   if(entitlement)tx.update(doc('teyzaSellerAccounts/'+uid),{enhancedListingPaidEntitlement:entitlement});
   return !!entitlement;
  });
  if(granted)await refresh(uid);
 }
 async function reconcile(uid){
  const r=await read(ROOT+'/'+uid);if(!r)return;
  if(r.uid!==uid||r.environment!==environment())D.fail(409,'Payment environment or owner changed.');
  if(r.status==='verification_pending')await reconcileVerification(uid,r);
  const current=await read(ROOT+'/'+uid);
  if(current?.status==='card_verified')await reconcileRefund(uid,current);
  if(current?.status==='monthly_pending')await reconcileMonthly(uid,current);
 }
 async function chargeDue(uid){
  const mode=environment(),user=await freshUser(uid);
  const lease=await txRun(async tx=>{
   const x=await bundle(uid,tx),now=clock();
   if(!required(x,uid,mode,now)||!x.approval||!x.record||x.record.environment!==mode||x.record.reviewRequired===true||String(user.email).toLowerCase()!==String(x.record.email).toLowerCase()||!L.monthlyDue({uid,account:x.account,record:x.record,approval:x.approval,now}))return null;
   const next=L.prepareMonthly({uid,account:x.account,record:x.record,approval:x.approval,now});
   const exists=await read(REFS+'/'+next.record.monthlyReference,tx);if(exists)D.fail(409,'Existing monthly reference requires review.');
   put(tx,uid,{...next.record,monthlyDispatchAt:now,updatedAt:now});tx.set(doc(REFS+'/'+next.record.monthlyReference),{uid,kind:'monthly',environment:mode});return next;
  });
  if(!lease)return false;
  // Recheck all mutable authorization immediately before the one provider
  // request. If changed, leave the lease blocked for human review, not retry.
  const x=await bundle(uid),now=clock(),u=await freshUser(uid);
  if(!required(x,uid,mode,now)||!x.approval||x.record?.cancelledAt||x.record?.monthlyReference!==lease.record.monthlyReference||x.account.approvalStatus!=='approved'||x.account.businessListingCredit||x.account.nbcRegistrationInviteId||identity(x.account)!==lease.record.businessIdentity||String(u.email).toLowerCase()!==String(lease.record.email).toLowerCase())return false;
  const response=await provider('/transaction/charge_authorization','POST',{...lease.request,channels:['card'],metadata:JSON.stringify(lease.request.metadata)});
  if(response.reference!==lease.record.monthlyReference)D.fail(409,'Original monthly payment requires review.');
  // The return is not proof; verification is always server-to-server.
  await reconcile(uid);return true;
 }
 async function cancel(uid){
  return txRun(async tx=>{
   const r=await read(ROOT+'/'+uid,tx);
   if(!r||r.uid!==uid)D.fail(409,'No enhanced listing enrollment.');
   if(!r.cancelledAt)put(tx,uid,{...L.cancel(r,clock()),updatedAt:clock()});
   return {cancelled:true,pendingChargeMaySettle:r.status==='monthly_pending',paidThrough:r.paidThrough||null};
  });
 }
 async function execute(auth,action,data={}){
  const uid=D.id(auth.uid);
  if(auth.teyzaAdmin||auth.teyzaAcquisitionAdmin||auth.teyzaNbcOnboarding||auth.teyzaSupportAgent||auth.teyzaPhoneBootstrap||auth.firebase?.sign_in_provider==='anonymous')D.fail(403,'Use the original business owner account.');
  await freshUser(uid);
  await rate(uid,'enhanced-listing-'+action,action==='enhanced_listing_status'?30:10,3600000);
  if(action==='enhanced_listing_status')return getStatus(uid);
  if(action==='enhanced_listing_checkout'){
   if(data.checkoutChannel!=='web')D.fail(422,'Use the standalone business listing website.');
   return start(uid,data);
  }
  if(action==='enhanced_listing_refresh'){await reconcile(uid);return getStatus(uid);}
  if(action==='enhanced_listing_cancel')return cancel(uid);
  D.fail(404,'Unknown enhanced listing action.');
 }
 async function webhook(raw,signature,event,modernSignature){
  if(!Sign.verifyWebhook({raw,legacy:signature,modern:modernSignature,secretKey:getSecret(),signingSecret:getSigningSecret(),now:clock()}))D.fail(401,'Invalid listing payment webhook signature.');
  if(event?.event!=='charge.success'||!reference(event.data?.reference))return {accepted:true};
  const mapping=await read(REFS+'/'+event.data.reference);
  // An unrelated or historic TEST reference is never a new billing enrollment.
  if(!mapping||!id(mapping.uid)||mapping.environment!==environment())return {accepted:true};
  await reconcile(mapping.uid);return {accepted:true};
 }
 async function sweep(){
  const control=await read(CONTROL);
  let reconciled=0,charged=0,needsReview=0,processed=0;
  const visit=async uid=>{
   try{await reconcile(uid);reconciled++;}catch{needsReview++;return;}
   try{
    const r=await read(ROOT+'/'+uid);
    // Avoid Auth lookups or monthly leases for refunds, incomplete
    // verifications, paused campaigns and non-due subscriptions.
    if(r&&!r.cancelledAt&&scope(control,uid,r.environment,clock(),r)&&
      ((r.status==='card_verified'&&r.refundStatus==='processed')||(r.status==='active'&&stamp(r.paidThrough)&&r.paidThrough<=clock()))&&await chargeDue(uid))charged++;
   }catch{needsReview++;}
  };
  if(control&&control.enrollmentMode===undefined&&Array.isArray(control.allowedUids)){
   // Old explicit pilot remains supported for isolated evidence replay.
   const rows=await db.collection(ROOT).orderBy('__name__').limit(MAX_PILOT+1).get();
   if(rows.docs.length>MAX_PILOT)D.fail(409,'Pilot billing inventory exceeds reviewed scope; no automatic charges.');
   for(let i=0;i<rows.docs.length;i+=4)await Promise.all(rows.docs.slice(i,i+4).map(row=>visit(row.id)));
   return {reconciled,charged,needsReview};
  }
  // National due queue: oldest eligible records first, limited concurrency
  // and wall-clock budget. A per-owner transaction reserves the next check
  // before contacting the provider. A killed worker leaves a retryable due
  // timestamp and existing financial leases; it never abandons the owner.
  // A closed/missing control still allows pending refunds and reconciliation.
  const cutoff=clock(),began=Date.now();
  while(processed<SWEEP_MAX&&Date.now()-began<SWEEP_BUDGET_MS){
   const rows=await db.collection(ROOT).where('nextSweepAt','<=',cutoff).orderBy('nextSweepAt','asc').limit(Math.min(SWEEP_BATCH,SWEEP_MAX-processed)).get();
   if(!rows.docs.length)break;
   let advanced=0;
   for(let i=0;i<rows.docs.length&&Date.now()-began<SWEEP_BUDGET_MS;i+=4){
    const group=rows.docs.slice(i,i+4);
    processed+=group.length;
    await Promise.all(group.map(async row=>{
     try{
      const claimed=await txRun(async tx=>{
       const r=await read(ROOT+'/'+row.id,tx),now=clock();
       if(!r||r.uid!==row.id||!stamp(r.nextSweepAt)||r.nextSweepAt>cutoff)return false;
       const retry=nextSweepAt(r,now);
       // Never leave the same due record at the front of the next batch.
       // Cancelled/terminal records are removed from this index via set.
       if(retry===null){put(tx,row.id,r);return false;}
       tx.update(doc(ROOT+'/'+row.id),{nextSweepAt:Math.max(cutoff+MINUTE,now+15*MINUTE,retry)});
       return true;
      });
      if(claimed){advanced++;await visit(row.id);}
     }catch{needsReview++;}
    }));
   }
   if(!advanced&&rows.docs.length===SWEEP_BATCH)break;
   if(rows.docs.length<SWEEP_BATCH)break;
  }
  const backlog=await db.collection(ROOT).where('nextSweepAt','<=',cutoff).orderBy('nextSweepAt','asc').limit(1).get();
  return {reconciled,charged,needsReview,processed,backlog:backlog.docs.length>0};
 }
 return {execute,sweep,reconcile,chargeDue,webhook};
}
module.exports={ROOT,REFS,CONTROL,NATIONAL,actions,scope,canSelfEnroll,nationalReady,nextSweepAt,paidRegistrationApprovalReady,reviewProof,paidState,publicEntitlement,createEnhancedListing};
