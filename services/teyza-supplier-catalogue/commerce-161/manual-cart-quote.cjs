'use strict';
// Merchant-operated fulfilment: fresh CJ postcode freight, current verified
// stock, final ZAR price. No supplier order or balance payment API.
const {randomUUID}=require('node:crypto'),{address,addressHash}=require('../commerce-160/cart-quote.cjs'),{quotePrice}=require('../commerce-159/pricing.cjs'),{convertUSD}=require('../commerce-159/checkout-quote.cjs');
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const text=(s,max)=>typeof s==='string'&&s.length>=1&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s);
const opaque=x=>text(x,200)&&/^[A-Za-z0-9_{}.-]+$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const norm=x=>opaque(x)?x.toLowerCase().replace(/[{}-]/g,''):null;
const cents=v=>{const s=typeof v==='number'?String(v):v;if(typeof s!=='string'||!/^\d{1,7}(?:\.\d{1,2})?$/.test(s))return null;const [a,b='']=s.split('.');return Number(a)*100+Number((b+'00').slice(0,2));};
const day=(now,offset)=>new Date(Date.UTC(new Date(now).getUTCFullYear(),new Date(now).getUTCMonth(),new Date(now).getUTCDate()+offset)).toISOString().slice(0,10);
const fail=(status=409)=>Object.assign(Error('Supplier quote unavailable'),{status});
function approvedPolicy(raw,now=Date.now()){
 if(!raw||raw.schema!==1||raw.enabled!==true||raw.mode!=='manual_live'||raw.resaleAndImageRights!==true||raw.teyzaCoversImportOverageAndReturns!==true||
   raw.automaticSupplierDebits!==false||raw.fxBudgetCentsPerUsd!==1900||raw.marginBps!==2500||raw.feeBps!==334||raw.fixedFeeCents!==115||
   !int(raw.dailyOrderLimit,1,10)||!int(raw.maxOrderCents,100,300000)||!Number.isFinite(Date.parse(raw.expiresAt))||Date.parse(raw.expiresAt)<=now||
   !Array.isArray(raw.offers)||raw.offers.length>50)throw fail(503);
 const m=new Map();
 for(const o of raw.offers){
  if(!hex(o.id)||!hex(o.fingerprint)||m.has(o.id)||!opaque(o.vendorId)||!opaque(o.parentId)||!opaque(o.stockId)||norm(o.stockId)!==norm(o.warehouseStorageId)||!text(o.sku,80)||!text(o.title,300)||!text(o.carrier,100)||!Number.isFinite(Date.parse(o.expiresAt))||o.approved!==true)throw fail(503);
  if(Date.parse(o.expiresAt)>now)m.set(o.id,o);
 }
 return m;
}
async function quoteSupplier({lookup,o,delivery,clock=Date.now}){
 const start=clock(),v=await lookup('/product/variant/queryByVid',{query:{vid:o.vendorId,features:'enable_inventory'}});
 if(v?.vid!==o.vendorId||v.pid!==o.parentId||v.variantSku!==o.sku)throw fail();
 const stock=(v.inventories??[]).filter(x=>x.countryCode==='CN'&&String(x.verifiedWarehouse)==='1').flatMap(x=>x.stock??[]).filter(x=>norm(x.stockId)===norm(o.stockId));
 const unit=cents(v.variantSellPrice);
 if(stock.length!==1||!int(Number(stock[0].inventory),10,1e9)||!int(unit,100,500000))throw fail();
 const rates=await lookup('/logistic/freightCalculate',{body:{startCountryCode:'CN',endCountryCode:'ZA',zip:delivery.postalCode,storageIdList:[o.warehouseStorageId],shippingMode:2,products:[{vid:o.vendorId,quantity:1}]}});
 if(!Array.isArray(rates))throw fail();
 const result=rates.filter(r=>r.logisticName===o.carrier&&cents(r.totalPostageFee)!==null&&typeof r.logisticAging==='string'&&/^\d{1,2}(?:-\d{1,2})?$/.test(r.logisticAging));
 if(result.length!==1)throw fail();
 const r=result[0],shipping=cents(r.totalPostageFee),dates=r.logisticAging.split('-').map(Number),min=dates[0],max=dates.at(-1);
 // Merchant's preliminary delivery estimate includes a 2–5 calendar-day
 // processing allowance (not a confirmed supplier dispatch promise).
 if(min<1||max<min||max+5>21||!int(shipping,0,500000)||clock()-start>60000)throw fail();
 return {unit,shipping,arrivalFrom:day(start,min+2),arrivalTo:day(start,max+5),validUntil:start+600000};
}
function makeManualCartQuote({lookup,readPolicy,readSettings,save,clock=Date.now}){
 for(const f of [lookup,readPolicy,readSettings,save])if(typeof f!=='function')throw Error('Manual fulfilment dependencies missing');
 return async(shopper,request)=>{
  if(shopper?.shopper!==true||!text(shopper.uid,128)||!text(shopper.email,254))throw fail(401);
  if(!exact(request,['items','address','supplierDataConsent'])||request.supplierDataConsent!==true||!Array.isArray(request.items)||request.items.length!==1||!exact(request.items[0],['productId','quantity'])||!hex(request.items[0].productId)||request.items[0].quantity!==1)throw fail(400);
  let delivery;try{delivery=address(request.address);}catch{throw fail(400);}
  const s=await readSettings();if(!s.checkoutEnabled||!s.livePaymentsEnabled||!s.manualFulfilmentEnabled||s.fulfilmentEnabled)throw fail(503);
  const policy=await readPolicy(),now=clock(),o=approvedPolicy(policy,now).get(request.items[0].productId);
  if(!o)throw fail();
  const r=await quoteSupplier({lookup,o,delivery,clock});
  const u=convertUSD(r.unit,policy.fxBudgetCentsPerUsd),shipping=convertUSD(r.shipping,policy.fxBudgetCentsPerUsd);
  // This is a merchant-funded obligation priced as a provision in the fixed
  // customer total, not an assessed tariff. Teyza absorbs actual overruns.
  const reserve=Math.max(10000,Math.ceil(u*0.8)+5000);
  const amount=quotePrice({unitCostCents:u,quantity:1,shippingCents:shipping,importCents:reserve,marginBps:policy.marginBps,paymentFeeBps:policy.feeBps,fixedFeeCents:policy.fixedFeeCents});
  if(amount.totalCents>policy.maxOrderCents)throw fail();
  const validUntil=Math.min(r.validUntil,Date.parse(policy.expiresAt),Date.parse(o.expiresAt));
  if(validUntil<=clock())throw fail();
  const q={quoteId:randomUUID(),shopperUid:shopper.uid,postalCode:delivery.postalCode,addressHash:addressHash(delivery),items:[{productId:o.id,fingerprint:o.fingerprint,variantId:o.vendorId,sku:o.sku,parentId:o.parentId,title:o.title,quantity:1,maxSupplierLandedCents:amount.landedCents,supplierUnitUsdCents:r.unit,supplierPayableUsdCents:r.unit+r.shipping,warehouseStorageId:o.warehouseStorageId,logisticName:o.carrier,manualFulfilmentApproved:true,supplierBalanceApproved:false,arrivalFrom:r.arrivalFrom,arrivalTo:r.arrivalTo}],subtotalCents:amount.subtotalCents,shippingCents:amount.shippingCents,importCents:amount.importCents,totalCents:amount.totalCents,estimatedArrivalFrom:r.arrivalFrom,estimatedArrivalTo:r.arrivalTo,expiresAt:new Date(validUntil).toISOString()};
  if(await save(q)!==q.quoteId)throw fail(503);
  return {quoteId:q.quoteId,items:q.items.map(i=>({productId:i.productId,title:i.title,quantity:1,arrivalFrom:i.arrivalFrom,arrivalTo:i.arrivalTo})),currency:'ZAR',postalCode:q.postalCode,subtotalCents:q.subtotalCents,shippingCents:q.shippingCents,importCents:q.importCents,totalCents:q.totalCents,estimatedArrivalFrom:q.estimatedArrivalFrom,estimatedArrivalTo:q.estimatedArrivalTo,expiresAt:q.expiresAt,manualFulfilment:true,importProvisionIncluded:true,teyzaCoversImportOverage:true};
 };
}
module.exports={makeManualCartQuote,approvedPolicy,quoteSupplier};
