'use strict';
// Reconcile ONLY the already completed sandbox transactions. No POST, refund,
// new charge, subscription, Firebase write, secret output or fabricated lease.
const VERIFY='TZL-c16a33c5040573241c1c184000cf9094';
const REFUND='TZLR-a6cea33de9500abb2da5f557ca63a92a';
const MONTHLY='TZL-7f092c7e8e5ab7d4fc526a51a519fcb8';
const PLAN='enhanced_listing_monthly';
const must=(ok,msg)=>{if(!ok)throw Error(msg);};
const meta=x=>typeof x?.metadata==='string'?JSON.parse(x.metadata):x?.metadata;
const isCustomer=v=>typeof v==='string'&&/^CUS_[A-Za-z0-9_-]{5,100}$/.test(v);
const time=x=>{const v=Date.parse(x?.paid_at||'');return Number.isFinite(v)?v:null;};
function assess(v,m,refunds){
 const a=meta(v),b=meta(m),rows=Array.isArray(refunds)?refunds:[],f=rows.length===1?rows[0]:null;
 const refundTx=typeof f?.transaction==='object'?f.transaction.id:f?.transaction;
 const checks={
  verificationReference:v?.reference===VERIFY,verificationTestMode:v?.domain==='test',verificationAmount:v?.amount===1000&&v?.currency==='ZAR',verificationCard:v?.channel==='card',verificationStatus:['success','reversed'].includes(v?.status),reusableCard:v?.authorization?.reusable===true&&v?.authorization?.channel==='card',
  refundExact:f?.reference===REFUND&&f?.domain==='test'&&f?.amount===1000&&f?.currency==='ZAR'&&Number.isSafeInteger(v?.id)&&refundTx===v.id,refundProcessed:f?.status==='processed',
  monthlyReference:m?.reference===MONTHLY,monthlyTestMode:m?.domain==='test',monthlyAmount:m?.amount===9900&&m?.currency==='ZAR',monthlyCard:m?.channel==='card',monthlySuccess:m?.status==='success',
  sameCustomer:isCustomer(v?.customer?.customer_code)&&v.customer.customer_code===m?.customer?.customer_code,
  sameEmail:typeof v?.customer?.email==='string'&&v.customer.email.toLowerCase()===String(m?.customer?.email||'').toLowerCase(),
  metadataMatches:a?.purpose==='enhanced_listing_card_verification'&&b?.purpose==='enhanced_listing_monthly'&&a.planId===PLAN&&b.planId===PLAN&&typeof a.ownerUid==='string'&&/^listing-sandbox-[a-f0-9]{12}$/.test(a.ownerUid)&&a.ownerUid===b.ownerUid,
  sameAuthorization:typeof v?.authorization?.authorization_code==='string'&&v.authorization.authorization_code===m?.authorization?.authorization_code,
  sameCardSignature:typeof v?.authorization?.signature==='string'&&v.authorization.signature===m?.authorization?.signature,
  monthlyAfterVerification:time(v)!==null&&time(m)!==null&&time(m)>=time(v)
 };
 const failed=Object.entries(checks).filter(([,v])=>v!==true).map(([k])=>k);
 return {status:'EXISTING_LISTING_TEST_RECONCILIATION',checks,failed,verificationPaidAt:time(v)!==null?new Date(time(v)).toISOString():null,monthlyPaidAt:time(m)!==null?new Date(time(m)).toISOString():null,providerRefundStatus:typeof f?.status==='string'&&['processed','pending','processing','failed','needs-attention'].includes(f.status)?f.status:'unconfirmed',providerEvidenceMatches:failed.length===0,originalApprovalAndRequestTimestampRecovered:false,internalBillingAcceptanceVerified:false,note:'The original in-memory approval and monthly lease timestamps were not persisted. Provider evidence cannot reconstruct those exact timestamps. Do not weaken the paid-period guard, mark a live entitlement paid or repeat either charge. A failed sameAuthorization/sameCardSignature check is diagnostic, not a reason to bypass validation.',requests:'GET only',newCharges:0,newRefunds:0,productionWrites:0};
}
async function run({key,send=fetch}){
 must(/^sk_test_[A-Za-z0-9_]+$/.test(key||''),'Only a Paystack TEST secret key is accepted.');
 async function get(p){
  const url=new URL(p,'https://api.paystack.co');must(url.origin==='https://api.paystack.co','Unexpected provider origin.');
  let result;
  try{
   const response=await send(url.toString(),{method:'GET',headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(30000)});
   result=await response.json();must(response.ok&&result?.status===true&&result.data!=null,'Provider did not confirm read.');
  }catch{throw Error('Read-only provider lookup failed. Inspect the TEST dashboard; do not repeat charges or refunds.');}
  return result.data;
 }
 const [v,m,refunds]=await Promise.all([get('/transaction/verify/'+encodeURIComponent(VERIFY)),get('/transaction/verify/'+encodeURIComponent(MONTHLY)),get('/refund?reference='+encodeURIComponent(REFUND))]);
 return assess(v,m,refunds);
}
module.exports={VERIFY,REFUND,MONTHLY,assess,run};
if(require.main===module){
 if(process.argv.length!==2){console.error('Read-only diagnostic accepts no arguments.');process.exitCode=1;}
 else run({key:process.env.TEYZA_LISTING_PAYSTACK_TEST_KEY}).then(r=>console.log(JSON.stringify(r,null,2))).catch(()=>{console.error('Test reconciliation stopped. Check the TEST key and provider dashboard; no charge or refund was initiated.');process.exitCode=1;});
}
