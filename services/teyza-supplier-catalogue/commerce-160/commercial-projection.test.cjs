'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{project,makeOfferResolver}=require('./commercial-projection.cjs');
const now=Date.parse('2026-12-24T07:00:00Z'),stamp=new Date(now).toISOString(),key='a'.repeat(64),fingerprint='b'.repeat(64);
const p={key,provider:'cj',mode:'live',currency:'USD',vendorId:'v1',sku:'s1',title:'Phone stand',category:'Phone accessories',fingerprint,review:'pending',
 unitCostCents:420,stockQuantity:20,observedAt:stamp,shipping:{currency:'USD',country:'ZA',quantity:1,postalCode:'4001',costCents:1738,maximumDays:13,estimatedDays:'7-13',quotedAt:stamp}};
const e={vendorId:'v1',fingerprint,parentId:'parent',parentVerified:true,parentObservedAt:stamp,parentEvidence:'verified supplier parent result',resaleEvidence:'signed supplier resale terms',imageRightsEvidence:'signed supplier photo license',returnsEvidence:'approved returns terms',importCostEvidence:'confirmed duty and clearance costs',
 policyConfirmed:true,costsObservedAt:stamp,fxCents:1800,importCents:9711,paymentFeeBps:334,fixedFeeCents:115,processingMinDays:1,processingMaxDays:3,
 benchmark:{sameVariantAndDelivered:true,postalCode:'4001',observedAt:stamp,priceCents:70000,reference:'verified comparable retailer evidence'},imageFile:'c'.repeat(64)+'.jpg',expiresAt:new Date(now+600000).toISOString(),logistics:{confirmed:true}};
test('only commercial evidence and legitimate current image produces compatible priced feed without private data',()=>{
 const r=project({products:[p],evidence:[e],enabled:true,imageExists:()=>true,now});
 assert.equal(r.entries.length,1);const x=r.entries[0];
 assert.equal(x.totalCents,67919);assert.equal(x.priceCents+x.deliveryCents,x.totalCents);assert.equal(x.estimatedArrivalTo,'2027-01-09');assert.equal(x.orderable,false);assert.equal(x.vendorId,undefined);assert.equal(x.parentId,undefined);
 for(const bad of [{...e,resaleEvidence:null},{...e,fingerprint:'c'.repeat(64)},{...e,expiresAt:'2020-01-01'}])assert.equal(project({products:[p],evidence:[bad],enabled:true,imageExists:()=>true,now}).entries.length,0);
 assert.equal(project({products:[p],evidence:[e],imageExists:()=>true,now}).entries.length,0);
});
test('server must resolve the same currently published offer, postcode and quantity',async()=>{
 const resolve=makeOfferResolver({readProducts:async()=>[p],readEvidence:async()=>({enabled:true,offers:[e]}),imageExists:()=>true,clock:()=>now});
 assert.equal((await resolve(key,{postalCode:'4001'},1)).product.vendorId,'v1');
 assert.equal(await resolve(key,{postalCode:'3200'},1),null);assert.equal(await resolve(key,{postalCode:'4001'},2),null);
});
