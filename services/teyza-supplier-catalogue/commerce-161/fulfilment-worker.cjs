'use strict';
// Composes the live supplier adapter with the restricted PostgreSQL work
// journal. Never auto-starts. Call only from dedicated authorised VPS worker,
// not the public HTTP process. Live debit opt-ins default to false.
const {createCjLiveFulfilment}=require('../commerce-159/cj-live-fulfilment-159.cjs');
const {createPgFulfilmentJournal}=require('./pg-fulfilment-journal.cjs');
const {addressHash}=require('../commerce-160/cart-quote.cjs');
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const reason=r=>typeof r==='string'&&/^[a-z0-9_]{3,120}$/.test(r)?r:'manual_fulfilment_review_required';
function formatAddress(a){return {countryCode:a.country,recipientName:a.recipient,phone:a.phone,postalCode:a.postalCode,province:a.province,city:a.city,line1:a.line1,line2:a.line2};}
function workerOrder(w){
 if(!w||!Array.isArray(w.items)||w.items.length!==1||w.items[0]?.supplierBalanceApproved!==true||addressHash(w.deliveryAddress)!==w.addressHash)
  throw Error('Live fulfilment policy requires one approved exact address-bound product');
 const i=w.items[0];
 if(!int(i.supplierUnitUsdCents,1,100000000)||!int(i.supplierPayableUsdCents,i.supplierUnitUsdCents*i.quantity,100000000)||
  !i.warehouseStorageId||!i.logisticName)throw Error('Frozen supplier quote evidence missing');
 return {mode:'live',liveOrderApproved:true,supplierBalanceApproved:true,orderId:w.orderId,
  items:[{vid:i.variantId,quantity:i.quantity,approved:true,unitSupplierUsdCents:i.supplierUnitUsdCents}],
  address:formatAddress(w.deliveryAddress),offerFingerprint:i.fingerprint,addressHash:w.addressHash,
  quoteExpiresAt:Date.parse(w.quoteExpiresAt),customerTotalCents:w.customerTotalCents,customerPaymentRef:w.customerPaymentRef,
  customerTransactionId:w.customerTransactionId,maxSupplierUsdCents:i.supplierPayableUsdCents,
  maxSupplierCnyCents:i.maxSupplierCnyCents??null,usdToCnyMicros:i.usdToCnyMicros??null,
  fromCountryCode:'CN',warehouseStorageId:i.warehouseStorageId,logisticName:i.logisticName};
}
function makeWorker({pool,paystack,resolveOffer,quoteAddress,cjAccessToken,fetchImpl,allowLiveCreate=false,allowLiveBalancePayment=false,clock=Date.now}){
 if(paystack?.mode!=='live'||typeof resolveOffer!=='function'||typeof quoteAddress!=='function')throw Error('Trusted live worker dependencies required');
 const store=createPgFulfilmentJournal(pool);
 const verifyCustomerPaid=async o=>paystack.verify({reference:o.customerPaymentRef,amount:o.customerTotalCents,currency:'ZAR',mode:'live'});
 const revalidate=async o=>{
  const w=await store.work(o.orderId);
  if(!w||w.orderStatus!=='paid'||w.items?.length!==1||w.customerPaymentRef!==o.customerPaymentRef||w.customerTransactionId!==o.customerTransactionId||
    addressHash(w.deliveryAddress)!==o.addressHash||w.items[0]?.fingerprint!==o.offerFingerprint)throw Error('Immutable paid order changed');
  const item=w.items[0],offer=await resolveOffer(item.productId,w.deliveryAddress,item.quantity);
  if(!offer||offer.fingerprint!==o.offerFingerprint||offer.product.vendorId!==item.variantId||
    !offer.policy?.confirmed||offer.policy.paidResaleConfirmed!==true||offer.policy.importAndReturnsConfirmed!==true||offer.policy.supplierBalanceApproved!==true)throw Error('Product approval expired');
  const current=await quoteAddress({product:offer.product,quantity:item.quantity,address:w.deliveryAddress,policy:offer.policy});
  if(current.addressHash!==o.addressHash||current.warehouseStorageId!==o.warehouseStorageId||current.logisticName!==o.logisticName||
   current.unitCostCents!==item.supplierUnitUsdCents||current.supplierPayableUsdCents>o.maxSupplierUsdCents)throw Error('Supplier address, carrier or cost changed');
  return {approved:true,offerFingerprint:offer.fingerprint,addressHash:o.addressHash,address:formatAddress(w.deliveryAddress),
   items:[{vid:item.variantId,quantity:item.quantity,approved:true,unitSupplierUsdCents:current.unitCostCents,stock:current.stockQuantity,
    warehouseVerified:true,warehouseCountryCode:'CN',warehouseStorageId:current.warehouseStorageId}],fromCountryCode:'CN',warehouseStorageId:current.warehouseStorageId,
   logisticName:current.logisticName,recheckedAt:clock(),expiresAt:Math.min(current.validUntil,offer.validUntil,o.quoteExpiresAt),cjPayableUsdCents:current.supplierPayableUsdCents,usdToCnyMicros:offer.policy.usdToCnyMicros};
 };
 const cj=createCjLiveFulfilment({runtimeMode:allowLiveCreate&&allowLiveBalancePayment?'live':'disabled',allowLiveCreate,allowLiveBalancePayment,
  accessToken:cjAccessToken,fetchImpl,journal:store.journal,withAccountLock:store.withAccountLock,verifyCustomerPaid,revalidate,clock});
 async function step(id){
  if(!allowLiveCreate||!allowLiveBalancePayment)return {state:'disabled'};
  let o;
  try{const w=await store.work(id);if(!w)return {state:'not_found'};o=workerOrder(w);}
  catch{await store.hold(id,'frozen_quote_evidence_missing');return {state:'paid_review'};}
  let r;
  try{r=await cj.advance(o);}catch(e){await store.hold(id,reason(e?.code));return {state:'requires_review'};}
  // Leave ambiguous payment claims in durable journal; review state permits
  // read-only reconciliation but cannot claim another external debit.
  if(r.requiresReview===true)await store.hold(id,reason(r.reason??r.code));
  return r;
 }
 return {step,pending:store.pending,mode:cj.mode};
}
module.exports={makeWorker,workerOrder};
