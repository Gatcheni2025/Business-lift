'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createCjSandboxFulfilment,CjSandboxError,normalizeZaAddress,orderNumber}=require('./cj-sandbox-fulfilment-159.cjs');
const TOKEN='synthetic_fixture_token_not_real';
const ORDER='12345678-1234-4123-8123-aabbccddeeff';
const NUMBER='teyza-sb-'+ORDER;
const PROVIDER='SD-SANDBOX-FIXTURE-123';
const A={countryCode:'ZA',recipientName:'Sandbox Fixture',phone:'012 345 6789',postalCode:'0001',province:'Gauteng',city:'Pretoria',line1:'1 Synthetic Test-only Road',line2:'Fixture unit'};
const VIDS=['12345','ABC1-EFGH-999'];
const O={mode:'test',orderId:ORDER,items:[{vid:VIDS[1],quantity:2,approved:true},{vid:VIDS[0],quantity:1,approved:true}],address:A,logisticName:'CJPacket Ordinary',fromCountryCode:'CN'};
const BASE='https://developers.cjdropshipping.com/api2.0/v1';
function ok(data){return new Response(JSON.stringify({code:200,result:true,data}),{headers:{'content-type':'application/json'}});}
const noCall=async()=>{throw Error('fixture should never access network');};
const adapter=fetchImpl=>createCjSandboxFulfilment({accessToken:TOKEN,fetchImpl:fetchImpl??noCall});
const err=(p,code)=>assert.rejects(p,e=>e instanceof CjSandboxError&&e.code===code);
function lines(key){return VIDS.map((vid,i)=>({[key]:vid,quantity:i===0?1:2,storeLineItemId:NUMBER+'-'+(i+1)}));}
function ack(extra={}){return {orderNumber:NUMBER,orderId:PROVIDER,logisticsMiss:false,interceptOrderReasons:[],productInfoList:lines('variantId'),...extra};}
function detail(extra={}){return {orderNum:NUMBER,orderId:PROVIDER,isSandbox:1,productList:lines('vid'),fromCountryCode:'CN',shippingCountryCode:'ZA',shippingProvince:'Gauteng',shippingCity:'Pretoria',shippingAddress:A.line1,shippingAddress2:A.line2,shippingCustomerName:A.recipientName,shippingPhone:'+27123456789',shippingZip:'0001',logisticName:O.logisticName,orderStatus:'CREATED',isComplete:1,...extra};}

test('factory is sandbox-only and explicitly injected transport; deterministic V3 create sends exact server-approved variants and no payment instructions',async()=>{
 assert.equal(orderNumber(ORDER),NUMBER);assert.ok(NUMBER.length<=50);
 let calls=0;
 const a=adapter(async(url,opts)=>{
  calls++;assert.equal(url,BASE+'/shopping/order/createOrderV3');assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);assert.equal(opts.headers['CJ-Access-Token'],TOKEN);
  const b=JSON.parse(opts.body);assert.deepEqual(b,{orderNumber:NUMBER,isSandbox:1,orderFlow:1,shopLogisticsType:2,shippingCountryCode:'ZA',shippingCountry:'South Africa',shippingProvince:'Gauteng',shippingCity:'Pretoria',shippingZip:'0001',shippingCustomerName:'Sandbox Fixture',shippingPhone:'+27123456789',shippingAddress:A.line1,shippingAddress2:A.line2,fromCountryCode:'CN',logisticName:'CJPacket Ordinary',products:[{vid:VIDS[0],quantity:1,storeLineItemId:NUMBER+'-1'},{vid:VIDS[1],quantity:2,storeLineItemId:NUMBER+'-2'}]});
  return ok(ack());
 });
 assert.throws(()=>createCjSandboxFulfilment({accessToken:TOKEN}),/invalid_cj_sandbox_configuration/);
 assert.deepEqual(Object.keys(a),['mode','create','reconcile','tracking']);
 const out=await a.create({...O,isSandbox:0,payType:2,shopAmount:1000000});
 assert.deepEqual(out,{kind:'sandbox_create_acknowledged',mode:'test',orderId:ORDER,orderNumber:NUMBER,providerOrderId:PROVIDER,sandboxRequested:true,sandboxConfirmed:false,requiresReconciliation:true,needsReview:false,actualSupplierPaid:false,actualFulfilled:false});
 await a.create({...O,items:[...O.items].reverse()});assert.equal(calls,2);
});
test('rejects live mode, unsafe ids, unapproved, duplicate, too many or invalid quantities before provider call',async()=>{
 let n=0;const a=adapter(async()=>{n++;return ok(ack());});
 await err(()=>a.create({...O,mode:'live'}),'live_cj_fulfilment_disabled');
 await err(()=>a.reconcile({...O,mode:'live'}),'live_cj_fulfilment_disabled');
 await err(()=>a.create({...O,orderId:ORDER+'\n'}),'invalid_sandbox_order_id');
 for(const items of [[],[{vid:'../../other',quantity:1,approved:true}],[{vid:VIDS[0],quantity:1}],[{vid:VIDS[0],quantity:1,approved:false}],[{vid:VIDS[0],quantity:1,approved:true},{vid:VIDS[0],quantity:2,approved:true}],[{vid:VIDS[0],quantity:1.5,approved:true}],[{vid:VIDS[0],quantity:'1',approved:true}],[{vid:VIDS[0],quantity:0,approved:true}],[{vid:VIDS[0],quantity:99,approved:true},{vid:VIDS[1],quantity:2,approved:true}],Array.from({length:21},(_,i)=>({vid:'v'+i,quantity:1,approved:true}))])await err(()=>a.create({...O,items}),'invalid_sandbox_items');
 await err(()=>a.create({...O,fromCountryCode:'US'}),'invalid_sandbox_logistics');
 await err(()=>a.reconcile(O,'../../payment'),'invalid_cj_order_identity');
 assert.equal(n,0);
});
test('South African country, four-digit postal, province enum, complete bounded names and address, ZA phone normalized locally',async()=>{
 const x=normalizeZaAddress({...A,province:'gauteng'});assert.equal(x.phone,'+27123456789');assert.equal(x.postalCode,'0001');assert.equal(x.province,'Gauteng');
 for(const changes of [{countryCode:'US'},{postalCode:'123'},{postalCode:1234},{postalCode:'0000'},{postalCode:'1234\n'},{line1:''},{recipientName:'A\nB'},{city:''},{line2:'x'.repeat(501)}])assert.throws(()=>normalizeZaAddress({...A,...changes}),/invalid_za_shipping_address/);
 for(const phone of ['+1 123456789','+27012345678','x','012345678','01234567890','0123\n456789'])assert.throws(()=>normalizeZaAddress({...A,phone}),/invalid_za_phone/);
 assert.throws(()=>normalizeZaAddress({...A,province:'California'}),/invalid_za_province/);
});
test('create acknowledgement never equals paid or shipped; intercept/logistics/line ambiguity requires review and no second action occurs',async()=>{
 for(const changed of [{logisticsMiss:true},{interceptOrderReasons:[{code:1001,message:'must not leak'}]},{productInfoList:[{variantId:'unapproved',quantity:1}]},{productInfoList:undefined},{interceptOrderReasons:undefined}]){
  let n=0;const a=adapter(async()=>{n++;return ok(ack(changed));});const out=await a.create(O);
  assert.equal(out.needsReview,true);assert.equal(out.sandboxConfirmed,false);assert.equal(out.actualSupplierPaid,false);assert.equal(out.actualFulfilled,false);assert.equal(n,1);
 }
 for(const changed of [{orderNumber:'other'},{orderId:'other/order'},{isSandbox:0},{cjPayUrl:'https://payment.invalid/'},{payId:'unexpected'},{shipmentOrderId:'unexpected'}])await err(()=>adapter(async()=>ok(ack(changed))).create(O),'cj_sandbox_create_uncertain');
});
test('ambiguous timeout never automatically retries; GET reconciliation by persisted custom order number verifies sandbox/exact variant/quantity/destination',async()=>{
 let n=0;
 const a=adapter(async(url,opts)=>{
  n++;
  if(opts.method==='POST')throw Error('synthetic transport timeout '+TOKEN);
  assert.equal(url,BASE+'/shopping/order/getOrderDetail?orderId='+NUMBER);assert.equal(opts.body,undefined);return ok(detail());
 });
 await assert.rejects(()=>a.create(O),e=>e instanceof CjSandboxError&&e.ambiguous&&e.code==='cj_sandbox_create_uncertain'&&!e.message.includes(TOKEN));assert.equal(n,1);
 const got=await a.reconcile(O);assert.equal(n,2);assert.equal(got.providerOrderId,PROVIDER);assert.equal(got.sandboxConfirmed,true);assert.equal(got.stage,'sandbox_unpaid');assert.equal(got.actualSupplierPaid,false);assert.equal(got.actualFulfilled,false);assert.equal(got.postcodeEchoMatched,true);
});
test('reconciliation refuses order-number/provider-id, sandbox bit, exact variants, address, logistics mismatch',async()=>{
 for(const changed of [{isSandbox:0},{isSandbox:undefined},{orderNum:'other'},{orderId:'different'},{shippingCountryCode:'GB'},{fromCountryCode:'US'},{shippingCity:'Durban'},{shippingAddress:'Wrong street'},{shippingZip:'4001'},{shippingPhone:'+27111111111'},{logisticName:'Another carrier'},{productList:[{vid:VIDS[0],quantity:1},{vid:'forged',quantity:2}]},{productList:[{vid:VIDS[0],quantity:99},{vid:VIDS[1],quantity:2}]},{productList:[...lines('vid'),{vid:'extra',quantity:1}]},{productList:[{vid:VIDS[0],quantity:1},{vid:VIDS[0],quantity:2}]}])await err(()=>adapter(async()=>ok(detail(changed))).reconcile(O,PROVIDER),'cj_sandbox_reconciliation_mismatch');
 const a=adapter(async(url,opts)=>{assert.equal(url,BASE+'/shopping/order/getOrderDetail?orderId='+PROVIDER);assert.equal(opts.method,'GET');return ok(detail({shippingZip:undefined}));});const r=await a.reconcile(O,PROVIDER);assert.equal(r.postcodeEchoMatched,false);assert.equal(r.actualFulfilled,false);
});
test('read-only simulated tracking can never claim paid fulfillment, never returns provider URL; unknown statuses and unsafe tracking need review',async()=>{
 const a=adapter(async(url,opts)=>{assert.equal(opts.method,'GET');assert.equal(url,BASE+'/shopping/order/getOrderDetail?orderId='+PROVIDER);return ok(detail({orderStatus:'SHIPPED',trackNumber:'SBXTN-123',trackingProvider:'Fixture carrier',trackingUrl:'https://untrusted.invalid/xyz'}));});
 const r=await a.tracking(O,PROVIDER);assert.equal(r.stage,'sandbox_simulated_shipped');assert.equal(r.trackingNumber,'SBXTN-123');assert.equal(r.trackingProvider,'Fixture carrier');assert.equal(r.actualSupplierPaid,false);assert.equal(r.actualFulfilled,false);assert.equal(r.trackingUrl,undefined);
 for(const [orderStatus,expected] of [['CREATED','sandbox_unpaid'],['UNPAID','sandbox_unpaid'],['UNSHIPPED','sandbox_simulated_paid'],['DELIVERED','sandbox_simulated_delivered'],['CUT_OFF_UNKNOWN','sandbox_review']]){
  const x=await adapter(async()=>ok(detail({orderStatus,trackNumber:'javascript:unsafe'}))).tracking(O,PROVIDER);assert.equal(x.stage,expected);assert.equal(x.trackingNumber,null);assert.equal(x.actualFulfilled,false);
  if(orderStatus==='DELIVERED'||orderStatus==='CUT_OFF_UNKNOWN')assert.equal(x.needsReview,true);
 }
});
test('CJ non-success, invalid JSON, huge payload fail closed and do not print provider PII',async()=>{
 for(const [response,code] of [[new Response('secret provider error',{status:503}),'cj_http_error'],[new Response('not-json'),'invalid_cj_json'],[new Response(JSON.stringify({code:1600200,result:false,message:TOKEN,data:null})),'cj_provider_rejected'],[new Response('x'.repeat(1048577)),'cj_response_too_large']])await assert.rejects(()=>adapter(async()=>response).reconcile(O,PROVIDER),e=>e.code===code&&!e.message.includes(TOKEN));
});

test('CJ accepts opaque header-safe credentials beyond the JWT alphabet; no credentials in errors',async()=>{
 const token='opaque!~%'+ 'x'.repeat(3000);
 const a=createCjSandboxFulfilment({accessToken:token,fetchImpl:async(url,opts)=>{
  assert.equal(opts.headers['CJ-Access-Token'],token);return ok(detail());
 }});
 assert.equal((await a.reconcile(O,PROVIDER)).sandboxConfirmed,true);
 for(const bad of ['opaque bad token','opaque\r\nsecret','x'.repeat(4097)])assert.throws(()=>createCjSandboxFulfilment({accessToken:bad,fetchImpl:noCall}),/invalid_cj_sandbox_configuration/);
});
