'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{recheck,sameProduct}=require('./refresh-existing-preview.cjs'),M=require('../manager.cjs'),{createHash}=require('node:crypto');
const p={key:createHash('sha256').update('cj\0live\0v1').digest('hex'),provider:'cj',mode:'live',currency:'USD',vendorId:'v1',sku:'sku1',title:'Crossbody bag',category:'Fashion bags',imageUrl:'https://cjdropshipping.com/a.jpg',shipping:{postalCode:'4001'}};
const call=async(route)=>{
 if(route.includes('variant'))return {vid:'v1',pid:'pid1',variantSku:'sku1',variantNameEn:p.title,variantImage:p.imageUrl,variantSellPrice:4.2};
 if(route.includes('stock'))return [{vid:'v1',countryCode:'CN',cjInventoryNum:12}];
 return [{logisticName:'Tracked',logisticAging:'7-13',totalPostageFee:17.38}];
};
test('exact existing preview refreshed without orderability or publication flag changes',async()=>{
 const c=await recheck(p,call);
 assert.equal(c.orderable,false);assert.equal(c.publicationAllowed,false);
 assert.equal(c.stockQuantity,12);assert.equal(c.shipping.maximumDays,13);assert.equal(c.shipping.postalCode,'4001');
 assert.ok(sameProduct(p,M.normalize(c,'cj','live')));
});
test('wrong variant, changed image, insufficient stock and excessive delivery are rejected',async()=>{
 for(const bad of [
  async route=>route.includes('variant')?{...await call(route),variantSku:'wrong'}:call(route),
  async route=>route.includes('variant')?{...await call(route),variantImage:'https://cjdropshipping.com/new.jpg'}:call(route),
  async route=>route.includes('stock')?[{vid:'v1',countryCode:'CN',cjInventoryNum:1}]:call(route),
  async route=>route.includes('freight')?[{logisticName:'Slow',logisticAging:'25-35',totalPostageFee:1}]:call(route),
 ])await assert.rejects(recheck(p,bad));
});
