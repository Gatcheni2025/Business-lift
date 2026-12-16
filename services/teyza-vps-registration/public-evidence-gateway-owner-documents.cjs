'use strict';
// Separate invitation-free gateway. The existing pilot transport is unchanged.
// This is a candidate handler only, not a listener or deployment.
const {AsyncLocalStorage}=require('node:async_hooks');
const {createAttestation,NOTICE}=require('./real-business-attestation.cjs');
const {createRealEvidenceLocation}=require('./real-evidence-location.cjs');
const {createServer}=require('./real-evidence-gateway.cjs');
const PREFIX='/api/registration/v1/public-evidence',ORIGIN='https://teyza.co.za',MAX=10*1024*1024;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const safe=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const providers={'google.com':'google','apple.com':'apple','facebook.com':'facebook'};
const deny=status=>({status,body:{schema:1,status:'unavailable'}});
const ok=body=>({status:200,body});
// Only authenticated, approved owner profile fields are projected to native clients.
function nativeFinalProjection(x){
 const result={schema:1,state:x.state,revision:x.revision,businessApproved:x.businessApproved,membershipActive:x.membershipActive};
 if(!x.businessApproved)return result;
 if(x.membership&&['listing','plus'].includes(x.membership.tier)){
  const {tier,cycle,nextDue,renewalCents,paymentState,cancelled,cardOnFile,receipts}=x.membership;
  result.membership={tier,cycle,nextDue,renewalCents,paymentState,cancelled,cardOnFile,receipts};
 }
 if(typeof x.registrationId==='string'&&/^[a-f0-9-]{36}$/.test(x.registrationId))result.registrationId=x.registrationId;
 if(typeof x.mapPublicationPending==='boolean')result.mapPublicationPending=x.mapPublicationPending;
 const p=x.businessProfile;
 const fields={name:250,category:80,businessType:80,address:240,area:100,city:100,province:80};
 if(p&&typeof p==='object'&&Object.entries(fields).every(([k,n])=>typeof p[k]==='string'&&p[k].length<=n&&!/[\x00-\x1f\x7f]/.test(p[k]))&&p.name.trim()&&typeof p.freeListingActive==='boolean'&&
   (p.membershipEndsAt===null||typeof p.membershipEndsAt==='string'&&p.membershipEndsAt.length<=40&&Number.isFinite(Date.parse(p.membershipEndsAt)))){
  result.businessProfile={...Object.fromEntries(Object.keys(fields).map(k=>[k,p[k]])),freeListingActive:p.freeListingActive,membershipEndsAt:p.membershipEndsAt};
 }
 return result;
}
const preferenceBools=['cashAccepted','onlinePaymentRequested','pickupEnabled','deliveryEnabled','orderEmails','orderAlerts','chatAlerts','popupAlerts'];
const preferenceKeys=[...preferenceBools,'deliveryFeeCents','deliveryRadiusKm'];
function validPreferences(p,v2=false){const extra=v2?['publishCall','publishWhatsApp']:[];return exact(p,[...preferenceKeys,...extra])&&[...preferenceBools,...extra].every(k=>typeof p[k]==='boolean')&&
 Number.isSafeInteger(p.deliveryFeeCents)&&p.deliveryFeeCents>=0&&p.deliveryFeeCents<=100000&&Number.isSafeInteger(p.deliveryRadiusKm)&&
 (p.deliveryEnabled?p.deliveryRadiusKm>=1&&p.deliveryRadiusKm<=100:p.deliveryRadiusKm===0&&p.deliveryFeeCents===0);}
const readinessKeys=['orders','chat','supportChat','cash','onlinePayments','delivery','orderEmail','push'];
function validOperations(x,v2=false){return exact(x,['schema','registrationId','revision','preferences','readiness'])&&x.schema===1&&
 typeof x.registrationId==='string'&&/^[a-f0-9-]{36}$/.test(x.registrationId)&&Number.isSafeInteger(x.revision)&&x.revision>=0&&x.revision<=1000000000&&
 validPreferences(x.preferences,v2)&&exact(x.readiness,readinessKeys)&&readinessKeys.every(k=>x.readiness[k]===false);}

const fail=status=>Object.assign(Error('Secure registration unavailable'),{status});
function createPublicEvidence({db,verify,processImage,encryptionKey,fetchImpl,clock=Date.now,enabled=false,retentionReady=false,adminReviewReady=false,membershipReady=false,finalReady=false,paymentsReady=false,paymentService=null,billingReady=false}={}){
 if(!db||typeof verify!=='function')throw Error('Public evidence dependencies required');
 if((finalReady===true||paymentsReady===true)&&(membershipReady!==true||finalReady!==true||paymentsReady!==true||!paymentService||typeof paymentService.start!=='function'||typeof paymentService.lookup!=='function'))throw Error('Complete live final registration dependencies required');
 const finalActions={'final-status':[],'owner-operations':['revision','preferences'],'final-submit':['reviewRevision','services','termsVersion','confirm'],'card-status':[],'card-start':['termsVersion','refundVerification','recurringAfterApproval','cancelFutureCharges'],...(billingReady===true?{'billing-status':[],'billing-cancel':['confirm']}: {})};
 if(billingReady===true&&finalReady!==true)throw Error('Billing requires final registration readiness');
 const context=new AsyncLocalStorage();
 const verified=async token=>{
  const s=context.getStore();if(!s||s.token!==token)throw fail(401);return s.identity;
 };
 const attestation=createAttestation({db,verify:verified,publicAdmission:true,enabled:true});
 const service=createRealEvidenceLocation({db,verify:verified,publicAdmission:true,processImage,encryptionKey,fetchImpl,clock});
 const membership={'membership-status':[],'membership-choose':['mode','reference','termsVersion','confirm']};
 const entries={'entry-status':[],'entry-save':['details','noticeVersion','genuine','consent'],'entry-withdraw':['confirm']};
 const methods={status:['status',[]],'review-status':['reviewStatus',[]],search:['search',['location']],claim:['saveClaim',['searchId','kind','placeId','ownerAuthorityDeclared']],submit:['submit',['confirm']],withdraw:['withdraw',['confirm']]};
 let minute=0,total=0,inflight=0;const limits=new Map();
 function quota(uid,now){
  for(const [k,v] of limits)if(v.until<=now)limits.delete(k);
  let b=limits.get(uid);if(!b){if(limits.size>=1024)return false;b={n:0,until:now+60000};limits.set(uid,b);}
  return ++b.n<=20;
 }
 return async req=>{
  let active=false;
  try{
   const action=typeof req.url==='string'&&req.url.startsWith(PREFIX+'/')?req.url.slice(PREFIX.length+1):'';
   if(enabled!==true||retentionReady!==true||adminReviewReady!==true||(!Object.hasOwn(entries,action)&&!Object.hasOwn(methods,action)&&!(membershipReady===true&&Object.hasOwn(membership,action))&&!(finalReady===true&&Object.hasOwn(finalActions,action))&&!['entry-readiness','readiness','upload'].includes(action)))return deny(404);
   const nativeFinalStatus=action==='final-status'&&req.method==='GET';
   const operations=action==='owner-operations';
   const read=nativeFinalStatus||(operations&&req.method==='GET')||['entry-readiness','readiness'].includes(action),h=req.headers||{};
   const growth=operations&&h['x-teyza-growth-version']==='1';
   const v2=operations&&h['x-teyza-operations-version']==='2';
   if(growth&&v2)return deny(400);
   const opsSql=v2?'SELECT teyza_registration.public_owner_operations_v2($1,$2,$3,$4,$5,$6::jsonb) AS response':'SELECT teyza_registration.public_owner_operations($1,$2,$3,$4,$5,$6::jsonb) AS response';
   if(req.method!==(read?'GET':'POST'))return deny(405);
   if(read||operations?h.origin!==undefined&&h.origin!==ORIGIN:h.origin!==ORIGIN)return deny(403);
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   if(h['transfer-encoding']!==undefined)return deny(400);
   const len=Number(h['content-length']||0);if(!Number.isSafeInteger(len)||(read?len!==0:len<1||len>(action==='upload'?MAX:4096)))return deny(400);
   const now=clock();if(now>=minute+60000){minute=now;total=0;}
   if(++total>60||inflight>=3)return deny(429);
   inflight++;active=true;
   const token=h.authorization.slice(7),v=await verify(token);
   if(!v||!safe(v.firebaseUid)||!safe(v.providerSubject)||!Object.hasOwn(providers,v.providerId)||providers[v.providerId]!==v.provider||v.emailVerified!==true||typeof v.email!=='string'||v.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))return deny(401);
   if(!quota(v.firebaseUid,now))return deny(429);
   if(!['final-status','owner-operations','card-status','billing-status','billing-cancel'].includes(action)){
    const admitted=(await db.query('SELECT teyza_registration.public_contact_admitted($1,$2,$3,$4) AS admitted',[v.firebaseUid,v.providerId,v.providerSubject,v.email])).rows[0]?.admitted;
    if(admitted!==true)return deny(403);
   }
   return await context.run({token,identity:v},async()=>{
    if(nativeFinalStatus){
     // Read-only mobile lookup. Same verified provider identity as the website.
     // No request body, no account creation, no proof or approval from a link.
     const ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email];
     // A distinct authenticated read mode retains the original final-status contract.
     // Never accept an intake ID or asset ID from the owner client.
     const document=h['x-teyza-owner-document'];
     if(document!==undefined){
      if(!['list','selfie','frontage','legal'].includes(document))return deny(400);
      const d=(await db.query('SELECT teyza_registration.public_owner_profile_documents($1,$2,$3,$4,$5) AS response',[...ids,document])).rows[0]?.response;
      if(d?.status!==200)return deny([400,403,404,409].includes(d?.status)?d.status:503);
      const p=d.result;
      if(!p||typeof p.registrationId!=='string'||!/^[a-f0-9-]{36}$/.test(p.registrationId))return deny(503);
      if(document==='list')return ok(p);
      if(p.slot!==document||p.keyVersion!==1||!Number.isInteger(p.bytes)||p.bytes<5||p.bytes>MAX||typeof p.ciphertext!=='string'||p.ciphertext.length>Math.ceil(MAX/3)*4)return deny(503);
      const {openEvidence}=require('./real-evidence-crypto.cjs');
      const ciphertext=Buffer.from(p.ciphertext,'base64');let raw;
      try{
       raw=openEvidence({version:1,iv:Buffer.from(p.iv,'hex'),tag:Buffer.from(p.tag,'hex'),ciphertext,bytes:p.bytes},p,encryptionKey);
       if(raw[0]!==255||raw[1]!==216||raw[2]!==255||raw.at(-2)!==255||raw.at(-1)!==217)return deny(503);
       return ok({schema:1,registrationId:p.registrationId,slot:p.slot,kind:p.kind,mime:'image/jpeg',imageBase64:raw.toString('base64')});
      }finally{ciphertext.fill(0);raw?.fill(0);}
     }
     const r=(await db.query('SELECT teyza_registration.public_final_status($1,$2,$3,$4) AS response',ids)).rows[0]?.response;
     if(r?.status!==200)return deny([403,404,409,429].includes(r?.status)?r.status:503);
     const x=r.result;
     if(x?.schema!==1||!['not_submitted','pending_review','needs_correction','rejected','withdrawn','approved','verification_expired'].includes(x.state)||!Number.isSafeInteger(x.revision)||x.revision<0||x.businessApproved!==(x.state==='approved')||typeof x.membershipActive!=='boolean'||(x.membershipActive&&!x.businessApproved))return deny(503);
     return ok(nativeFinalProjection(x));
    }
    if(growth&&read){
     const ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email];
     const r=(await db.query('SELECT teyza_registration.public_owner_growth($1,$2,$3,$4,$5,$6::jsonb) AS response',[...ids,null,null])).rows[0]?.response;
     return r?.status===200&&r.result?.schema===1&&r.result.checkoutReady===false?ok(r.result):deny(r?.status===403?403:503);
    }
    if(operations&&read){
     const ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email];
     const r=(await db.query(opsSql,[...ids,null,null])).rows[0]?.response;
     if(r?.status!==200)return deny([403,409].includes(r?.status)?r.status:503);
     return validOperations(r.result,v2)?ok(r.result):deny(503);
    }
    if(action==='entry-readiness'){
     const status=await attestation('status',token,{});
     if(status.schema!==1||status.businessApproved!==false)return deny(503);
     return ok({schema:1,enabled:true,syntheticOnly:false,publicRegistrationEnabled:false,noticeVersion:NOTICE,retentionDays:7,expiresAt:clock()+300000});
    }
    if(action==='readiness'){
     if((await service.status({idToken:token})).syntheticOnly!==false)return deny(403);
     return ok({schema:1,enabled:true,syntheticOnly:false,publicRegistrationEnabled:false,expiresAt:clock()+300000});
    }
    if(action==='upload'){
     const draft=await service.status({idToken:token});
     if(draft.syntheticOnly!==false)return deny(403);
     const slot=h['x-teyza-evidence-slot'],kind=h['x-teyza-evidence-kind'],mime=h['content-type'];
     if(!['selfie','frontage','legal'].includes(slot)||typeof kind!=='string'||h['x-teyza-evidence-consent']!=='true'||!['image/jpeg','image/png'].includes(mime))return deny(400);
     const bytes=await req.readBytes(len);
     if(!Buffer.isBuffer(bytes))return deny(400);
     try{if(bytes.length!==len)return deny(400);return ok(await service.upload({idToken:token,slot,kind,mime,bytes,consent:true}));}finally{bytes.fill(0);}
    }
    if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||''))return deny(400);
    let body;try{const bytes=await req.readBytes(len);if(!Buffer.isBuffer(bytes)||bytes.length!==len)return deny(400);body=JSON.parse(bytes.toString('utf8'));}catch{return deny(400);}
    if(finalReady===true&&action==='billing-cancel'&&exact(body,['membershipAction','confirm'])){
     if(!['retry','cancel'].includes(body.membershipAction)||body.confirm!==true)return deny(400);
     const result=(await db.query('SELECT teyza_registration.member_manage($1,$2,$3,$4,$5) AS response',
       [v.firebaseUid,v.providerId,v.providerSubject,v.email,body.membershipAction])).rows[0]?.response;
     return result?.status===200?ok(result.result):deny(result?.status===409?409:503);
    }
    if(finalReady===true&&Object.hasOwn(finalActions,action)){
     const withAbout=action==='final-submit'&&Object.hasOwn(body??{},'aboutBusiness');
     if(!exact(body,growth?['revision','draft']:withAbout?[...finalActions[action],'aboutBusiness']:finalActions[action]))return deny(400);
     if(withAbout&&(typeof body.aboutBusiness!=='string'||body.aboutBusiness.trim()!==body.aboutBusiness||body.aboutBusiness.length<10||body.aboutBusiness.length>1000||/[\x00-\x1f\x7f]/.test(body.aboutBusiness)))return deny(400);
     const ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email];
     if(growth){
      if(!Number.isSafeInteger(body.revision)||body.revision<0||body.revision>=1000000000||!body.draft||typeof body.draft!=='object')return deny(400);
      const r=(await db.query('SELECT teyza_registration.public_owner_growth($1,$2,$3,$4,$5,$6::jsonb) AS response',[...ids,body.revision,JSON.stringify(body.draft)])).rows[0]?.response;
      return r?.status===200&&r.result?.schema===1&&r.result.checkoutReady===false?ok(r.result):deny([400,403,409].includes(r?.status)?r.status:503);
     }
     if(operations){
      if(!Number.isSafeInteger(body.revision)||body.revision<0||body.revision>=1000000000||!validPreferences(body.preferences,v2))return deny(400);
      const r=(await db.query(opsSql,[...ids,body.revision,JSON.stringify(body.preferences)])).rows[0]?.response;
      if(r?.status!==200)return deny([400,403,409].includes(r?.status)?r.status:503);
      return validOperations(r.result,v2)?ok(r.result):deny(503);
     }
     if(['billing-status','billing-cancel'].includes(action)){
      const cancelling=action==='billing-cancel';if(cancelling&&body.confirm!==true)return deny(400);
      const r=(await db.query(cancelling?'SELECT teyza_registration.public_listing_billing_cancel($1,$2,$3,$4,$5) AS response':'SELECT teyza_registration.public_listing_billing_status($1,$2,$3,$4) AS response',cancelling?[...ids,true]:ids)).rows[0]?.response;
      if(r?.status!==200)return deny([400,403,409].includes(r?.status)?r.status:503);
      const x=r.result;
      if(x?.schema!==1||!['voucher','card'].includes(x.mode)||x.monthlyCents!==9900||x.currency!=='ZAR'||typeof x.automaticRenewal!=='boolean'||typeof x.active!=='boolean'||typeof x.chargeInProgress!=='boolean'||(x.mode==='voucher'&&x.automaticRenewal)||
       ![x.paidUntil,x.nextChargeAt].every(n=>n===null||Number.isSafeInteger(n))||(x.authorizationUrl!==null&&(typeof x.authorizationUrl!=='string'||!/^https:\/\/checkout\.paystack\.com\/resume\/[A-Za-z0-9_-]+$/.test(x.authorizationUrl))))return deny(503);
      return ok(x);
     }
     if(action==='card-start')return ok(await paymentService.start(v,body,token));
     if(action==='card-status')return ok(await paymentService.lookup(v,token));
     const submitting=action==='final-submit';
     if(submitting&&(!Number.isSafeInteger(body.reviewRevision)||body.reviewRevision<1||!Array.isArray(body.services)||body.services.length<1||body.services.length>20||body.services.some(x=>typeof x!=='string'||x.length<2||x.length>80)||body.termsVersion!=='public-final-v1'||body.confirm!==true))return deny(400);
     const result=(await db.query(submitting?(withAbout?'SELECT teyza_registration.public_final_submit_with_about($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) AS response':'SELECT teyza_registration.public_final_submit($1,$2,$3,$4,$5,$6::jsonb,$7,$8) AS response'):'SELECT teyza_registration.public_final_status($1,$2,$3,$4) AS response',
      submitting?[...ids,body.reviewRevision,JSON.stringify(body.services),body.termsVersion,true,...(withAbout?[body.aboutBusiness]:[])]:ids)).rows[0]?.response;
     if(result?.status!==200)return deny([400,403,404,409,429].includes(result?.status)?result.status:503);
     const x=result.result;
     if(x?.schema!==1||!['not_submitted','pending_review','needs_correction','rejected','withdrawn','approved','verification_expired'].includes(x.state)||!Number.isSafeInteger(x.revision)||x.businessApproved!==(x.state==='approved')||typeof x.membershipActive!=='boolean'||(x.membershipActive&&!x.businessApproved))return deny(503);
     return ok(x);
    }
    if(membershipReady===true&&Object.hasOwn(membership,action)){
     if(action==='membership-choose'&&exact(body,['setupCard'])&&body.setupCard===true){
      const crypto=require('node:crypto'),ticket=crypto.randomBytes(32).toString('hex');
      const {rows}=await db.query('SELECT teyza_registration.member_card_ticket($1,$2,$3,$4,$5) AS ok',
       [v.firebaseUid,v.providerId,v.providerSubject,v.email,crypto.createHash('sha256').update(ticket).digest('hex')]);
      return rows[0]?.ok===true?ok({ticket}):deny(409);
     }
     if(!exact(body,membership[action]))return deny(400);
     const ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email];
     const choosing=action==='membership-choose';
     if(choosing&&['listing','plus'].includes(body.mode)){
      if(body.reference!==null||body.confirm!==true||body.termsVersion!=='za-membership-59-v1')return deny(400);
      const chosen=(await db.query('SELECT teyza_registration.membership_select($1,$2,$3,$4,$5,$6,$7) AS response',
       [...ids,body.mode,body.termsVersion,true])).rows[0]?.response;
      return chosen?.status===200?ok(chosen.result):deny([400,403,409].includes(chosen?.status)?chosen.status:503);
     }
     if(choosing&&(!['voucher','card'].includes(body.mode)||body.confirm!==true||body.termsVersion!=='enhanced-listing-card-verification-v1-20261203'||
       (body.mode==='voucher'?(typeof body.reference!=='string'||body.reference.length<1||body.reference.length>160||/[\s\x00-\x1f\x7f]/.test(body.reference)):body.reference!==null)))return deny(400);
     const result=(await db.query(choosing?'SELECT teyza_registration.public_membership_choose($1,$2,$3,$4,$5,$6,$7,$8) AS response':'SELECT teyza_registration.public_membership_status($1,$2,$3,$4) AS response',
      choosing?[...ids,body.mode,body.reference,body.termsVersion,true]:ids)).rows[0]?.response;
     if(result?.status!==200)return deny([400,403,409,429].includes(result?.status)?result.status:503);
     const x=result.result;
     if(x?.schema!==1||!['choose_membership','voucher_reserved','card_selected','needs_support'].includes(x.state)||x.businessApproved!==false||x.membershipActive!==false||x.paymentsEnabled!==false||x.finalSubmissionEnabled!==false||
       x.listingMonthlyCents!==9900||x.verificationCents!==1000||x.voucherValueCents!==118800||x.voucherMonths!==12||x.currency!=='ZAR')return deny(503);
     if(x.welcomeReference!=null&&(typeof x.welcomeReference!=='string'||!/^TZ-WELCOME-[a-f0-9]{32}$/.test(x.welcomeReference)||!['choose_membership','voucher_reserved'].includes(x.state)))return deny(503);
     return ok({schema:1,state:x.state,paidPlan:x.paidPlan===true,welcomeReference:x.welcomeReference??null,listingMonthlyCents:9900,verificationCents:1000,voucherValueCents:118800,voucherMonths:12,currency:'ZAR',businessApproved:false,membershipActive:false,paymentsEnabled:paymentsReady===true,finalSubmissionEnabled:finalReady===true});
    }
    if(Object.hasOwn(entries,action)){
     if(!exact(body,entries[action]))return deny(400);
     return ok(await attestation(action.slice(6),token,body));
    }
    const [method,keys]=methods[action];if(!exact(body,keys))return deny(400);
    return ok(await service[method]({idToken:token,...body}));
   });
  }catch(e){return deny([400,401,403,404,409,429].includes(e?.status)?e.status:503);}
  finally{if(active)inflight--;}
 };
}
module.exports={createPublicEvidence,createServer,PREFIX};
