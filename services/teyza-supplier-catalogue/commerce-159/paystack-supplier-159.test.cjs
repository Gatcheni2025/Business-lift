'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {SupplierCheckoutLedger}=require('../checkout-ledger-157.cjs');
const {createPaystackSupplier,supplierReference,transactionId,PaystackSupplierError}=require('./paystack-supplier-159.cjs');
const TEST_KEY='sk_test_fixture_secret_not_real';
const OLD='whsec_fixture_old_not_real',NEW='whsec_fixture_new_not_real';
const NOW=1760000000;
const ORDER='12345678-1234-4123-8123-aabbccddeeff';
const REF='teyza-supplier-'+ORDER;
const EXPECTED={reference:REF,amount:67919,currency:'ZAR',mode:'test'};
const CALLBACK='https://teyza.co.za/api/supplier-commerce/payment-return';
const config={mode:'test',apiKey:TEST_KEY,callbackUrl:CALLBACK,webhookSecrets:[{id:'whk_old',secret:OLD},{id:'whk_new',secret:NEW}],nowSeconds:()=>NOW};
const defaultFetch=async()=>{throw Error('Unexpected fixture call');};
const adapter=opts=>createPaystackSupplier({...config,fetchImpl:defaultFetch,...opts});
const ok=data=>new Response(JSON.stringify({status:true,data}),{status:200,headers:{'content-type':'application/json'}});
const body=(ref=REF,extra={})=>Buffer.from(JSON.stringify({event:'charge.success',data:{id:123,reference:ref,status:'success',currency:'ZAR',domain:'test',amount:EXPECTED.amount,...extra}},null,2));
const hmac=(raw,secret,ts=undefined)=>createHmac('sha512',secret).update(ts===undefined?'':ts+'.').update(raw).digest('hex');
const headers=(raw,ts=NOW,secret=NEW,id='whk_new')=>({'Paystack-Signature':`t=${ts},v1=${id}:${hmac(raw,secret,ts)}`});
const rejectsCode=(f,code)=>assert.rejects(f,e=>e instanceof PaystackSupplierError&&e.code===code);
const throwsCode=(f,code)=>assert.throws(f,e=>e instanceof PaystackSupplierError&&e.code===code);

test('initialization uses only trusted server cents, reference, email, fixed hosted card callback',async()=>{
 let calls=0;const a=adapter({fetchImpl:async(url,opts)=>{calls++;assert.equal(url,'https://api.paystack.co/transaction/initialize');assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);assert.equal(opts.headers.Authorization,'Bearer '+TEST_KEY);
  assert.deepEqual(JSON.parse(opts.body),{email:'shopper@example.invalid',amount:67919,currency:'ZAR',reference:REF,channels:['card'],callback_url:CALLBACK});
  return ok({reference:REF,authorization_url:'https://checkout.paystack.com/test_checkout-123',access_code:'not-returned'});}});
 assert.deepEqual(await a.initialize({...EXPECTED,metadata:{amount:1},callback_url:'https://evil.invalid'},'shopper@example.invalid'),{reference:REF,authorization_url:'https://checkout.paystack.com/test_checkout-123'});
 assert.equal(calls,1);
});
test('bad amount/currency/mode/reference/email rejected without contacting provider; live must be enabled',async()=>{
 let calls=0;const a=adapter({fetchImpl:async()=>{calls++;throw Error('should not call');}});
 for(const x of [{...EXPECTED,amount:0},{...EXPECTED,amount:1.1},{...EXPECTED,amount:'100'},{...EXPECTED,currency:'USD'},{...EXPECTED,mode:'live'},{...EXPECTED,reference:'teyza-listing-X'},{...EXPECTED,reference:REF+'\n'},{...EXPECTED,reference:'../../transaction/initialize'}])await rejectsCode(()=>a.initialize(x,'a@example.invalid'),x.reference!==REF?'invalid_supplier_reference':'invalid_payment_expectation');
 await rejectsCode(()=>a.initialize(EXPECTED,'a\r\n@example.invalid'),'invalid_customer_email');
 const live=adapter({mode:'live',apiKey:'sk_live_fixture_secret_not_real',fetchImpl:async()=>{calls++;throw Error();}});
 await rejectsCode(()=>live.initialize({...EXPECTED,mode:'live'},'a@example.invalid'),'live_supplier_checkout_disabled');
 assert.equal(calls,0);
 throwsCode(()=>adapter({apiKey:'sk_live_fixture_secret_not_real'}),'invalid_paystack_api_key');
 for(const callbackUrl of ['https://evil.invalid/path','http://teyza.co.za/path','https://teyza.co.za/path?callback=evil','https://teyza.co.za@evil.invalid/path','https://teyza.co.za/path#e'])throwsCode(()=>adapter({callbackUrl}),'invalid_supplier_callback');
});
test('initialize response validates server-owned reference and strict Paystack checkout URL',async()=>{
 await rejectsCode(()=>adapter({fetchImpl:async()=>ok({reference:'wrong',authorization_url:'https://checkout.paystack.com/a'})}).initialize(EXPECTED,'a@example.invalid'),'provider_reference_mismatch');
 for(const u of ['http://checkout.paystack.com/a','https://checkout.paystack.com.evil.invalid/a','https://checkout.paystack.com@evil.invalid/a','https://checkout.paystack.com/a?q=bad','https://checkout.paystack.com/a#b','https://checkout.paystack.com/a/b','https://checkout.paystack.com/a\r\n'])await rejectsCode(()=>adapter({fetchImpl:async()=>ok({reference:REF,authorization_url:u})}).initialize(EXPECTED,'a@example.invalid'),'invalid_checkout_url');
});
test('verify authenticates a provider GET, distinguishes API OK from paid and never trusts amount/reference/currency/domain mismatch',async()=>{
 const data={id:123,amount:EXPECTED.amount,reference:REF,currency:'ZAR',domain:'test',status:'success',customer:{email:'private@example.invalid'},authorization:{authorization_code:'do-not-expose'}};
 const verify=extra=>adapter({fetchImpl:async(url,options)=>{assert.equal(url,'https://api.paystack.co/transaction/verify/'+REF);assert.equal(options.method,'GET');assert.equal(options.body,undefined);assert.equal(options.headers.Authorization,'Bearer '+TEST_KEY);return ok({...data,...extra});}}).verify(EXPECTED);
 assert.deepEqual(await verify({}),{id:'123',reference:REF,amount:67919,currency:'ZAR',domain:'test',status:'success'});
 for(const x of [{amount:1},{amount:'67919'},{currency:'USD'},{domain:'live'},{reference:'different'}])await rejectsCode(()=>verify(x),'provider_transaction_mismatch');
 for(const status of ['pending','failed','abandoned','reversed','ongoing'])await rejectsCode(()=>verify({status}),'payment_not_successful');
 for(const id of [0,-1,9007199254740992.5,'18446744073709551616','123\n',null]){
  // A numeric literal above JS safe integer serializes to an integer, whose exact
  // provider JSON representation is legitimately recoverable via reviver source.
  if(typeof id==='number'&&id>Number.MAX_SAFE_INTEGER)continue;
  await rejectsCode(()=>verify({id}),'invalid_paystack_transaction_id');
 }
 const huge=adapter({fetchImpl:async()=>new Response(`{"status":true,"data":{"id":18446744073709551615,"amount":67919,"reference":"${REF}","currency":"ZAR","domain":"test","status":"success"}}`)});
 assert.equal((await huge.verify(EXPECTED)).id,'18446744073709551615');
 assert.equal(transactionId('000123'),'123');
});
test('provider HTTP, malformed JSON, outer false, unsafe huge body errors fail closed and scrub provider details',async()=>{
 for(const [r,code] of [[new Response('secret provider error',{status:500}),'provider_http_error'],[new Response('not-json'),'invalid_provider_json'],[ok(null),'provider_request_unsuccessful'],[new Response(JSON.stringify({status:false,message:'secret should not leak'})),'provider_request_unsuccessful'],[new Response('x',{headers:{'content-length':'1048577'}}),'provider_response_too_large'],[new Response('x'.repeat(1048577)),'provider_response_too_large']])await rejectsCode(()=>adapter({fetchImpl:async()=>r}).verify(EXPECTED),code);
 await rejectsCode(()=>adapter({fetchImpl:async()=>{throw Error('Authorization: '+TEST_KEY);}}).verify(EXPECTED),'provider_transport_error');
});
test('modern Paystack signing rotates by matching key id, binds timestamp/raw bytes, and ignores non-supplier routes',()=>{
 const a=adapter(),raw=body(),trigger={kind:'supplier_charge_success',mode:'test',orderId:ORDER,reference:REF,transactionId:'123',dedupeKey:'paystack:test:charge.success:123'};
 assert.deepEqual(a.parseWebhook(raw,headers(raw)),trigger);
 const rotated={'paystack-signature':`t=${NOW},v1=whk_old:${hmac(raw,OLD,NOW)},v1=whk_new:${hmac(raw,NEW,NOW)},extra=future`};
 assert.deepEqual(a.parseWebhook(raw,rotated),trigger);
 assert.deepEqual(a.parseWebhook(raw,headers(raw,NOW,OLD,'whk_old')),trigger);
 throwsCode(()=>a.parseWebhook(raw,headers(raw,NOW,NEW,'whk_old')),'invalid_webhook_signature');
 throwsCode(()=>a.parseWebhook(raw,headers(raw,NOW-301)),'invalid_webhook_signature');
 throwsCode(()=>a.parseWebhook(raw,headers(raw,NOW+301)),'invalid_webhook_signature');
 throwsCode(()=>a.parseWebhook(raw,{'paystack-signature':`t=${NOW},t=${NOW},v1=whk_new:${hmac(raw,NEW,NOW)}`}),'invalid_webhook_signature');
 const other=body('local-order-ref');assert.deepEqual(a.parseWebhook(other,headers(other)),{kind:'ignored'});
 const notCharge=Buffer.from(JSON.stringify({event:'refund.processed',data:{reference:REF}}));assert.deepEqual(a.parseWebhook(notCharge,headers(notCharge)),{kind:'ignored'});
 // Resent webhook signed with new timestamp retains durable identity.
 assert.equal(a.parseWebhook(raw,headers(raw,NOW+1)).dedupeKey,a.parseWebhook(raw,headers(raw,NOW)).dedupeKey);
 throwsCode(()=>a.parseWebhook(Buffer.from(JSON.stringify(JSON.parse(raw))),headers(raw)),'invalid_webhook_signature');
 throwsCode(()=>a.parseWebhook(raw,{}),'invalid_webhook_signature');
 for(const change of [{status:'failed'},{domain:'live'},{currency:'USD'},{amount:0}]){const b=body(REF,change);throwsCode(()=>a.parseWebhook(b,headers(b)),'invalid_webhook_event');}
});
test('legacy signature requires explicit opt-in; invalid modern header cannot downgrade to valid legacy',()=>{
 const raw=body(),legacy={'x-paystack-signature':hmac(raw,TEST_KEY)};
 throwsCode(()=>adapter().parseWebhook(raw,legacy),'invalid_webhook_signature');
 const a=adapter({allowLegacyWebhook:true});assert.equal(a.parseWebhook(raw,legacy).kind,'supplier_charge_success');
 throwsCode(()=>a.parseWebhook(raw,{...legacy,'paystack-signature':'bad'}),'invalid_webhook_signature');
 throwsCode(()=>a.parseWebhook(Buffer.concat([raw,Buffer.from(' ')]),legacy),'invalid_webhook_signature');
 throwsCode(()=>a.parseWebhook(raw,{'x-paystack-signature':legacy['x-paystack-signature'],'X-Paystack-Signature':legacy['x-paystack-signature']}),'invalid_webhook_signature');
 throwsCode(()=>a.parseWebhook(raw,{'x-paystack-signature':[legacy['x-paystack-signature']]}),'invalid_webhook_signature');
});
test('actual existing checkout ledger fixture only moves paid after authenticated verify, dedupes callback and webhook retries; expiry goes to paid_review',async()=>{
 let now=1770000000000;const db=new DatabaseSync(':memory:'),ledger=new SupplierCheckoutLedger(db,{mode:'test',now:()=>now});
 try{
  const buyer='a'.repeat(64),request='12345678-1234-4123-8123-aabbccddeeff';
  const quote={offerFingerprint:'b'.repeat(64),addressHash:'c'.repeat(64),variantId:'CJ-item-stock-variant',amountCents:67919,maxSupplierLandedCents:40000,currency:'ZAR',quantity:1,expiresAt:now+60000};
  const row=ledger.create(buyer,request,quote),claim=ledger.claimInitialize(row.id,buyer);
  let calls=0;const a=adapter({fetchImpl:async(url,opts)=>{calls++;if(opts.method==='POST')return ok({reference:claim.reference,authorization_url:'https://checkout.paystack.com/fixture'});return ok({id:991,reference:claim.reference,amount:claim.amount,currency:'ZAR',domain:'test',status:'success'});}});
  ledger.recordInitialize(row.id,await a.initialize(claim,'a@example.invalid'));assert.equal(ledger.get(row.id).state,'checkout_open');
  const raw=body(claim.reference,{id:991});const ev=a.parseWebhook(raw,headers(raw));assert.equal(ev.orderId,row.id);assert.equal(ledger.get(row.id).state,'checkout_open');
  // The callback and duplicate webhook both require the same authenticated proof.
  const expected={reference:claim.reference,amount:quote.amountCents,currency:'ZAR',mode:'test'};
  assert.equal(ledger.recordVerifiedPayment(row.id,await a.verify(expected)).state,'paid');
  assert.equal(ledger.recordVerifiedPayment(row.id,await a.verify(expected)).paystack_tx,'991');assert.equal(calls,3);
  const second=ledger.create(buyer,'22345678-1234-4123-8123-aabbccddeeff',quote),secondClaim=ledger.claimInitialize(second.id,buyer);
  ledger.recordInitialize(second.id,await adapter({fetchImpl:async()=>ok({reference:secondClaim.reference,authorization_url:'https://checkout.paystack.com/fixture2'})}).initialize(secondClaim,'a@example.invalid'));
  now+=61000;
  const v=await adapter({fetchImpl:async()=>ok({reference:secondClaim.reference,id:992,amount:quote.amountCents,currency:'ZAR',domain:'test',status:'success'})}).verify(secondClaim);
  assert.equal(ledger.recordVerifiedPayment(second.id,v).state,'paid_review');assert.throws(()=>ledger.claimFulfilment(second.id,{}),/fulfilment_not_allowed/);
 }finally{db.close();}
});
