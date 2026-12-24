'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{shortlist,assess}=require('./commercial-shortlist.cjs');
const now=Date.parse('2026-12-23T12:00:00Z'),stamp=new Date(now).toISOString(),fingerprint='a'.repeat(64);
const item=(vendorId)=>({vendorId,provider:'cj',mode:'live',currency:'USD',title:'Phone stand',category:'Phone accessories',
 fingerprint,unitCostCents:420,stockQuantity:20,observedAt:stamp,
 shipping:{currency:'USD',country:'ZA',quantity:1,postalCode:'4001',costCents:1738,maximumDays:13,quotedAt:stamp}});
const evidence=(vendorId,parentId='p1')=>({vendorId,parentId,fingerprint,parentVerified:true,parentObservedAt:stamp,parentEvidence:'supplier-parent-response-verified',
 resaleEvidence:'resale-agreement-version-1',imageRightsEvidence:'image-license-version-1',returnsEvidence:'supplier-returns-policy',importCostEvidence:'broker-cost-confirmation',
 policyConfirmed:true,costsObservedAt:stamp,fxCents:1800,importCents:9711,paymentFeeBps:334,fixedFeeCents:115,processingMinDays:1,processingMaxDays:3,
 benchmark:{sameVariantAndDelivered:true,postalCode:'4001',observedAt:stamp,priceCents:70000,reference:'retailer-quote-evidence'}});
test('expensive shipping can qualify when total is competitive and margin is sufficient',()=>{
 const r=assess(item('v1'),evidence('v1'),now);
 assert.equal(r.eligible,true);assert.equal(r.totalCents,67919);assert.equal(r.marginBps,2500);assert.equal(r.deliveryMaximumDays,16);
});
test('one unique parent counts once, never inflates target or marks orderable',()=>{
 const r=shortlist([item('v1'),item('v2'),item('v3')],[evidence('v1'),evidence('v2'),evidence('v3','p2')],{now});
 assert.equal(r.qualifiedVariants,3);assert.equal(r.qualifiedDistinctParents,2);assert.equal(r.shortfall,48);
 assert.equal(r.selected.length,2);assert.equal(r.publicationAllowed,false);assert.equal(r.orderable,false);
});
test('missing or mismatched evidence and unsuitable shipping/stock fail closed',()=>{
 const p=item('v1'),e=evidence('v1');
 assert.equal(assess(p,null,now).reason,'exact_parent_identity_required');
 assert.equal(assess(p,{...e,fingerprint:'b'.repeat(64)},now).eligible,false);
 assert.equal(assess(p,{...e,imageRightsEvidence:'placeholder'},now).eligible,false);
 assert.equal(assess(p,{...e,processingMaxDays:10},now).reason,'delivery_exceeds_21_days');
 assert.equal(assess({...p,stockQuantity:9},e,now).eligible,false);
 assert.equal(assess({...p,observedAt:'2020-01-01'},e,now).eligible,false);
 assert.equal(assess(p,{...e,benchmark:{...e.benchmark,priceCents:60000}},now).reason,'above_comparable_sa_total');
 assert.equal(assess(p,{...e,benchmark:{...e.benchmark,postalCode:'3201'}},now).eligible,false);
});
test('refuses duplicated variants or evidence',()=>{
 assert.throws(()=>shortlist([item('v1'),item('v1')],[evidence('v1')],{now}));
 assert.throws(()=>shortlist([item('v1')],[evidence('v1'),evidence('v1')],{now}));
});
