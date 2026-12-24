'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{targets,identify}=require('./parent-report.cjs');
const now=Date.parse('2026-12-23T12:00:00Z'),stamp=new Date(now).toISOString();
function p(i){return {provider:'cj',mode:'live',currency:'USD',vendorId:'v'+i,sku:'s'+i,title:'Phone stand',category:'Phone accessories',fingerprint:'a'.repeat(64),unitCostCents:100,stockQuantity:20,observedAt:stamp,review:'pending',shipping:{currency:'USD',country:'ZA',quantity:1,postalCode:'4001',costCents:600,maximumDays:10,quotedAt:stamp}};}
test('fresh high freight variants are eligible for parent lookup; stale or low stock not',()=>{
 const r=targets([p(1),{...p(2),stockQuantity:9},{...p(3),observedAt:'2020-01-01'}],now);
 assert.equal(r.logisticallyPotential,1);assert.equal(r.selected[0].vendorId,'v1');
});
test('allows at most 110 requests and de-duplicates exact supplier parent lookups',async()=>{
 const rows=Array.from({length:120},(_,i)=>p(i));
 const r=await identify(rows,async vid=>({vid,variantSku:'s'+vid.slice(1),pid:'p'+Math.floor(Number(vid.slice(1))/2)}),now);
 assert.equal(r.attempted,110);assert.equal(r.verifiedVariants,110);assert.ok(r.verifiedDistinctParents<=60);
 assert.equal(r.orderable,false);assert.equal(r.commercialApproval,false);
});
test('mismatched SKU cannot establish a parent and error stops lookups',async()=>{
 const r=await identify([p(1),p(2),p(3)],async vid=>{if(vid==='v2')throw Error('rate limit');return {vid,variantSku:'wrong',pid:'p1'};},now);
 assert.equal(r.attempted,2);assert.equal(r.verifiedDistinctParents,0);assert.equal(r.identityUnconfirmed,1);assert.equal(r.stopped,true);
});
