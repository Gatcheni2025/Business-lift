'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{workerOrder}=require('./fulfilment-worker.cjs'),{addressHash}=require('../commerce-160/cart-quote.cjs');
const deliveryAddress={recipient:'Fixture Customer',phone:'+27820000000',line1:'1 Fixture Road',line2:'',city:'Durban',province:'KwaZulu-Natal',postalCode:'4001',country:'ZA'};
const id='1a23b456-a123-4aaa-8aaa-1a23b4567890';
const w={orderId:id,deliveryAddress,addressHash:addressHash(deliveryAddress),customerTotalCents:2000,customerPaymentRef:'teyza-supplier-'+id,customerTransactionId:'123456',quoteExpiresAt:new Date(Date.now()+600000).toISOString(),
 items:[{productId:'a'.repeat(64),fingerprint:'b'.repeat(64),variantId:'fixture-vid',quantity:1,supplierUnitUsdCents:420,supplierPayableUsdCents:2158,warehouseStorageId:'fixture-warehouse',logisticName:'Fixture carrier',supplierBalanceApproved:true}]};
test('worker owns frozen paid order amount, address and approved supplier cap',()=>{
 const row=workerOrder(w);assert.equal(row.customerTotalCents,2000);assert.equal(row.address.postalCode,'4001');assert.equal(row.maxSupplierUsdCents,2158);
 assert.equal(row.warehouseStorageId,'fixture-warehouse');assert.equal(row.liveOrderApproved,true);
});
test('no worker order with wrong address, missing balance approval or unreviewed multivariant cart',()=>{
 assert.throws(()=>workerOrder({...w,addressHash:'x'}));
 assert.throws(()=>workerOrder({...w,items:[{...w.items[0],supplierBalanceApproved:false}]}));
 assert.throws(()=>workerOrder({...w,items:[...w.items,...w.items]}));
});
