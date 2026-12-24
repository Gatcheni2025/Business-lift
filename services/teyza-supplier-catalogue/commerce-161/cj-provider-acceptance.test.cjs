'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runSandbox}=require('./cj-provider-acceptance.cjs');
const orderId='12345678-1234-4123-8123-aabbccddeeff',orderNumber='teyza-sb-'+orderId,provider='SD-SANDBOX-FIXTURE';
const input={mode:'test',orderId,items:[{approved:true,vid:'fixture-variant',quantity:1}],address:{countryCode:'ZA',recipientName:'TEYZA Sandbox Test',phone:'+27110000000',postalCode:'4001',province:'KwaZulu-Natal',city:'Durban',line1:'SANDBOX ONLY DO NOT SHIP'},fromCountryCode:'CN',logisticName:'CJPacket Ordinary'};
function fixture({sandbox=1,rejectPay=false}={}){
 let status='CREATED',track=null,confirmed=false;
 const calls=[],ok=data=>new Response(JSON.stringify({code:200,result:true,data}));
 const fetchImpl=async(url,opts)=>{
  const route=new URL(url).pathname.split('/v1')[1],body=opts.body?JSON.parse(opts.body):null;calls.push(route);
  if(route==='/shopping/order/createOrderV3'){
   assert.equal(body.isSandbox,1);assert.equal(body.orderNumber,orderNumber);
   return ok({orderId:provider,orderNumber,logisticsMiss:false,interceptOrderReasons:[],productInfoList:[{variantId:'fixture-variant',quantity:1}]});
  }
  if(route==='/shopping/order/getOrderDetail'){
   confirmed=true;return ok({orderId:provider,orderNum:orderNumber,isSandbox:sandbox,isComplete:1,orderStatus:status,productList:[{vid:'fixture-variant',quantity:1}],fromCountryCode:'CN',shippingCountryCode:'ZA',shippingProvince:input.address.province,shippingCity:input.address.city,shippingAddress:input.address.line1,shippingCustomerName:input.address.recipientName,shippingPhone:input.address.phone,shippingZip:'4001',logisticName:input.logisticName,trackNumber:track});
  }
  assert.ok(confirmed);confirmed=false;assert.equal(body.orderId,provider);
  if(route==='/shopping/sandbox/simulatePay'){if(rejectPay)return ok(false);status='PENDING';}
  else if(route==='/shopping/sandbox/updateStatus')status={400:'UNSHIPPED',500:'SHIPPED',600:'DELIVERED'}[body.targetStatus];
  else if(route==='/shopping/sandbox/updateTrackNumber')track=body.trackNumber;
  else assert.fail('non-sandbox mutation');
  return ok(true);
 };
 return {calls,config:{accessToken:'fixture-sandbox-token',fetchImpl,pause:async()=>{}}};
}
test('actual provider acceptance route sequence simulated without real orders or debit',async()=>{
 const f=fixture(),r=await runSandbox(input,f.config);assert.equal(r.cjSandboxAccepted,true);assert.equal(r.actualSupplierPaid,false);assert.equal(r.actualFulfilled,false);
 assert.equal(f.calls.filter(x=>x.includes('/sandbox/')).length,5);
});
test('never mutate when provider has not confirmed sandbox, and no repeat on failed simulate pay',async()=>{
 const f=fixture({sandbox:0});await assert.rejects(runSandbox(input,f.config),/reconciliation_mismatch/);assert.equal(f.calls.length,2);
 const g=fixture({rejectPay:true});await assert.rejects(runSandbox(input,g.config),/simulation rejected/);assert.equal(g.calls.length,3);
});
