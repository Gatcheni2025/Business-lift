'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),M=require('./manager.cjs'),C=require('./commercial.cjs'),Q=require('./qualification.cjs'),{report}=require('./readiness-152.cjs');
test('readiness excludes unconfirmed old inventory even if stored record was previously fresh; no invented prices or publication',()=>{
 const db=M.open(':memory:');C.init(db);
 try{
 const now=new Date().toISOString(),vid='v1',key=M.hash('cj\0live\0'+vid);
 const p={key,provider:'cj',mode:'live',vendorId:vid,sku:'S1',title:'Phone holder',category:'Phone accessories',imageUrl:'https://example.org/holder.jpg',unitCostCents:100,currency:'USD',stockQuantity:20,observedAt:now,shipping:{country:'ZA',postalCode:'4001',quantity:1,costCents:100,currency:'USD',carrier:'Carrier',estimatedDays:'7-12',maximumDays:12,quotedAt:now}};
 db.prepare('INSERT INTO products(key,provider,mode,observed,fingerprint,data) VALUES(?,?,?,?,?,?)').run(key,'cj','live',Date.parse(now),M.hash('row'),JSON.stringify(p));
 let r=report(db,{results:[{key,reason:'direct_warehouse_stock_unconfirmed'}],startedAt:now,snapshotAccepted:true},Q.rules());
 assert.equal(r.refreshed,0);assert.equal(r.commerciallyQualified,0);
 r=report(db,{results:[{key,reason:'refreshed',observedAt:now}],startedAt:now,snapshotAccepted:true},Q.rules());
 assert.equal(r.refreshed,1);assert.equal(r.products[0].preparedRetailZAR,null);assert.ok(r.products[0].blockers.includes('confirmed_pricing_required'));assert.equal(r.publicationAllowed,false);assert.equal(r.orderable,false);
 }finally{db.close();}
});
