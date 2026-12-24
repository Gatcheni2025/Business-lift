'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),{randomUUID}=require('node:crypto');
const {makeHandler,createServer,ROUTE,WEBHOOK,RETURN}=require('./supplier-http.cjs');
const addr={recipient:'Fixture User',phone:'+27820000000',line1:'1 Test Street',line2:'',city:'Durban',province:'KwaZulu-Natal',postalCode:'4001',country:'ZA'};
const auth='Bearer '+'a'.repeat(30),other='Bearer '+'b'.repeat(30),req={quoteId:randomUUID(),requestId:randomUUID(),address:addr};
function fixture(overrides={}){
 const row={orderId:randomUUID(),amount:2000,currency:'ZAR',mode:'test',email:'fixture@example.invalid',state:'initializing',orderStatus:'awaiting_payment',expiresAt:new Date(Date.now()+600000).toISOString()};
 row.reference='teyza-supplier-'+row.orderId;
 let initialized=0,committed=0,event='queued';
 const ledger={readSettings:async()=>({checkoutEnabled:true,livePaymentsEnabled:false,fulfilmentEnabled:false}),claim:async input=>{
  assert.equal(input.uid,'fixture-shopper');assert.equal(input.email,row.email);assert.ok(input.addressHash);return {...row,claimed:initialized===0};
 },state:async(uid,ref)=>uid!==null&&uid!=='fixture-shopper'||ref!==row.reference?null:row,recordCheckout:async(ref,mode,url)=>{assert.equal(ref,row.reference);assert.equal(mode,'test');row.state=url?'checkout_open':'payment_unknown';row.authorization_url=url;return row;},
 recordVerified:async v=>{assert.equal(v.reference,row.reference);assert.equal(v.amount,2000);committed++;row.state='test_paid';row.orderStatus='test_paid';return row;},
 queueEvent:async()=>event,completeEvent:async()=>{event='verified';return true;}};
 const provider={mode:'test',initialize:async(p,email)=>{initialized++;assert.equal(email,row.email);assert.equal(p.amount,2000);return {reference:p.reference,authorization_url:'https://checkout.paystack.com/fixture'};},
 verify:async p=>({reference:p.reference,status:'success',amount:p.amount,currency:'ZAR',domain:'test',id:'1234'}),
 parseWebhook:(raw,h)=>{if(h['x-fixture-signature']!=='verified')throw Error();return {kind:'supplier_charge_success',mode:'test',reference:row.reference,transactionId:'1234',dedupeKey:'paystack:test:charge.success:1234'};}};
 const base={verifyIdentity:async token=>({firebaseUid:token==='a'.repeat(30)?'fixture-shopper':'other',emailVerified:true,providerSubject:'fixture-id',providerId:'google.com',email:row.email}),
 cartQuote:async()=>({quoteId:req.quoteId,totalCents:2000}),ledger,provider,enabled:true,...overrides};
 return {handler:makeHandler(base),row,counters:()=>({initialized,committed}),ledger,provider,base};
}
async function runRequest(handler,route,body,authorization=auth,extra={}){
 const raw=Buffer.from(JSON.stringify(body));
 return handler({url:route,method:'POST',headers:{'content-length':String(raw.length),'content-type':'application/json',authorization,...extra},readBytes:async()=>raw});
}
test('real HTTP fixture checkout uses owned ledger, duplicate request does not reinit, verifies once',async()=>{
 const f=fixture(),server=createServer(f.handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const url='http://127.0.0.1:'+server.address().port+ROUTE;
  const send=(action,data,token=auth)=>fetch(url,{method:'POST',headers:{Authorization:token,'Content-Type':'application/json'},body:JSON.stringify({action,data})});
  const first=await send('checkout',req);assert.equal(first.status,200);const a=await first.json();assert.equal(a.payment.checkoutUrl,'https://checkout.paystack.com/fixture');
  const repeat=await send('checkout',req);assert.equal(repeat.status,200);assert.equal(f.counters().initialized,1);
  const wrong=await send('verify',{reference:f.row.reference},other);assert.equal(wrong.status,404);
  const good=await send('verify',{reference:f.row.reference});assert.equal(good.status,200);assert.equal((await good.json()).payment.state,'test_paid');
  await send('verify',{reference:f.row.reference});assert.equal(f.counters().committed,1);
 }finally{await new Promise(r=>server.close(r));}
});
test('rejects invalid auth, client amounts, and disabled checkout before provider calls',async()=>{
 const f=fixture();assert.equal((await runRequest(f.handler,ROUTE,{action:'checkout',data:req},'')).status,401);
 assert.equal((await runRequest(f.handler,ROUTE,{action:'checkout',data:{...req,totalCents:1}})).status,400);
 assert.equal((await runRequest(makeHandler({...f.base,enabled:false}),ROUTE,{action:'checkout',data:req})).status,503);
 assert.equal(f.counters().initialized,0);
});
test('webhook requires signature, persists dedupe then verifies and rejects duplicate event',async()=>{
 const f=fixture();assert.equal((await runRequest(f.handler,WEBHOOK,{},'',{})).status,401);
 const good=await runRequest(f.handler,WEBHOOK,{},'',{'x-fixture-signature':'verified'});assert.equal(good.status,200);
 const duplicate=await runRequest(f.handler,WEBHOOK,{},'',{'x-fixture-signature':'verified'});assert.equal(duplicate.status,200);assert.equal(f.counters().committed,1);
});
test('wrong provider amount or event transaction never becomes paid',async()=>{
 const f=fixture(),handler=makeHandler({...f.base,provider:{...f.provider,verify:async()=>({reference:f.row.reference,status:'success',amount:1,currency:'ZAR',domain:'test',id:'999'})}});
 const r=await runRequest(handler,WEBHOOK,{},'',{'x-fixture-signature':'verified'});assert.equal(r.status,409);assert.equal(f.counters().committed,0);
});

test('hosted return page is not payment confirmation and never reflects reference data',async()=>{
 const f=fixture(),server=createServer(f.handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const response=await fetch('http://127.0.0.1:'+server.address().port+RETURN+'?reference=UNTRUSTED-REFERENCE');
  assert.equal(response.status,200);const body=await response.text();assert.match(body,/does not confirm payment/);assert.doesNotMatch(body,/UNTRUSTED-REFERENCE/);
  assert.equal(f.counters().committed,0);
 }finally{await new Promise(r=>server.close(r));}
});
