'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fulfilmentFee,quoteLocalOrder,nextOrderStatus}=require('./order-policy.cjs');
const input={items:[{id:'p',quantity:2,priceCents:1}],products:[{id:'p',name:'Bread',published:true,priceCents:2000,stock:5}],pickupEnabled:true,deliveryEnabled:true,withinServiceArea:true};
test('server ignores client price and fee overrides',()=>{
 assert.equal(quoteLocalOrder({...input,mode:'delivery',deliveryFeeCents:1}).totalCents,7700);
 assert.equal(quoteLocalOrder({...input,mode:'collection',deliveryFeeCents:3700}).totalCents,4000);
 assert.equal(fulfilmentFee('delivery'),3700);
 assert.equal(fulfilmentFee('collection'),0);
});
test('invalid delivery and stock fail closed',()=>{
 for(const x of [{deliveryEnabled:false},{withinServiceArea:false},{items:[{id:'p',quantity:6}]},{products:[{...input.products[0],published:false}]}])
  assert.throws(()=>quoteLocalOrder({...input,mode:'delivery',...x}),{status:409});
});
test('only bound seller can advance order; shopper may cancel unconfirmed order',()=>{
 const o={registrationId:'business',shopperUid:'buyer',mode:'delivery',status:'requested',paymentMethod:'cash'};
 const seller={kind:'seller',id:'business'},buyer={kind:'shopper',id:'buyer'};
 assert.equal(nextOrderStatus(o,seller,'confirmed').requiresStockReservation,true);
 assert.equal(nextOrderStatus(o,buyer,'cancelled').status,'cancelled');
 assert.throws(()=>nextOrderStatus(o,buyer,'confirmed'),{status:403});
 assert.throws(()=>nextOrderStatus(o,{kind:'seller',id:'other'},'confirmed'),{status:403});
 assert.throws(()=>nextOrderStatus(o,seller,'completed'),{status:409});
});
test('delivery and collection statuses differ and test card payment is not paid',()=>{
 const seller={kind:'seller',id:'business'},o={registrationId:'business',shopperUid:'buyer',status:'preparing',mode:'delivery',paymentMethod:'card_online',paymentStatus:'test_paid'};
 assert.throws(()=>nextOrderStatus(o,seller,'out_for_delivery'),{status:409});
 assert.equal(nextOrderStatus({...o,paymentStatus:'paid'},seller,'out_for_delivery').status,'out_for_delivery');
 assert.throws(()=>nextOrderStatus({...o,mode:'collection',paymentStatus:'paid'},seller,'out_for_delivery'),{status:409});
 assert.equal(nextOrderStatus({...o,mode:'collection',paymentStatus:'paid'},seller,'ready').status,'ready');
 assert.equal(nextOrderStatus({...o,reserved:true,paymentStatus:'paid'},seller,'cancelled').refundReviewRequired,true);
});
