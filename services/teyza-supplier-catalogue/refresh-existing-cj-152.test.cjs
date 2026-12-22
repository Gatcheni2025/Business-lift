'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('./refresh-existing-cj-152.cjs'),M=require('./manager.cjs');
const target={vendorId:'V1',sku:'S1'},valid={
 '/product/variant/queryByVid':{vid:'V1',pid:'P1',variantSku:'S1',variantNameEn:'Phone holder',variantSellPrice:2,variantImage:'https://example.org/image.jpg'},
 '/product/query':{pid:'P1',productSku:'SP1'},
 '/product/listV2':{content:[{productList:[{id:'P1',nameEn:'Phone holder',oneCategoryName:'Phone accessories',saleStatus:3,authorityStatus:1}]}]},
 '/product/stock/queryByVid':[{vid:'V1',countryCode:'CN',cjInventoryNum:25}],
 '/logistic/freightCalculate':[{logisticName:'A',logisticAging:'9-15',totalPostageFee:3},{logisticName:'B',logisticAging:'3-5',totalPostageFee:90},{logisticName:'C',logisticAging:'12-50',totalPostageFee:1}]
};
function callWith(overrides={},calls=[]){return async (p,q,b)=>{calls.push({p,q,b});return structuredClone(Object.hasOwn(overrides,p)?overrides[p]:valid[p]);};}
test('exact SKU, parent, warehouse and ZA freight are reconfirmed; cheapest timely quote',async()=>{
 const calls=[],r=await R.refreshOne(target,callWith({},calls));assert.equal(r.reason,'refreshed');assert.equal(r.row.shipping.costCents,300);assert.equal(r.row.shipping.postalCode,'4001');assert.equal(r.row.stockQuantity,25);assert.equal(r.row.orderable,false);assert.equal(r.row.publicationAllowed,false);M.normalize(r.row,'cj','live');assert.equal(calls[2].q.keyWord,'SP1');assert.deepEqual(calls[4].b.products,[{quantity:1,vid:'V1'}]);
});
test('different parent or nonpublic listing rejected before freight',async()=>{
 const calls=[];let r=await R.refreshOne(target,callWith({'/product/listV2':{content:[{productList:[{id:'P2'}]}]}},calls));assert.equal(r.reason,'parent_listing_not_exact');assert.equal(calls.length,3);
 r=await R.refreshOne(target,callWith({'/product/listV2':{content:[{productList:[{id:'P1',saleStatus:3,authorityStatus:2}]}]}}));assert.equal(r.reason,'not_public_or_on_sale');
});
test('factory stock or ambiguous warehouses cannot become new observations',async()=>{
 let r=await R.refreshOne(target,callWith({'/product/stock/queryByVid':[{vid:'V1',countryCode:'CN',cjInventoryNum:0,factoryInventoryNum:999}]}));assert.equal(r.reason,'direct_warehouse_stock_unconfirmed');
 r=await R.refreshOne(target,callWith({'/product/stock/queryByVid':[...valid['/product/stock/queryByVid'],...valid['/product/stock/queryByVid']]}));assert.equal(r.reason,'direct_warehouse_stock_unconfirmed');
});
test('supplier HTTP failure stops subsequent calls and does not discard successful candidates',async()=>{
 let n=0;const call=async(p,q,b)=>{if(++n>5)throw Error('supplier_http_429');return callWith()(p,q,b);};
 const r=await R.batch([target,{vendorId:'V2',sku:'S2'},{vendorId:'V3',sku:'S3'}],call);assert.equal(n,6);assert.equal(r.entries.length,1);assert.equal(r.stopped,true);assert.equal(r.results[1].reason,'supplier_http_429');assert.equal(r.results[2].reason,'not_checked_after_supplier_error');
});
test('client will never call order, payment or redirect endpoints',async()=>{
 let calls=0;const req=R.client('token',{delayMs:0,fetcher:async(url,options)=>{calls++;assert.equal(url.hostname,'developers.cjdropshipping.com');assert.equal(options.redirect,'error');return new Response(JSON.stringify({code:200,result:true,data:[]}));}});
 await assert.rejects(req('/shopping/order/createOrderV2'),/request_budget_or_route/);assert.equal(calls,0);await req('/product/stock/queryByVid',{vid:'V1'});assert.equal(calls,1);
});
