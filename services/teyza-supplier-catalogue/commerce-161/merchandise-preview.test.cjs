'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{projectMerchandise,needsBrandReview}=require('./merchandise-preview.cjs');
const now=Date.parse('2026-12-24T07:00:00Z'),stamp=new Date(now).toISOString(),expiresAt=new Date(now+600000).toISOString(),key='a'.repeat(64),fingerprint='b'.repeat(64),parentGroup='c'.repeat(64);
const preview={id:key,title:'Fixture bag',category:'Fashion',imageUrl:'https://teyza.co.za/supplier-catalogue-images/'+'d'.repeat(64)+'.jpg',published:true,orderable:false,source:'approved_supplier_preview',validUntil:expiresAt};
const baseline={schema:1,scope:'public_supplier_catalogue',orderable:false,entries:[],previewPublicationAllowed:true,previews:[preview],indicativeOffers:[{freightCents:99999}],indicativePublicationAllowed:true};
const grant={schema:1,enabled:true,fxCents:1800,paymentFeeBps:334,fixedFeeCents:115,marginBps:2500,importPending:true,entries:[{key,fingerprint,parentGroup,expiresAt}]};
const row={key,fingerprint,review:'pending',data:{key,provider:'cj',mode:'live',currency:'USD',title:preview.title,category:preview.category,stockQuantity:53,unitCostCents:531,observedAt:stamp,shipping:{costCents:999999}}};
test('merchandise estimate never uses historical freight, not a payable offer',()=>{
 const j=projectMerchandise(baseline,grant,[row],now),r=j.merchandiseOffers[0];
 assert.equal(j.indicativeOffers,undefined);assert.equal(r.priceScope,'item_only_delivery_live');assert.equal(r.orderable,false);assert.equal(r.checkoutCandidate,false);
 assert.equal(r.freightCents,undefined);assert.equal(r.postalCode,undefined);assert.equal(r.transitDays,undefined);
 assert.equal(r.priceCents,projectMerchandise(baseline,grant,[{...row,data:{...row.data,shipping:{costCents:1}}}],now).merchandiseOffers[0].priceCents);
});
test('no stale stock or unapproved fingerprint, and branded previews are withheld',()=>{
 assert.equal(projectMerchandise(baseline,grant,[{...row,data:{...row.data,observedAt:'2020-01-01'}}],now).merchandiseOffers,undefined);
 assert.equal(projectMerchandise(baseline,grant,[{...row,fingerprint:'e'.repeat(64)}],now).merchandiseOffers,undefined);
 assert.equal(needsBrandReview('PHOFAY Eyebrow Pencil 1PCS 01'),true);
 const r=projectMerchandise({...baseline,previews:[{...preview,title:'PHOFAY Eyebrow Pencil 1PCS 01'}]},grant,[row],now);
 assert.equal(r.previewPublicationAllowed,false);assert.equal(r.merchandiseOffers,undefined);
});

test('only explicitly approved manual policy candidates become checkout candidates, never publicly orderable',()=>{
 const manual={schema:1,enabled:true,mode:'manual_live',resaleAndImageRights:true,teyzaCoversImportOverageAndReturns:true,automaticSupplierDebits:false,expiresAt,offers:[{id:key,fingerprint,approved:true,expiresAt}]};
 const j=projectMerchandise(baseline,grant,[row],now,manual);assert.equal(j.merchandiseOffers[0].checkoutCandidate,true);assert.equal(j.merchandiseOffers[0].orderable,false);
 assert.equal(projectMerchandise(baseline,grant,[row],now,{...manual,automaticSupplierDebits:true}).merchandiseOffers[0].checkoutCandidate,false);
});
