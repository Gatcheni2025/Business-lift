'use strict';
// Private Admin-only review service. Bank details and identity numbers never
// leave this process except via TLS to Paystack; never returned to staff UI.
const {createDecipheriv,createHmac,timingSafeEqual}=require('node:crypto');
const adapter=require('./seller-settlement-provider.cjs');
const {canonical,checkSettlement}=require('./shopper-card-checkout.cjs');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const fail=status=>Object.assign(Error('Seller settlement review unavailable or requires reconciliation'),{status});
function norm(v){
 if(typeof v!=='string'||!v.trim()||v.length>200||/\p{C}/u.test(v))throw fail(409);
 return v.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');
}
function unseal(key,p){
 const sealed=Buffer.from(p.sealed,'base64');
 if(sealed.length<32||sealed.length>8192||sealed[0]!==1)throw fail(409);
 const d=createDecipheriv('aes-256-gcm',key,sealed.subarray(1,13));
 d.setAAD(Buffer.from('teyza-seller-bank-v1\0'+p.registrationId+'\0'+p.requestId));d.setAuthTag(sealed.subarray(13,29));
 const raw=Buffer.concat([d.update(sealed.subarray(29)),d.final()]);
 try{
  const x=JSON.parse(raw.toString('utf8'));
  if(x.consentVersion!=='teyza-bank-intake-v2'||x.termsAccepted!==true||x.policyId!==p.policyId||x.bankCode!==p.bankCode||
   typeof x.accountNumber!=='string'||!/^[0-9]{5,20}$/.test(x.accountNumber)||x.accountNumber.slice(-4)!==p.bankLast4||
   !['business','personal'].includes(x.accountType))throw fail(409);
  return {bankCode:x.bankCode,accountNumber:x.accountNumber,accountHolder:x.accountHolder,accountType:x.accountType};
 }finally{raw.fill(0);sealed.fill(0);}
}
function createSellerReview({db,secret,key,fingerprintKey,fetchImpl=globalThis.fetch,providerWritesEnabled=false}={}){
 if(!db||typeof db.query!=='function'||!Buffer.isBuffer(key)||key.length!==32||!Buffer.isBuffer(fingerprintKey)||fingerprintKey.length!==32||
 typeof secret!=='string'||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw fail(503);
 async function q(fn,args){return (await db.query('SELECT teyza_registration.'+fn+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS r',args)).rows[0]?.r;}
 function checked(r){if(r?.status!==200)throw fail([400,403,409].includes(r?.status)?r.status:503);return r.result;}
 async function provider(path,method='GET',body){
  const response=await fetchImpl('https://api.paystack.co'+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
   headers:{Authorization:'Bearer '+secret,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw fail(503);
  const r=await response.json();if(r?.status!==true||!r.data)throw fail(503);return r.data;
 }
 async function result(token,id,state,code=null,providerId=null){
  if(await q('seller_bank_review_result',[token,id,state,code,providerId])!==true)throw fail(409);
  return {state};
 }
 async function handle(token,d){
  if(!Buffer.isBuffer(token)||token.length!==32||!d||typeof d!=='object')throw fail(400);
  if(exact(d,['action'])&&d.action==='list'){
   const rows=await q('seller_bank_review_queue',[token]);
   if(!Array.isArray(rows))throw fail(503);return {rows,providerWritesEnabled,proofOfAccountRequired:true};
  }
  if(d.action==='proof_read'&&exact(d,['action','id'])&&uuid(d.id)){
   const p=checked(await q('seller_bank_proof_read',[token,d.id]));
   if(!p||p.requestId!==d.id||!uuid(p.registrationId)||!/^[a-f0-9]{64}$/.test(p.proofFingerprint))throw fail(409);
   const sealed=Buffer.from(p.sealedProof,'base64');
   if(sealed.length<157||sealed.length>245789||sealed[0]!==1)throw fail(409);
   let raw;
   try{
    const aad=Buffer.from('teyza-bank-proof-v1\0'+p.registrationId+'\0'+p.requestId);
    const dec=createDecipheriv('aes-256-gcm',key,sealed.subarray(1,13));
    dec.setAAD(aad);dec.setAuthTag(sealed.subarray(13,29));
    raw=Buffer.concat([dec.update(sealed.subarray(29)),dec.final()]);
    const h=createHmac('sha256',key).update('proof-v1\0').update(aad).update(raw).digest();
    if(!timingSafeEqual(h,Buffer.from(p.proofFingerprint,'hex'))||raw[0]!==255||raw[1]!==216||raw.at(-2)!==255||raw.at(-1)!==217)throw fail(409);
    // Authenticated independent Admin only; no public URL or automatic
    // provider upload. The returned JPEG is the explicit account proof.
    return {state:'proof_available',imageBase64:raw.toString('base64'),proofFingerprint:p.proofFingerprint,approved:p.approved===true};
   }finally{sealed.fill(0);raw?.fill(0);}
  }
  if(d.action==='proof_approve'&&exact(d,['action','id','proofFingerprint','confirm'])&&uuid(d.id)&&/^[a-f0-9]{64}$/.test(d.proofFingerprint)&&d.confirm===true){
   if(await q('seller_bank_proof_approve',[token,d.id,d.proofFingerprint,true])!==true)throw fail(409);
   return {state:'proof_approved'};
  }
  const a=d.action;
  if(!uuid(d.id)||d.confirm!==true||!['validate','create','link','reject'].includes(a))throw fail(400);
  if(a==='validate'){
   if(!exact(d,['action','id','confirm','documentType','documentNumber','feeAuthorized'])||d.feeAuthorized!==true||
   !['identityNumber','passportNumber','businessRegistrationNumber'].includes(d.documentType)||
   typeof d.documentNumber!=='string'||!/^[A-Za-z0-9 /-]{3,40}$/.test(d.documentNumber))throw fail(400);
  }else if(!exact(d,['action','id','confirm']))throw fail(400);
  if(['validate','create'].includes(a)&&providerWritesEnabled!==true)throw fail(503);
  const claimed=checked(await q('seller_bank_review_claim',[token,d.id,a,true]));
  if(a==='reject')return claimed;
  const b=unseal(key,claimed);
  const p={...claimed,...b,ownerConsentVerified:true,independentEvidenceVerified:true};
  delete p.sealed;
  if(a==='validate'){
   // Claim committed before the potentially billable request. Any uncertain
   // response remains claimed; never automatically repeat a charged request.
   const payload=adapter.validationRequest({...p,validationClaimed:true,validationFeeAuthorized:true,documentType:d.documentType,documentNumber:d.documentNumber});
   const v=await provider('/bank/validate','POST',payload);
   return result(token,d.id,adapter.validationAccepted(v)?'validation_passed':'validation_failed');
  }
  if(a==='create'){
   const payload=adapter.subaccountRequest({...p,subaccountCreationClaimed:true},{verified:true,accountHolderMatch:true,accountOpen:true,accountAcceptsCredits:true});
   const data=await provider('/subaccount','POST',payload);
   const created=adapter.subaccountCreated(p,data);
   return result(token,d.id,'provider_review_required',created.subaccountCode,created.providerId);
  }
  // A provider GET must independently confirm the precise destination.
  if(typeof p.providerCode!=='string'||!/^ACCT_[A-Za-z0-9]{1,100}$/.test(p.providerCode)||!Number.isSafeInteger(p.providerId)||p.providerId<1)throw fail(409);
  const s=await provider('/subaccount/'+p.providerCode);
  if(!s||s.id!==p.providerId||s.subaccount_code!==p.providerCode||s.account_number!==b.accountNumber||
    norm(s.account_name)!==norm(b.accountHolder)||norm(s.business_name)!==norm(p.businessName))throw fail(409);
  const list=await provider('/bank?currency=ZAR&enabled_for_verification=true');
  if(!Array.isArray(list)||!list.some(x=>x.active===true&&x.currency==='ZAR'&&x.code===b.bankCode&&norm(x.name)===norm(s.settlement_bank)))throw fail(409);
  const record={domain:'live',currency:'ZAR',id:s.id,code:s.subaccount_code,integration:s.integration,
   bank:s.bank,bankName:norm(s.settlement_bank),holder:norm(s.account_name),account:s.account_number,
   business:norm(s.business_name),commissionBps:p.commissionBps,settlement:'AUTO'};
  const fp=createHmac('sha256',fingerprintKey).update('provider-v1\0').update(canonical(record)).digest('hex');
  const bankFp=createHmac('sha256',fingerprintKey).update('bank-v1\0').update(canonical({bank:s.bank,account:s.account_number})).digest('hex');
  // Reuse identical checkout-time verification; an unverified Paystack
  // subaccount is never accepted merely because bank validation succeeded.
  checkSettlement({subaccount:p.providerCode,subaccountId:p.providerId,settlementFingerprint:fp,
   amountCents:10000,platformCents:p.commissionBps},s,fingerprintKey);
  if(await q('seller_bank_review_link',[token,d.id,p.providerCode,p.providerId,fp,bankFp,b.accountNumber.slice(-4),p.commissionBps,new Date().toISOString()])!==true)throw fail(409);
  return {state:'linked'};
 }
 return {handle};
}
module.exports={createSellerReview,unseal};
