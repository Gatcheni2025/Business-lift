'use strict';

const {quotePrice}=require('./pricing.cjs');
const {quoteDelivery}=require('./delivery.cjs');
const {randomUUID}=require('node:crypto');

function convertUSD(cents,fxCents){
 if(!Number.isSafeInteger(cents)||cents<0||
    !Number.isSafeInteger(fxCents)||
    fxCents<1||fxCents>100000)
  throw Error('Invalid currency conversion');

 return Number(
  (BigInt(cents)*BigInt(fxCents)+99n)/100n
 );
}

async function createQuote({
 product,
 quantity,
 postalCode,
 policy,
 call,
 clock=Date.now
}){
 if(!product||
    product.approved!==true||
    product.provider!=='cj'||
    product.currency!=='USD'||
    typeof product.vendorId!=='string'||
    !Number.isSafeInteger(product.unitCostCents)||
    product.unitCostCents<1)
  throw Error('Approved supplier product required');

 if(!policy||policy.confirmed!==true)
  throw Error('Confirmed commercial policy required');

 if(!Number.isSafeInteger(policy.importCents)||
    policy.importCents<0)
  throw Error('Confirmed import costs required');

 const delivery=await quoteDelivery({
  vid:product.vendorId,
  quantity,
  postalCode,
  originCountry:'CN'
 },{
  call,
  processingMinDays:policy.processingMinDays,
  processingMaxDays:policy.processingMaxDays,
  maxDeliveryDays:21,
  clock
 });

 const price=quotePrice({
  unitCostCents:convertUSD(
   product.unitCostCents,policy.fxCents
  ),
  quantity,
  shippingCents:convertUSD(
   delivery.shippingCents,policy.fxCents
  ),
  importCents:policy.importCents,
  marginBps:2500,
  paymentFeeBps:policy.paymentFeeBps,
  fixedFeeCents:policy.fixedFeeCents
 });

 return {
  quoteId:randomUUID(),
  productId:product.id,
  title:product.title,
  postalCode,
  quantity,
  currency:'ZAR',
  subtotalCents:price.subtotalCents,
  shippingCents:price.shippingCents,
  importCents:price.importCents,
  totalCents:price.totalCents,
  estimatedArrivalFrom:delivery.estimatedArrivalFrom,
  estimatedArrivalTo:delivery.estimatedArrivalTo,
  carrier:delivery.carrier,
  createdAt:delivery.quotedAt,
  expiresAt:delivery.expiresAt,
  internal:{
   landedCents:price.landedCents,
   paymentFeeCents:price.paymentFeeCents,
   contributionCents:price.contributionCents,
   marginBps:price.marginBps
  }
 };
}

module.exports={createQuote,convertUSD};
