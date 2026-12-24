'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {makeQuoteService}=require('./quote-service.cjs');
const clock=()=>Date.parse('2026-12-23T12:00:00Z');
const productId='a'.repeat(64);
const body={productId,quantity:1,postalCode:'4001'};
const offer={validUntil:clock()+600000,competitiveTotalCeilingCents:70000,
 product:{id:productId,title:'Fixture only',vendorId:'TEST-VID',provider:'cj',currency:'USD',unitCostCents:420,approved:true},
 policy:{confirmed:true,fxCents:1800,importCents:9711,paymentFeeBps:334,fixedFeeCents:115,processingMinDays:1,processingMaxDays:3}};
function fixture(overrides={}){
 const saved=[];
 const quote=makeQuoteService({
  authenticate:async token=>token==='verified-fixture'?{uid:'fixture-shopper',shopper:true}:null,
  readSettings:async()=>({checkoutEnabled:true}),
  resolveApprovedOffer:async(id,postal,qty)=>{
   assert.equal(id,productId);assert.equal(postal,'4001');assert.equal(qty,1);return offer;
  },
  call:async(route,parameters)=>{
   if(route==='/product/stock/queryByVid')return [{vid:'TEST-VID',countryCode:'CN',cjInventoryNum:20}];
   assert.equal(route,'/logistic/freightCalculate');assert.equal(parameters.body.zip,'4001');
   return [{logisticName:'Fixture carrier',logisticAging:'7-13',totalPostageFee:17.38}];
  },
  saveQuote:async record=>{saved.push(record);return record.quoteId;},clock,...overrides
 });
 return {quote,saved};
}
const request={authorization:'verified-fixture',body};
test('authenticated quote persists ownership and returns customer fields only',async()=>{
 const {quote,saved}=fixture();
 const q=await quote(request);assert.equal(q.totalCents,67919);
 assert.equal(q.estimatedArrivalTo,'2027-01-08');assert.equal(q.expiresAt,'2026-12-23T12:10:00.000Z');
 assert.equal(saved.length,1);assert.equal(saved[0].shopperUid,'fixture-shopper');
 assert.equal(q.internal,undefined);assert.equal(q.shopperUid,undefined);
 assert.equal(q.vendorId,undefined);assert.equal(q.carrier,undefined);
});
test('denies unauthenticated request and client price or shopper overrides',async()=>{
 const {quote,saved}=fixture();
 await assert.rejects(quote({...request,authorization:''}),/Authentication/);
 await assert.rejects(quote({...request,body:{...body,totalCents:1}}),/Invalid/);
 await assert.rejects(quote({...request,body:{...body,shopperUid:'other'}}),/Invalid/);
 assert.equal(saved.length,0);
});
test('rejects disabled checkout before supplier or database calls',async()=>{
 const {quote,saved}=fixture({readSettings:async()=>({checkoutEnabled:false}),call:async()=>{throw Error('Unexpected call');}});
 await assert.rejects(quote(request),/disabled/);assert.equal(saved.length,0);
});
test('rejects expired, unapproved or wrong product evidence',async()=>{
 for(const bad of [{...offer,validUntil:clock()},{...offer,product:{...offer.product,approved:false}},{...offer,product:{...offer.product,id:'b'.repeat(64)}}]){
  const {quote,saved}=fixture({resolveApprovedOffer:async()=>bad});
  await assert.rejects(quote(request),/Approved commercial/);assert.equal(saved.length,0);
 }
});
test('rejects freshly quoted totals exceeding competitive price ceiling',async()=>{
 const {quote,saved}=fixture({resolveApprovedOffer:async()=>({...offer,competitiveTotalCeilingCents:65000})});
 await assert.rejects(quote(request),/commercially eligible/);assert.equal(saved.length,0);
});
test('does not return a quote if persistence fails',async()=>{
 const {quote}=fixture({saveQuote:async()=>null});
 await assert.rejects(quote(request),/persistence failed/);
});
