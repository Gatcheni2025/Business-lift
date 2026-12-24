'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{makeCartQuote,addressHash}=require('./cart-quote.cjs');
const now=Date.parse('2026-12-24T07:00:00Z'),clock=()=>now;
const addr={recipient:'Fixture Shopper',phone:'+27820000000',line1:'123 Fixture Road',line2:'',city:'Durban',province:'KwaZulu-Natal',postalCode:'4001',country:'ZA'};
const a='a'.repeat(64),b='b'.repeat(64),request={items:[{productId:a,quantity:1},{productId:b,quantity:1}],address:addr,supplierDataConsent:true};
const shopper={uid:'test-shopper',email:'fixture@example.invalid',shopper:true};
function fixture(overrides={}){
 let saved;const quote=makeCartQuote({clock,readSettings:async()=>({checkoutEnabled:true}),
 resolveOffer:async productId=>({product:{id:productId,provider:'cj',currency:'USD',unitCostCents:420,approved:true,vendorId:productId===a?'v1':'v2',title:'Fixture item'},fingerprint:'c'.repeat(64),validUntil:now+600000,competitiveTotalCeilingCents:70000,policy:{confirmed:true,fxCents:1800,importCents:9711,paymentFeeBps:334,fixedFeeCents:115}}),
 quoteAddress:async({product,quantity,address})=>({addressHash:addressHash(address),vendorId:product.vendorId,quantity,currency:'USD',stockQuantity:20,shippingCents:1738,unitCostCents:420,validUntil:now+900000,arrivalFrom:'2027-01-01',arrivalTo:'2027-01-09'}),
 save:async q=>(saved=q,q.quoteId),...overrides});return {quote,saved:()=>saved};
}
test('cart charges fee once, binds user and address, returns no supplier internals',async()=>{
 const f=fixture(),q=await f.quote(shopper,request),stored=f.saved();
 assert.equal(q.currency,'ZAR');assert.equal(q.totalCents,q.subtotalCents+q.shippingCents+q.importCents);assert.ok(q.totalCents<67919*2);
 assert.equal(stored.shopperUid,shopper.uid);assert.equal(stored.addressHash,addressHash(addr));assert.equal(stored.items[0].variantId,'v1');
 assert.equal(q.items[0].variantId,undefined);assert.equal(q.addressHash,undefined);
 assert.equal(q.expiresAt,'2026-12-24T07:10:00.000Z');
});
test('checkout disabled and duplicate products or tampered client totals fail',async()=>{
 await assert.rejects(fixture({readSettings:async()=>({checkoutEnabled:false})}).quote(shopper,request),/disabled/);
 for(const r of [{...request,totalCents:1},{...request,items:[request.items[0],request.items[0]]},{...request,address:{...addr,country:'CN'}}])await assert.rejects(fixture().quote(shopper,r));
});
test('wrong full-address quote or stock cannot be persisted',async()=>{
 const f=fixture({quoteAddress:async()=>({addressHash:'wild',vendorId:'v1',quantity:1,currency:'USD',stockQuantity:50})});
 await assert.rejects(f.quote(shopper,request),/unconfirmed/);assert.equal(f.saved(),undefined);
});
