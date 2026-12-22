'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {bounded,selectTargets,review,MAX_TARGETS,MAX_VARIANTS,MAX_REQUESTS}=require('./sourcing-157.cjs');
const variant=(vid,price)=>({vid,pid:'parent-1',variantSku:'sku-'+vid,variantSellPrice:price,variantNameEn:'Crossbody bag '+vid,variantImage:'https://example.invalid/image.jpg'});
const row=(id,stock,title='Crossbody bag')=>({provider:'cj',mode:'live',vendorId:id,sku:'sku-'+id,title,stockQuantity:stock});
function mock({fail,duplicate=false}={}){
 const calls=[];
 const call=async(route,query,body)=>{
   calls.push({route,query,body});if(fail===route)throw Error('supplier_http_429');
   if(route==='/product/variant/queryByVid')return variant(query.vid,5);
   if(route==='/product/query')return {pid:'parent-1',productSku:'SPU1'};
   if(route==='/product/listV2')return {content:[{productList:[{id:'parent-1',nameEn:'Crossbody bag',oneCategoryName:'Fashion bags',saleStatus:3,authorityStatus:1}]}]};
   if(route==='/product/variant/query')return [variant('a',5),variant('b',6),variant('c',3)];
   if(route==='/product/stock/queryByVid')return [{vid:query.vid,countryCode:'CN',cjInventoryNum:query.vid==='a'?1:20},...(duplicate?[{vid:query.vid,countryCode:'CN',cjInventoryNum:30}]:[])];
   if(route==='/logistic/freightCalculate')return [{logisticName:'Slow',logisticAging:'12-50',totalPostageFee:1},{logisticName:'Ordinary',logisticAging:'7-13',totalPostageFee:4}];
   throw Error('unexpected_route');
 };return {call,calls};
}
test('Targets rank year-round stock first and paginate without duplicates',()=>{
 const rows=[row('x',50,'Christmas wreath'),row('a',1),row('b',113),...Array.from({length:8},(_,i)=>row('p'+i,11+i))];
 const first=selectTargets(rows),next=selectTargets(rows,MAX_TARGETS);
 assert.equal(first[0].vendorId,'b');assert.equal(next.at(-1).vendorId,'x');
 assert.equal(new Set([...first,...next].map(x=>x.vendorId)).size,rows.length);
 assert.throws(()=>selectTargets([rows[0],rows[0]]));assert.ok(MAX_TARGETS*(4+2*MAX_VARIANTS)+1<=MAX_REQUESTS);
});
test('Existing parent expanded, low stock saves freight call, viable carrier selected, duplicate parent skipped',async()=>{
 const m=mock(),r=await review([{vendorId:'a',sku:'sku-a'},{vendorId:'b',sku:'sku-b'}],m.call);
 assert.equal(r.entries.length,2);assert.deepEqual(r.entries.map(x=>x.vendorId),['c','b']);
 assert.ok(r.entries.every(x=>x.orderable===false&&x.publicationAllowed===false&&x.shipping.carrier==='Ordinary'));
 assert.equal(r.reasons.below_stock_threshold_no_freight_call,1);
 assert.equal(r.reasons.parent_already_checked,1);
 assert.equal(m.calls.filter(x=>x.route==='/logistic/freightCalculate').length,2);
 assert.equal(m.calls.filter(x=>x.route==='/product/listV2').length,1);
});
test('Ambiguous direct warehouse stock gets no freight request',async()=>{
 const m=mock({duplicate:true}),r=await review([{vendorId:'a',sku:'sku-a'}],m.call);
 assert.equal(r.entries.length,0);assert.equal(r.reasons.warehouse_stock_unconfirmed,3);
 assert.equal(m.calls.some(x=>x.route==='/logistic/freightCalculate'),false);
});
test('Supplier error stops batch, no retry and no second target',async()=>{
 const m=mock({fail:'/product/query'}),r=await review([{vendorId:'a',sku:'sku-a'},{vendorId:'b',sku:'sku-b'}],m.call);
 assert.equal(r.stopped,true);assert.equal(r.entries.length,0);assert.equal(m.calls.length,2);assert.equal(r.reasons.not_checked_after_supplier_error,1);
});
test('Permit only read/quote/token routes, no orders, payment or redirect',async()=>{
 const f=bounded(async(u,o)=>{assert.equal(o.redirect,'error');return 'ok';},{maxRequests:1,delayMs:0});
 const base='https://developers.cjdropshipping.com/api2.0/v1';
 await assert.rejects(()=>f(base+'/shopping/order/createOrderV3',{method:'POST'}));
 await assert.rejects(()=>f(base+'/shopping/pay/payBalanceV2',{method:'POST'}));
 assert.equal(await f(base+'/product/variant/query',{method:'GET'}),'ok');
 await assert.rejects(()=>f(base+'/product/variant/query',{method:'GET'}));
});
