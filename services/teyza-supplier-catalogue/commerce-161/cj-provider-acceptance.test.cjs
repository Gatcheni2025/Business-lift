'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runSandbox,parseLogisticsEvidence,freightProbe}=require('./cj-provider-acceptance.cjs');
const orderId='12345678-1234-4123-8123-aabbccddeeff',orderNumber='teyza-sb-'+orderId,provider='SD-SANDBOX-FIXTURE';
const input={mode:'test',orderId,items:[{approved:true,vid:'fixture-variant',quantity:1}],address:{countryCode:'ZA',recipientName:'TEYZA Sandbox Test',phone:'+27110000000',postalCode:'4001',province:'KwaZulu-Natal',city:'Durban',line1:'SANDBOX ONLY DO NOT SHIP'},fromCountryCode:'CN',logisticName:'CJPacket Ordinary'};
function fixture({sandbox=1,rejectPay=false,child803=false,mixedParent=false}={}){
 let status='CREATED',track=null,confirmed=false,parent=null,code='SD-FIXTURE-CODE';
 const calls=[],ok=data=>new Response(JSON.stringify({code:200,result:true,data}));
 const fetchImpl=async(url,opts)=>{
  const route=new URL(url).pathname.split('/v1')[1],body=opts.body?JSON.parse(opts.body):null;calls.push(route);
  if(route==='/shopping/order/createOrderV3'){
   assert.equal(body.isSandbox,1);assert.equal(body.orderNumber,orderNumber);
   return ok({orderId:provider,orderNumber,logisticsMiss:false,interceptOrderReasons:[],productInfoList:[{variantId:'fixture-variant',quantity:1}]});
  }
  if(route==='/shopping/order/getOrderDetail'){
   confirmed=true;return ok({orderId:provider,orderNum:orderNumber,cjOrderId:parent,cjOrderCode:code,isSandbox:sandbox,isComplete:1,orderStatus:status,productList:[{vid:'fixture-variant',quantity:1}],fromCountryCode:'CN',shippingCountryCode:'ZA',shippingProvince:input.address.province,shippingCity:input.address.city,shippingAddress:input.address.line1,shippingCustomerName:input.address.recipientName,shippingPhone:input.address.phone,shippingZip:'4001',logisticName:input.logisticName,trackNumber:track});
  }
  if(route==='/shopping/order/list'){
   assert.equal(new URL(url).searchParams.get('shipmentOrderId'),parent);
   return ok({total:mixedParent?2:1,list:[{isSandbox:1,orderId:provider,orderNum:orderNumber,cjOrderId:parent,orderStatus:'UNPAID'}]});
  }
  assert.ok(confirmed);confirmed=false;
  if(route==='/shopping/order/addCart'){assert.equal(status,'CREATED');assert.deepEqual(body,{cjOrderIdList:[code]});status='IN_CART';return new Response(JSON.stringify({code:200,success:true,data:{addSuccessOrders:[code],interceptOrders:[]}}));}
  if(route==='/shopping/order/addCartConfirm'){assert.equal(status,'IN_CART');assert.deepEqual(body,{cjOrderIdList:[code]});status='UNPAID';parent='CJ-FIXTURE-PARENT';code='SD-FIXTURE-CODE';return new Response(JSON.stringify({code:200,success:true,data:{result:0,shipmentsId:parent,interceptOrders:[],unMatchOrderCodes:[],unMatchProductCodes:[]}}));}
  if(route==='/shopping/sandbox/simulatePay'&&child803&&body.orderId===code)return new Response(JSON.stringify({code:803,result:false,data:null}));
  if(body.shipmentOrderId){assert.equal(route,'/shopping/sandbox/simulatePay');assert.equal(body.shipmentOrderId,parent);}
  else assert.equal(body.orderId,code);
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
 assert.equal(f.calls.filter(x=>x.includes('/sandbox/')).length,5);assert.equal(f.calls.filter(x=>x.endsWith('/addCart')||x.endsWith('/addCartConfirm')).length,2);
});
test('never mutate when provider has not confirmed sandbox, and no repeat on failed simulate pay',async()=>{
 const f=fixture({sandbox:0});await assert.rejects(runSandbox(input,f.config),/reconciliation_mismatch/);assert.equal(f.calls.length,2);
 const g=fixture({rejectPay:true});await assert.rejects(runSandbox(input,g.config),/simulation rejected/);assert.equal(g.calls.length,7);
});

test('recognizes the exact preamble from the VPS report and still rejects count mismatch or halted scan',()=>{
 const preamble={protectedPaystackLiveKeyPresent:true,protectedTestKeyPresent:false},summary={targetVariants:1,returned:1,exactWarehouseAndStock:1,parents:1,stopped:false,unavailable:[],liveCheckoutEnabled:false},row={vendorId:'fixture-variant'};
 const encode=xs=>xs.map(JSON.stringify).join('\n')+'\n';
 assert.deepEqual(parseLogisticsEvidence(encode([preamble,summary,row])),[row]);
 assert.deepEqual(parseLogisticsEvidence(encode([summary,row])),[row]);
 for(const header of [{...summary,returned:2},{...summary,stopped:true},{...summary,liveCheckoutEnabled:true}])assert.throws(()=>parseLogisticsEvidence(encode([preamble,header,row])),/Invalid logistics evidence/);
 assert.throws(()=>parseLogisticsEvidence(encode([{...preamble,extra:true},summary,row])),/Invalid logistics evidence/);
});

test('read-only simple carrier quote uses retained warehouse, SKU, postcode and never claims tax coverage',async()=>{
 const candidate={...input,probe:{sku:'fixture-sku',storageId:'fixture-warehouse',storedShippingUsdCents:700,packingWeightGrams:100}};
 const output=await freightProbe(candidate,{accessToken:'fixture-token',fetchImpl:async(url,options)=>{
  assert.ok(url.endsWith('/logistic/freightCalculate'));assert.deepEqual(JSON.parse(options.body),{startCountryCode:'CN',endCountryCode:'ZA',zip:'4001',storageIdList:['fixture-warehouse'],shippingMode:2,products:[{vid:'fixture-variant',quantity:1}]});
  return new Response(JSON.stringify({code:200,result:true,requestId:'fixture-id',data:[{logisticName:'CJPacket Ordinary',logisticPrice:6,taxesFee:null,clearanceOperationFee:1,totalPostageFee:7}]}));
 }});
 assert.equal(output.saImportCoverageConfirmed,false);assert.equal(output.quotes[0].clearanceOperationFee,1);assert.equal(output.quotes[0].taxesFee,null);
});

test('resume existing sandbox order never calls create, confirms identity before simulation',async()=>{
 const f=fixture();const r=await runSandbox(input,{...f.config,resumeExisting:true});
 assert.equal(r.reconciledExisting,true);assert.equal(f.calls.includes('/shopping/order/createOrderV3'),false);assert.equal(f.calls[0],'/shopping/order/getOrderDetail');
 const g=fixture({sandbox:0});await assert.rejects(runSandbox(input,{...g.config,resumeExisting:true}),/reconciliation_mismatch/);assert.equal(g.calls.length,1);
});

test('803 follows fresh single-sandbox-parent proof, never a mixed parent',async()=>{
 const f=fixture({child803:true});assert.equal((await runSandbox(input,f.config)).cjSandboxAccepted,true);
 assert.equal(f.calls.filter(x=>x==='/shopping/sandbox/simulatePay').length,2);
 const g=fixture({child803:true,mixedParent:true});await assert.rejects(runSandbox(input,g.config),/Single sandbox parent membership not confirmed/);
 assert.equal(g.calls.filter(x=>x==='/shopping/sandbox/simulatePay').length,1);
});
