'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {createPaymentVpsRuntime}=require('./payment-vps-runtime');
test('VPS payment webhook rejects a bad signature and accepts a signed lender event',async()=>{
  const secret='sk_test_fixture';
  const writes=[];
  const db={doc:()=>({get:async()=>({exists:false})}),collection:()=>({where(){return this;},limit(){return this;},orderBy(){return this;},get:async()=>({docs:[]})}),runTransaction:async fn=>fn({get:async()=>({exists:false}),set(){},update(){},create(){}})};
  const handle=createPaymentVpsRuntime({db,verify:async()=>({}),getSecret:()=>secret,getSigningSecret:()=>''});
  const raw=Buffer.from(JSON.stringify({event:'charge.success',data:{reference:'TLX-booking-1'}}));
  const bad=await handle({method:'POST',url:'/api/payments/v1/paystack-webhook',headers:{'x-paystack-signature':'00'},rawBody:raw});
  assert.equal(bad.status,401);
  const signature=createHmac('sha512',secret).update(raw).digest('hex');
  const ok=await handle({method:'POST',url:'/api/payments/v1/paystack-webhook',headers:{'x-paystack-signature':signature},rawBody:raw});
  assert.equal(ok.status,200);
  assert.equal(writes.length,0);
});
