'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test');
const {bobGo}=require('./bobgo.cjs'),{rateForBasket}=require('./rates.cjs');
const profile={confirmed:true,bobGoApproved:true,
 collection_address:{street_address:'125 Dallas Avenue',local_area:'Newlands',city:'Pretoria',zone:'Gauteng',country:'ZA',type:'business',code:'0181'},
 parcel:{submitted_length_cm:17,submitted_width_cm:8,submitted_height_cm:5,submitted_weight_kg:0.4}};
const dest={recipient:'Private',phone:'private',line1:'1 Palm Boulevard',suburb:'Umhlanga Ridge',city:'Umhlanga',province:'KwaZulu-Natal',postalCode:'4319',country:'ZA',addressType:'business'};
const items=[{sku:'MUG',quantity:2,title:'Mug',unitCents:20000,productId:'x'}];
const good={type:'door',currency:'ZAR',total_price:89.52,base_rate:75,id:1731,service_code:'bobgo_1731_102_0'};
function make(send){return bobGo({key:'fixture',profiles:{MUG:profile},serviceIds:[1731],send});}
test('VAT-inclusive door total only, no buyer contact, full quantity, no order',async()=>{
 let body,url;
 const bob=make(async(u,o)=>{body=JSON.parse(o.body);url=u;return Response.json({rates:[good,{...good,id:0,total_price:1},{...good,type:'pickup-point',total_price:2}]});});
 const r=await bob({items,dest});
 assert.equal(url,'https://api.sandbox.bobgo.co.za/v2/rates-at-checkout');
 assert.equal(r.cents,8952);assert.equal(body.order_total_price,400);
 assert.equal(body.items[0].quantity,2);assert.equal(body.items[0].weight_kg,0.4);
 assert.equal(body.delivery_address.code,'4319');assert.equal(body.delivery_address.phone,undefined);
 assert.ok(!JSON.stringify(body).includes('Private'));
});
test('missing profiles, provider errors and unusable rates do not enable checkout',async()=>{
 let count=0;
 const db={query:async()=>{count++;return {rows:[{result:{pending:true}}]};}};
 for(const rates of [null,[],[{...good,currency:'USD'}],[{...good,total_price:0}],[{...good,total_price:89.999}],[{...good,id:77}],false]){
  const bob=make(async()=>{if(rates===false)throw Error('timeout');return Response.json({rates});});
  assert.equal(await rateForBasket({db,bob})({items,dest,uid:'test'}),null);
 }
 assert.equal(count,7);
 assert.equal(await make(()=>{throw Error('unexpected request')})({dest,items:[...items,{sku:'other'}]}),null);
});
