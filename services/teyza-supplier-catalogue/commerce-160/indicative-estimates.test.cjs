'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{projectEstimates}=require('./indicative-estimates.cjs');
const now=Date.parse('2026-12-24T07:00:00Z'),stamp=new Date(now).toISOString(),expiresAt=new Date(now+600000).toISOString();
const key='a'.repeat(64),fingerprint='b'.repeat(64),parentGroup='c'.repeat(64);
const preview={id:key,title:'Fixture bag',category:'Fashion',imageUrl:'https://teyza.co.za/supplier-catalogue-images/'+'d'.repeat(64)+'.jpg',published:true,orderable:false,source:'approved_supplier_preview',validUntil:expiresAt};
const baseline={schema:1,scope:'public_supplier_catalogue',orderable:false,entries:[],previewPublicationAllowed:true,previews:[preview]};
const grant={schema:1,enabled:true,fxCents:1800,paymentFeeBps:334,fixedFeeCents:115,marginBps:2500,importPending:true,entries:[{key,fingerprint,parentGroup,expiresAt}]};
const row={key,fingerprint,review:'pending',data:{key,provider:'cj',mode:'live',currency:'USD',title:preview.title,category:preview.category,stockQuantity:53,unitCostCents:531,observedAt:stamp,shipping:{country:'ZA',currency:'USD',quantity:1,costCents:1422,postalCode:'4001',maximumDays:13,estimatedDays:'7-13',quotedAt:stamp}}};
test('actual merchandise and freight used only for labelled estimate, no import or checkout promise',()=>{
 const r=projectEstimates(baseline,grant,[row],now)[0];
 assert.equal(r.totalBeforeImportCents,49218);assert.equal(r.priceCents+r.freightCents,r.totalBeforeImportCents);assert.equal(r.importPending,true);assert.equal(r.orderable,false);assert.equal(r.parentGroup,parentGroup);assert.equal(r.fingerprint,undefined);
});
test('expired images/preview grant, changed fingerprint, stale stock, existing approved price all exclude estimate',()=>{
 assert.equal(projectEstimates({...baseline,previews:[]},grant,[row],now).length,0);
 assert.equal(projectEstimates(baseline,grant,[{...row,fingerprint:'c'.repeat(64)}],now).length,0);
 assert.equal(projectEstimates(baseline,grant,[{...row,data:{...row.data,observedAt:'2020-01-01'}}],now).length,0);
 assert.equal(projectEstimates({...baseline,entries:[{id:key}]},grant,[row],now).length,0);
 assert.equal(projectEstimates(baseline,{...grant,enabled:false},[row],now).length,0);
});
