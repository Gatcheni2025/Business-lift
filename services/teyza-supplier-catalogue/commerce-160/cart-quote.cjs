'use strict';
// Server-owned line items and delivery address. Only trusted evidence adapters
// may supply commercial policy, CJ costs, and a full-address freight quote.
const {randomUUID,createHash}=require('node:crypto');
const {quotePrice}=require('../commerce-159/pricing.cjs');
const {convertUSD}=require('../commerce-159/checkout-quote.cjs');
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const text=(s,min,max)=>typeof s==='string'&&s===s.trim()&&s.length>=min&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s);
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const id=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const provinces=new Set(['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape']);
function address(raw){
 const k=['recipient','phone','line1','line2','city','province','postalCode','country'];
 if(raw&&Object.hasOwn(raw,'suburb')){
  k.push('suburb','addressType');
  if(!text(raw.suburb,2,100)||!['business','residential'].includes(raw.addressType))throw Error('Invalid suburb or address type');
 }
 if(!exact(raw,k)||!text(raw.recipient,2,100)||!/^\+27\d{9}$/.test(raw.phone||'')||
 !text(raw.line1,3,150)||!text(raw.line2,0,150)||!text(raw.city,2,80)||!provinces.has(raw.province)||
 !/^\d{4}$/.test(raw.postalCode||'')||raw.country!=='ZA')throw Error('Valid South African delivery address required');
 return Object.fromEntries(k.map(x=>[x,raw[x]]));
}
function addressHash(a){return createHash('sha256').update(JSON.stringify(address(a))).digest('hex');}
const fail=message=>Object.assign(Error(message),{status:409});
function cart(raw){
 if(!Array.isArray(raw)||raw.length<1||raw.length>10)throw Error('Invalid cart');
 const ids=new Set(),out=[];
 for(const x of raw){
  if(!exact(x,['productId','quantity'])||!id(x.productId)||!int(x.quantity,1,100)||ids.has(x.productId))throw Error('Invalid cart line');
  ids.add(x.productId);out.push(x);
 }
 if(out.reduce((s,x)=>s+x.quantity,0)>100)throw Error('Invalid cart quantity');
 return out;
}
const current=(e,now)=>int(e?.validUntil,now+1,now+86400000);
const byDay=(now,offset)=>new Date(Date.UTC(new Date(now).getUTCFullYear(),new Date(now).getUTCMonth(),new Date(now).getUTCDate()+offset)).toISOString().slice(0,10);
function makeCartQuote({resolveOffer,quoteAddress,readSettings,save,clock=Date.now,mode='test'}){
 for(const fn of [resolveOffer,quoteAddress,readSettings,save,clock])if(typeof fn!=='function')throw Error('Trusted cart dependencies required');
 return async function quote(shopper,request){
  if(!text(shopper?.uid,1,128)||!text(shopper?.email,3,254)||shopper.shopper!==true)throw Object.assign(Error('Verified account required'),{status:401});
  if(!exact(request,['items','address','supplierDataConsent'])||request.supplierDataConsent!==true)throw Object.assign(Error('Invalid cart request'),{status:400});
  let items,delivery;try{items=cart(request.items);delivery=address(request.address);}catch(e){throw Object.assign(e,{status:400});}
  if(mode==='live'&&items.length!==1)throw fail('Initial live supplier checkout supports one product per order.');
  if(!['test','live'].includes(mode))throw fail('Invalid checkout mode');
  const settings=await readSettings();
  if(settings?.checkoutEnabled!==true||(mode==='live'&&(settings.livePaymentsEnabled!==true||settings.fulfilmentEnabled!==true)))throw fail('Supplier checkout disabled');
  const start=clock(),lines=[];
  let unitSum=0,shippingSum=0,importSum=0,feeBps=null,fixed=null,validUntil=start+900000,competitive=0,from='',to='';
  for(const item of items){
   const e=await resolveOffer(item.productId,delivery,item.quantity);
   if(e?.product?.id!==item.productId||e.product?.provider!=='cj'||e.product?.approved!==true||
      e.product.currency!=='USD'||!int(e.product.unitCostCents,1,100000000)||!text(e.product.vendorId,1,200)||!text(e.product.title,1,300)||
      !id(e.fingerprint)||!current(e,clock())||e.policy?.confirmed!==true||
      !int(e.policy.fxCents,1,100000)||!int(e.policy.importCents,0,100000000)||
      !int(e.policy.paymentFeeBps,0,1000)||!int(e.policy.fixedFeeCents,0,10000)||
      !int(e.competitiveTotalCeilingCents,1,10000000))throw fail('Current commercial evidence required');
   if(feeBps!==null&&(feeBps!==e.policy.paymentFeeBps||fixed!==e.policy.fixedFeeCents))throw fail('Inconsistent merchant fee policy');
   feeBps=e.policy.paymentFeeBps;fixed=e.policy.fixedFeeCents;
   // This trusted adapter must quote the exact submitted SA address, including
   // city, postcode and warehouse, not a generic postal code or cached estimate.
   const freight=await quoteAddress({product:e.product,quantity:item.quantity,address:delivery,policy:e.policy});
   if(!freight||freight.addressHash!==addressHash(delivery)||freight.vendorId!==e.product.vendorId||
      freight.quantity!==item.quantity||freight.currency!=='USD'||!int(freight.stockQuantity,item.quantity,1000000000)||
      !int(freight.shippingCents,0,100000000)||freight.unitCostCents!==e.product.unitCostCents||
      !int(freight.validUntil,clock()+1,start+900000)||!date(freight.arrivalFrom)||!date(freight.arrivalTo)||
      freight.arrivalFrom<byDay(start,0)||freight.arrivalTo<freight.arrivalFrom||freight.arrivalTo>byDay(start,21))throw fail('Live stock or delivery unconfirmed');
   if(mode==='live'&&(e.policy.paidResaleConfirmed!==true||e.policy.importAndReturnsConfirmed!==true||e.policy.supplierBalanceApproved!==true||!text(freight.logisticName,1,100)||!text(freight.warehouseStorageId,1,200)||!int(freight.supplierPayableUsdCents,1,100000000)))throw fail('Live fulfilment evidence required');
   const unit=convertUSD(freight.unitCostCents,e.policy.fxCents),shipping=convertUSD(freight.shippingCents,e.policy.fxCents),extras=e.policy.importCents;
   const lineEstimate=quotePrice({unitCostCents:unit,quantity:item.quantity,shippingCents:shipping,importCents:extras,marginBps:2500,paymentFeeBps:feeBps,fixedFeeCents:fixed});
   if(lineEstimate.totalCents>e.competitiveTotalCeilingCents||lineEstimate.marginBps<2500)throw fail('Product is no longer competitive');
   unitSum+=unit*item.quantity;shippingSum+=shipping;importSum+=extras;competitive+=e.competitiveTotalCeilingCents;
   validUntil=Math.min(validUntil,e.validUntil,freight.validUntil);
   // Arrival of all items, which may be separate shipments; max dates, not
   // falsely claiming consolidated shipping or multiple parcels arriving together.
   from=from>freight.arrivalFrom?from:freight.arrivalFrom;to=to>freight.arrivalTo?to:freight.arrivalTo;
   lines.push({productId:item.productId,variantId:e.product.vendorId,fingerprint:e.fingerprint,title:e.product.title,quantity:item.quantity,
      maxSupplierLandedCents:lineEstimate.landedCents,arrivalFrom:freight.arrivalFrom,arrivalTo:freight.arrivalTo,
      ...(mode==='live'?{parentId:e.product.parentId,sku:e.product.sku,supplierUnitUsdCents:freight.unitCostCents,supplierPayableUsdCents:freight.supplierPayableUsdCents,logisticName:freight.logisticName,warehouseStorageId:freight.warehouseStorageId,supplierBalanceApproved:true,maxSupplierCnyCents:e.policy.maxSupplierCnyCents??null,usdToCnyMicros:e.policy.usdToCnyMicros??null}:{} )});
  }
  let totals;try{totals=quotePrice({unitCostCents:unitSum,quantity:1,shippingCents:shippingSum,importCents:importSum,marginBps:2500,paymentFeeBps:feeBps,fixedFeeCents:fixed});}catch{throw fail('Cart total exceeds permitted scope');}
  if(totals.totalCents>competitive||totals.totalCents>10000000||totals.marginBps<2500||validUntil<=clock())throw fail('Cart quote expired or uncompetitive');
  const q={quoteId:randomUUID(),shopperUid:shopper.uid,postalCode:delivery.postalCode,addressHash:addressHash(delivery),items:lines,
   subtotalCents:totals.subtotalCents,shippingCents:totals.shippingCents,importCents:totals.importCents,totalCents:totals.totalCents,
   estimatedArrivalFrom:from,estimatedArrivalTo:to,expiresAt:new Date(validUntil).toISOString()};
  if(await save(q)!==q.quoteId)throw fail('Quote persistence failed');
  return {quoteId:q.quoteId,items:lines.map(x=>({productId:x.productId,title:x.title,quantity:x.quantity,arrivalFrom:x.arrivalFrom,arrivalTo:x.arrivalTo})),
   currency:'ZAR',postalCode:q.postalCode,subtotalCents:q.subtotalCents,shippingCents:q.shippingCents,importCents:q.importCents,totalCents:q.totalCents,
   estimatedArrivalFrom:from,estimatedArrivalTo:to,expiresAt:q.expiresAt};
 };
}
module.exports={makeCartQuote,address,addressHash,cart};
