'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('./manager.cjs'),C=require('./commercial.cjs'),P=require('./public-preview-157.cjs');
function fixture(){
 const db=M.open(':memory:');C.init(db);
 const now=new Date().toISOString();
 const p={id:M.hash('cj\0v151'),provider:'cj',vendorId:'v151',sku:'PRIVATE-SKU',title:'Phone stand',category:'Phone accessories',imageUrl:'https://example.invalid/private.jpg',unitCostCents:1000,currency:'USD',stockQuantity:25,shippingStatus:'quoted',shipping:{costCents:200,currency:'USD',country:'ZA',postalCode:'4001',quantity:1,carrier:'Private carrier',estimatedDays:'8-14',quotedAt:now},observedAt:now,sourceMode:'live',state:'review_required',orderable:false,publicationAllowed:false};
 M.ingest(db,'cj-live.json',JSON.stringify({schema:1,provider:'cj',mode:'live',observedAt:now,publicationAllowed:false,orderable:false,entries:[p]}));
 let row=db.prepare('SELECT * FROM products').get();
 const price=M.review(db,row.key,row.fingerprint,'prepared',{fxCents:1800,extraCents:1000,markupBps:2500,paymentFeeBps:334,fixedFeeCents:115,confirmed:true});
 price.benchmark={priceCents:100000,reference:'Private benchmark example',postalCode:'4001',observedAt:now,sameVariantAndDelivered:true};
 db.prepare('UPDATE products SET price=? WHERE key=?').run(JSON.stringify(price),row.key);
 row=db.prepare('SELECT * FROM products').get();
 const a={key:row.key,fingerprint:row.fingerprint,priceHash:M.hash(row.price),policyRevision:0,imageFile:'a'.repeat(64)+'.jpg',resaleEvidence:'approved contract',imageRightsEvidence:'licensed photo',returnsEvidence:'returns agreement',importCostEvidence:'landed invoice',expiresAt:new Date(Date.now()+3600000).toISOString()};
 return {db,row,price,approval:{schema:1,enabled:true,entries:[a]},options:{imageExists:()=>true}};
}
test('Approved public feed exposes only customer estimates and never inventory cost, SKU, private media, payment or purchasing',()=>{
 const {db,price,approval,options}=fixture();
 try{
 const publicData=P.project(db,approval,options);
 assert.equal(publicData.publicationAllowed,true);
 assert.equal(publicData.orderable,false);
 assert.equal(publicData.entries.length,1);
 const o=publicData.entries[0];
 assert.equal(o.totalCents,price.retailCents);
 assert.equal(o.deliveryCents,4600);
 assert.equal(o.priceCents+o.deliveryCents,o.totalCents);
 assert.equal(o.postalCode,'4001');assert.equal(o.orderable,false);
 assert.equal(o.imageUrl,'https://teyza.co.za/supplier-catalogue-images/'+approval.entries[0].imageFile);
 assert.doesNotMatch(JSON.stringify(publicData),/PRIVATE-SKU|example\.invalid|unitCost|stockQuantity|Private carrier|Evidence|fingerprint|priceHash|USD|benchmark/);
 }finally{db.close();}
});
test('Disabled, missing approval, changed price, image absent, changed policy and expired authorization never publish',()=>{
 const {db,approval,options}=fixture();
 try{
 for(const raw of [{schema:1,enabled:false,entries:[]},{schema:1,enabled:true,entries:[]},...['fingerprint','priceHash','policyRevision','expiresAt'].map(k=>({...approval,entries:[{...approval.entries[0],[k]:k==='policyRevision'?1:k==='expiresAt'?'2020-01-01T00:00:00Z':'b'.repeat(64)}]}))]){
 assert.deepEqual(P.project(db,raw,options).entries,[]);}
 assert.deepEqual(P.project(db,approval).entries,[]);
 assert.throws(()=>P.approvals({...approval,entries:[{...approval.entries[0],imageFile:'../../cj-api.key'}]}));
 }finally{db.close();}
});
test('Stale, low-stock, unprepared and sandbox records are not exposed',()=>{
 const {db,row,approval,options}=fixture();
 try{
 assert.deepEqual(P.project(db,approval,{...options,now:Date.now()+25*3600000}).entries,[]);
 db.prepare('UPDATE products SET review=? WHERE key=?').run('pending',row.key);
 assert.deepEqual(P.project(db,approval,options).entries,[]);
 db.prepare('UPDATE products SET review=?,mode=? WHERE key=?').run('prepared','sandbox',row.key);
 assert.deepEqual(P.project(db,approval,options).entries,[]);
 const p=JSON.parse(row.data);p.stockQuantity=2;
 db.prepare('UPDATE products SET mode=?,data=? WHERE key=?').run('live',JSON.stringify(p),row.key);
 assert.deepEqual(P.project(db,approval,options).entries,[]);
 }finally{db.close();}
});

test('Browse-only requires explicit media/listing approval, does not need a sale price, and exposes no quote',()=>{
 const {db,row}=fixture();
 try{
 db.prepare("UPDATE products SET review='pending',price=NULL WHERE key=?").run(row.key);
 const approval={schema:1,enabled:true,entries:[{key:row.key,fingerprint:row.fingerprint,imageFile:'a'.repeat(64)+'.jpg',listingEvidence:'confirmed preview listing rights',imageRightsEvidence:'confirmed picture rights',expiresAt:new Date(Date.now()+3600000).toISOString()}]};
 const opts={imageExists:()=>true};
 const p=P.projectPreviews(db,approval,opts).at(0);
 assert.ok(p);assert.equal(p.orderable,false);assert.equal(p.source,'approved_supplier_preview');
 assert.deepEqual(Object.keys(p).sort(),['id','title','category','source','imageUrl','published','orderable','validUntil'].sort());
 assert.deepEqual(P.projectPreviews(db,approval,{...opts,excludedIds:[row.key]}),[]);
 assert.deepEqual(P.projectPreviews(db,approval,{...opts,now:Date.now()+86400001}),[]);
 assert.deepEqual(P.projectPreviews(db,approval),[]);
 assert.deepEqual(P.projectPreviews(db,{...approval,enabled:false},opts),[]);
 assert.throws(()=>P.previewApprovals({...approval,entries:[{...approval.entries[0],imageRightsEvidence:''}]}));
 assert.deepEqual(P.projectPreviews(db,{...approval,entries:[{...approval.entries[0],fingerprint:'b'.repeat(64)}]},opts),[]);
 db.prepare("UPDATE products SET review='rejected' WHERE key=?").run(row.key);
 assert.deepEqual(P.projectPreviews(db,approval,opts),[]);
 }finally{db.close();}
});
