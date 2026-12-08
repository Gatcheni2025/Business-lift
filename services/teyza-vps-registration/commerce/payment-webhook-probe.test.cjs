'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHmac}=require('node:crypto');
const {createProbe,ROUTE}=require('./payment-webhook-probe.cjs'),{createPaymentRuntime}=require('./payment-runtime.cjs');
const secret='sk_live_'+'x'.repeat(32),handle=createProbe({secret,locked:createPaymentRuntime({})});
const req=(event,signed=true,patch={})=>{
 const raw=Buffer.from(JSON.stringify({event,data:{domain:'live'}}));
 return {url:ROUTE,method:'POST',headers:{'content-type':'application/json','content-length':String(raw.length),'x-paystack-signature':signed?createHmac('sha512',secret).update(raw).digest('hex'):'0'.repeat(128),...patch},readBytes:async()=>raw};
};
test('only a signed ping succeeds; no live financial event acknowledged',async()=>{
 assert.equal((await handle(req('ping',false))).status,401);
 const ping=await handle(req('ping'));assert.equal(ping.status,200);assert.equal(ping.body.verifiedPing,true);
 for(const name of ['charge.success','invoice.update','subscription.disable'])assert.equal((await handle(req(name))).status,503);
 assert.equal((await handle(req('ping',true,{origin:'https://example.invalid'}))).status,400);
 assert.equal((await handle({...req('ping'),method:'GET'})).status,405);
});
test('checkout and health remain locked throughout signed provider probe',async()=>{
 const health=await handle({method:'GET',url:'/api/commerce/v1/payment/health'});
 assert.equal(health.body.checkoutReady,false);assert.equal(health.body.testReady,false);
 assert.equal((await handle({method:'POST',url:'/api/commerce/v1/payment'})).status,503);
 assert.throws(()=>createProbe({secret:'sk_test_'+'x'.repeat(32),locked:createPaymentRuntime({})}));
});
