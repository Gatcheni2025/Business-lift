'use strict';
// Native-only owner authorization boundary. Deliberately unmounted until the
// corresponding SQL reservation, provider reconciliation and route tests pass.
const TERMS='teyza-selling-r99-monthly-v1',AMOUNT=9900;
const fail=status=>Object.assign(Error('Business selling unavailable.'),{status});
const uidShape=/^teyza-vps-phone-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function createNativeCommercePolicy({sessions,lookup,startSelling,ready=()=>false}={}){
 if(typeof sessions?.verify!=='function'||typeof lookup!=='function'||typeof startSelling!=='function'||typeof ready!=='function')throw Error('Native commerce dependencies required');
 return async({action,bearer,body={}}={})=>{
  try{
   if(ready()!==true)throw fail(503);
   if(!['native_business_status','native_selling_start'].includes(action))throw fail(404);
   const s=await sessions.verify(bearer,'owner');
   // Require a password-backed session, not just an OTP admission proof.
   if(s?.kind!=='owner'||!uidShape.test(s.uid??'')||!Number.isInteger(s.credentialVersion)||s.credentialVersion<1)throw fail(401);
   const owner=await lookup(s.uid);
   if(owner?.uid!==s.uid||typeof owner.businessApproved!=='boolean'||typeof owner.freeListingActive!=='boolean'||typeof owner.sellingActive!=='boolean'||typeof owner.sellingEligible!=='boolean')throw fail(403);
   if((owner.freeListingActive||owner.sellingEligible||owner.sellingActive)&&!owner.businessApproved||((owner.sellingEligible||owner.sellingActive)&&!owner.freeListingActive))throw fail(503);
   const billingVerified=owner.billingEmailVerified===true&&email(owner.billingEmail);
   if(action==='native_business_status'){
    if(!exact(body,[]))throw fail(400);
    return {status:200,result:{schema:1,businessApproved:owner.businessApproved,freeListingActive:owner.freeListingActive,
     sellingActive:owner.sellingActive,sellingAvailable:owner.sellingEligible&&!owner.sellingActive,
     billingEmailVerificationRequired:!billingVerified,
     listingMonthlyCents:0,sellingMonthlyCents:AMOUNT,currency:'ZAR',termsVersion:TERMS}};
   }
   if(!exact(body,['confirm','recurringConsent','termsVersion','billingEmail'])||body.confirm!==true||body.recurringConsent!==true||body.termsVersion!==TERMS||
      !email(body.billingEmail))throw fail(400);
   if(!owner.businessApproved||!owner.freeListingActive||!owner.sellingEligible||owner.sellingActive)throw fail(409);
   // Billing email is separate from the phone login. It must be independently
   // verified and bound to this owner before any provider call.
   if(!billingVerified||body.billingEmail.toLowerCase()!==owner.billingEmail.toLowerCase())throw fail(409);
   // The adapter MUST atomically recheck the canonical owner, free listing,
   // verified billing destination and history before claiming an idempotent
   // payment reference. No social identity or client-supplied amount.
   const payment=await startSelling({uid:s.uid,billingEmail:owner.billingEmail.toLowerCase(),termsVersion:TERMS,amountCents:AMOUNT,recurringConsent:true});
   if(payment?.amountCents!==AMOUNT||payment?.currency!=='ZAR'||!['initializing','pending'].includes(payment.state)||
      !/^TZG-[a-f0-9]{32}$/.test(payment.reference??'')||
      (payment.state==='pending'?!/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9/_-]+$/.test(payment.authorizationUrl??''):payment.authorizationUrl!==null))throw fail(503);
   return {status:200,result:{schema:1,reference:payment.reference,state:payment.state,authorizationUrl:payment.authorizationUrl,amountCents:AMOUNT,currency:'ZAR',sellingActive:false}};
  }catch(e){return {status:[400,401,403,404,409,429].includes(e?.status)?e.status:503,result:{schema:1,message:'Business selling unavailable. Check registration or contact Teyza.'}};}
 };
}
module.exports={createNativeCommercePolicy};
