'use strict';
// Non-deployed quote application boundary. All dependencies must be supplied by
// the trusted VPS composition root; no client controls a policy or supplier ID.
// This service does not create orders, initialize payments, or submit fulfilment.
const {createQuote}=require('./checkout-quote.cjs');
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const validId=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validInt=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;

function makeQuoteService({authenticate,readSettings,resolveApprovedOffer,call,saveQuote,clock=Date.now}){
 for(const dep of [authenticate,readSettings,resolveApprovedOffer,call,saveQuote,clock]){
  if(typeof dep!=='function') throw Error('Trusted quote dependencies required');
 }
 return async function quote({authorization,body}){
  const shopper=await authenticate(authorization);
  if(!shopper||shopper.shopper!==true||typeof shopper.uid!=='string'||
     shopper.uid.length<1||shopper.uid.length>128)throw Error('Authentication required');
  if(!exact(body,['productId','quantity','postalCode'])||!validId(body.productId)||
     !validInt(body.quantity,1,100)||typeof body.postalCode!=='string'||
     !/^\d{4}$/.test(body.postalCode))throw Error('Invalid quote request');
  const settings=await readSettings();
  if(settings?.checkoutEnabled!==true)throw Error('Supplier checkout disabled');
  const offer=await resolveApprovedOffer(body.productId,body.postalCode,body.quantity);
  if(!offer||offer.product?.id!==body.productId||offer.product?.approved!==true||
    !validInt(offer.validUntil,clock()+1,clock()+24*60*60*1000)||
    !validInt(offer.competitiveTotalCeilingCents,1,10000000)||
    offer.policy?.confirmed!==true||
    !validInt(offer.policy.paymentFeeBps,0,1000)||
    !validInt(offer.policy.fixedFeeCents,0,10000))throw Error('Approved commercial evidence required');
  const q=await createQuote({product:offer.product,quantity:body.quantity,
    postalCode:body.postalCode,policy:offer.policy,call,clock});
  if(q.totalCents>offer.competitiveTotalCeilingCents||q.totalCents>10000000||
    q.internal.marginBps<2500||Date.parse(q.expiresAt)<=clock()||
    offer.validUntil<=clock())throw Error('Quote no longer commercially eligible');
  // Bound expiry to the verified offer as well as the shipping quote.
  const expiresAt=new Date(Math.min(Date.parse(q.expiresAt),offer.validUntil)).toISOString();
  const stored=await saveQuote({
    quoteId:q.quoteId,shopperUid:shopper.uid,postalCode:q.postalCode,
    items:[{productId:q.productId,quantity:q.quantity}],subtotalCents:q.subtotalCents,
    shippingCents:q.shippingCents,importCents:q.importCents,totalCents:q.totalCents,
    estimatedArrivalFrom:q.estimatedArrivalFrom,estimatedArrivalTo:q.estimatedArrivalTo,expiresAt
  });
  if(stored!==q.quoteId)throw Error('Quote persistence failed');
  return {quoteId:q.quoteId,productId:q.productId,title:q.title,quantity:q.quantity,
    postalCode:q.postalCode,currency:q.currency,subtotalCents:q.subtotalCents,
    shippingCents:q.shippingCents,importCents:q.importCents,totalCents:q.totalCents,
    estimatedArrivalFrom:q.estimatedArrivalFrom,estimatedArrivalTo:q.estimatedArrivalTo,
    expiresAt};
 };
}
module.exports={makeQuoteService};
