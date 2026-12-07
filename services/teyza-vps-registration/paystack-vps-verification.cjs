'use strict';
// Server-only Paystack R10 verification and refund. No subscription, renewal,
// monthly charge, entitlement or business approval method. Runtime not installed.
const crypto=require('node:crypto');
const TERMS='enhanced-listing-card-verification-v1-20261203';
const PURPOSE='teyza-vps-listing-card-verification';
const ref=x=>typeof x==='string'&&/^TZV-[a-f0-9]{32}$/.test(x);
const refundRef=x=>typeof x==='string'&&/^TZR-[a-f0-9]{32}$/.test(x);
const uid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const numeric=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==='string'&&/^[0-9]{1,20}$/.test(x)?x:null;
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
const fail=status=>Object.assign(Error('Payment verification requires confirmation.'),{status});
const validUrl=x=>typeof x==='string'&&x.length<=300&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]+$/.test(x);
function createPaystackVerification({db,secret,authorizationKey,keyVersion=1,environment='test',enabled=false,liveAccepted=false,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(!db||!['test','live'].includes(environment)||typeof secret!=='string'||!new RegExp('^sk_'+environment+'_[A-Za-z0-9]{20,128}$').test(secret)||
 !Buffer.isBuffer(authorizationKey)||authorizationKey.length!==32||!Number.isSafeInteger(keyVersion)||keyVersion<1)throw Error('Payment service dependencies required');
 function assertEnabled(){if(enabled!==true||(environment==='live'&&liveAccepted!==true))throw fail(404);}
 function checked(p){
  if(!p||!uid(p.paymentId)||!ref(p.reference)||!refundRef(p.refundReference)||p.reference.slice(4)!==p.paymentId.replaceAll('-','')||
   p.refundReference.slice(4)!==p.reference.slice(4)||!email(p.email)||p.environment!==environment||!Number.isSafeInteger(p.consentAt)||
   !['initializing','checkout','refund_required','refunded'].includes(p.state))throw fail(503);
  return p;
 }
 async function call(sql,args){return (await db.query(sql,args)).rows[0]?.response;}
 async function query(sql,args){
  const r=await call(sql,args);
  if(r?.status!==200)throw fail([400,403,404,409,429].includes(r?.status)?r.status:503);
  return {dispatch:r.dispatch===true,record:checked(r.result)};
 }
 async function provider(path,method='GET',body){
  const url=new URL(path,'https://api.paystack.co');
  if(url.origin!=='https://api.paystack.co'||url.username||url.password)throw fail(503);
  const response=await fetchImpl(url,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
   headers:{Authorization:'Bearer '+secret,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw fail(503);
  const reader=response.body?.getReader();if(!reader)throw fail(503);
  const chunks=[];let bytes=0;try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;
   if(bytes>512000){await reader.cancel();throw fail(503);}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  const x=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(x?.status!==true)throw fail(503);return x.data;
 }
 function ids(v){
  if(!v||typeof v.firebaseUid!=='string'||!['google.com','apple.com','facebook.com'].includes(v.providerId)||typeof v.providerSubject!=='string'||!email(v.email)||v.emailVerified!==true)throw fail(401);
  return [v.firebaseUid,v.providerId,v.providerSubject,v.email];
 }
 function projection(p,checkout=false){
  return {schema:1,state:p.state==='refunded'?(p.eligible?'verification_refunded':'refunded_card_not_eligible'):p.state,
   ...(checkout&&p.state==='checkout'&&validUrl(p.checkoutUrl)?{checkoutUrl:p.checkoutUrl}:{}),
   verificationCents:1000,monthlyCents:9900,currency:'ZAR',businessApproved:false,membershipActive:false};
 }
 async function start(identity,consent){
  assertEnabled();
  if(!consent||Object.keys(consent).length!==4||consent.termsVersion!==TERMS||consent.refundVerification!==true||consent.recurringAfterApproval!==true||consent.cancelFutureCharges!==true)throw fail(400);
  const {dispatch,record:p}=await query('SELECT teyza_registration.card_begin($1,$2,$3,$4,$5::uuid,$6,$7,$8,$9,$10) AS response',[...ids(identity),crypto.randomUUID(),environment,TERMS,true,true,true]);
  if(!dispatch)return projection(p,true);
  // Commit one durable intent before provider I/O; an ambiguous response
  // must be reconciled by the original reference, never a second checkout.
  const data=await provider('/transaction/initialize','POST',{email:p.email,amount:'1000',currency:'ZAR',channels:['card'],reference:p.reference,
   callback_url:'https://teyza.co.za/business-registration-public.html',
   metadata:JSON.stringify({purpose:PURPOSE,paymentId:p.paymentId,termsVersion:TERMS})});
  if(data?.reference!==p.reference||!validUrl(data.authorization_url))throw fail(503);
  if(await call('SELECT teyza_registration.card_save_checkout($1::uuid,$2,$3) AS response',[p.paymentId,p.reference,data.authorization_url])!==true)throw fail(409);
  return projection({...p,state:'checkout',checkoutUrl:data.authorization_url},true);
 }
 async function lookup(identity){
  assertEnabled();
  const {record}=await query('SELECT teyza_registration.card_owner_lookup($1,$2,$3,$4,$5) AS response',[...ids(identity),environment]);
  return projection(record,false);
 }
 function seal(p,code){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',authorizationKey,iv);
  cipher.setAAD(Buffer.from([PURPOSE,p.paymentId,p.reference,environment,keyVersion].join('|')));
  const bytes=Buffer.from(code,'utf8');
  try{return Buffer.concat([iv,cipher.update(bytes),cipher.final(),cipher.getAuthTag()]);}finally{bytes.fill(0);}
 }
 async function reconcileOne(raw){
  const p=checked(raw);
  if(p.state==='refunded')return false;
  if(p.state==='initializing'||p.state==='checkout'){
   const t=await provider('/transaction/verify/'+encodeURIComponent(p.reference));
   if(t?.status!=='success')return false;
   let metadata=t.metadata;if(typeof metadata==='string')metadata=JSON.parse(metadata);
   const transactionId=numeric(t.id),paid=Date.parse(t.paid_at||t.paidAt);
   if(!transactionId||t.reference!==p.reference||t.domain!==environment||t.amount!==1000||t.currency!=='ZAR'||
    !email(t.customer?.email)||t.customer.email.toLowerCase()!==p.email.toLowerCase()||metadata?.purpose!==PURPOSE||
    metadata.paymentId!==p.paymentId||metadata.termsVersion!==TERMS||!Number.isSafeInteger(paid)||paid<Math.floor(p.consentAt/1000)*1000||paid>clock()+30000)throw fail(409);
   // A payment made by another channel or a non-reusable card still needs
   // its refund; it simply cannot satisfy the listing card requirement.
   const eligible=t.channel==='card'&&t.authorization?.channel==='card'&&t.authorization.reusable===true&&
    typeof t.authorization.authorization_code==='string'&&/^AUTH_[A-Za-z0-9_-]{4,200}$/.test(t.authorization.authorization_code);
   const sealed=eligible?seal(p,t.authorization.authorization_code):null;
   try{if(await call('SELECT teyza_registration.card_record_paid($1::uuid,$2,$3,$4::timestamptz,$5,$6) AS response',[p.paymentId,p.reference,transactionId,new Date(paid).toISOString(),sealed,sealed?keyVersion:null])!==true)return false;}
   finally{sealed?.fill(0);}
   return true;
  }
  if(p.state==='refund_required'){
   if(!numeric(p.transactionId))throw fail(503);
   // Read original refund first. Same deterministic reference is the
   // provider's duplicate-refund key. Ambiguous dispatch never generates
   // a new key; missing dispatched refunds require support reconciliation.
   const path='/refund?reference='+encodeURIComponent(p.refundReference);
   let list=await provider(path);
   if(!Array.isArray(list)||list.length>1)throw fail(503);
   if(!list.length&&!p.refundDispatched){
    if(await call('SELECT teyza_registration.card_claim_refund($1::uuid,$2,$3) AS response',[p.paymentId,p.refundReference,p.transactionId])!==true)return false;
    await provider('/refund','POST',{transaction:p.reference,amount:1000,currency:'ZAR',reference:p.refundReference,
     merchant_note:'Teyza listing verification refund'});
    list=await provider(path);
   }
   // A dispatch recorded locally but not found at the provider must be
   // surfaced for reconciliation, never silently retried with a new reference.
   if(!Array.isArray(list)||list.length!==1)throw fail(409);
   const f=list[0],tx=numeric(typeof f.transaction==='object'?f.transaction?.id:f.transaction);
   if(f.reference!==p.refundReference||f.domain!==environment||f.amount!==1000||f.currency!=='ZAR'||tx!==p.transactionId)throw fail(409);
   if(['failed','needs-attention','needs_attention'].includes(f.status))throw fail(409);
   if(f.status!=='processed')return false;
   return await call('SELECT teyza_registration.card_record_refunded($1::uuid,$2,$3) AS response',[p.paymentId,p.refundReference,p.transactionId])===true;
  }
  return false;
 }
 // Reconcile only durable server-selected references, never request inputs.
 let sweeping=false;
 async function sweep(){
  assertEnabled();if(sweeping)return {examined:0,advanced:0,needsReview:0};sweeping=true;
  try{
   const rows=(await db.query('SELECT teyza_registration.card_reconcile_candidates($1) AS response',[environment])).rows;
   if(!Array.isArray(rows)||rows.length>10)throw fail(503);
   let advanced=0,needsReview=0;
   for(const r of rows){try{if(await reconcileOne(r.response))advanced++;}catch{needsReview++;}}
   return {examined:rows.length,advanced,needsReview};
  }finally{sweeping=false;}
 }
 return {start,lookup,sweep};
}
module.exports={createPaystackVerification,TERMS};
