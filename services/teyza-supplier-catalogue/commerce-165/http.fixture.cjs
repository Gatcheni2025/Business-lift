'use strict';
// Disposable local database only. Auth and Paystack are injected fakes.
const {test}=require('node:test'), assert=require('node:assert/strict'), {randomUUID}=require('node:crypto');
const {rateForBasket}=require('./rates.cjs');
const {fixture}=require('./domestic.test.cjs');
const {makeManualServer}=require('./server.cjs');
test('HTTP to restricted PostgreSQL, paid order desk, replay, stock reservation and manual-only health',async t=>{
 assert.equal(process.env.TEYZA_GG_FIXTURE,'isolated');
 const {Client}=require('pg');
 const client=new Client({host:'127.0.0.1',port:5432,user:'postgres',database:'domestic_fixture',password:'fixture'});
 await client.connect();
 t.after(()=>client.end());
 const sql=(s,args)=>client.query(s,args);
 await sql('BEGIN');
 await sql('CREATE SCHEMA teyza_registration; CREATE ROLE teyza_supplier_http LOGIN INHERIT; GRANT teyza_supplier_checkout_api TO teyza_supplier_http; SET LOCAL ROLE teyza_supplier_http');
 const db={query:sql};
 let initialized=0,payment,queue=true;
 const provider={mode:'live',initialize:async p=>{initialized++;payment=p;return {reference:p.reference,authorization_url:'https://checkout.paystack.com/fixture'};},
  verify:async p=>({status:'success',id:'691000001',reference:p.reference,amount:payment.amount,currency:'ZAR',domain:'live'})};
 const {read:original,request}=fixture();
 const sandbox=process.env.TEYZA_BOBGO_SANDBOX_TEST==='yes';
 const qa=sandbox?require('./sandbox167.cjs'):null;
 if(sandbox){
   request.address={...request.address,...qa.dest};
   request.items=request.items.slice(0,1);
 }
 const read=()=>{
   const state=original();
   if(sandbox){
     const id=request.items[0].productId;
     state.products.set(id,{...state.products.get(id),price:40900});
   }
   return state;
 };
 const auto=process.env.TEYZA_BOBGO_FIXTURE==='yes';
 const profile={confirmed:true,bobGoApproved:true,
  collection_address:{street_address:'Example Road',local_area:'Example',city:'Sandton',zone:'Gauteng',code:'2196',country:'ZA',type:'business'},
  parcel:{submitted_length_cm:30,submitted_width_cm:20,submitted_height_cm:15,submitted_weight_kg:2}};
 const bob=sandbox?qa.playback():auto?require('./bobgo.cjs').bobGo({key:'fixture',serviceIds:[1731],
  profiles:Object.fromEntries(Array.from(read().products.values(),p=>[p.sku,profile])),
  send:async()=>Response.json({rates:[{type:'door',currency:'ZAR',total_price:112,id:1731,service_code:'bobgo_1731_0'}]})}):null;
 const {server}=await makeManualServer({db,provider,rate:rateForBasket({db,bob}),read,queueReady:async()=>queue,verifyIdentity:async()=>({
  emailVerified:true,email:'buyer@example.invalid',firebaseUid:'fixture',providerSubject:'abc',providerId:'google.com'})});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port+'/api/commerce/v1/supplier-checkout';
 const get=async()=> (await fetch(url)).json();
 const send=async(action,data,code=200,auth=true)=>{
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...(auth?{authorization:'Bearer '+'x'.repeat(60)}:{})},body:JSON.stringify({action,data})});
  assert.equal(r.status,code,action+' failed, status '+r.status);
  return r.json();
 };
 assert.equal((await get()).checkoutEnabled,false);
 await sql('RESET ROLE; UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true,live_payments_enabled=true,manual_fulfilment_enabled=true WHERE id=1; SET LOCAL ROLE teyza_supplier_http');
 assert.equal((await get()).checkoutEnabled,true);assert.equal((await get()).supplier,'gadgetgyz');
 queue=false;assert.equal((await get()).checkoutEnabled,false);queue=true;
 await send('quote',request,401,false);
 async function price(basket){
  const first=await send('quote',basket);
  if(sandbox){
    assert.equal(first.quote.pendingDelivery,undefined);
    assert.equal(first.quote.subtotalCents,81800);
    assert.ok(first.quote.shippingCents>0);
    assert.equal(first.quote.totalCents,81800+first.quote.shippingCents);
    return first;
  }
  if(auto){
   assert.equal(first.quote.shippingCents,11200);
   assert.equal(first.quote.pendingDelivery,undefined);
   return first;
  }
  assert.equal(first.quote.pendingDelivery,true);
  await sql('RESET ROLE; SET LOCAL ROLE teyza_supplier_manual_admin');
  const pending=(await sql('SELECT teyza_supplier_commerce.delivery_desk() AS items')).rows[0].items;
  assert.equal(pending.length,1);
  assert.equal(pending[0].delivery.phone,undefined);
  await sql("SELECT teyza_supplier_commerce.delivery_price($1,11200::bigint)",[pending[0].id]);
  await sql('RESET ROLE; SET LOCAL ROLE teyza_supplier_http');
  return send('quote',basket);
 }
 const {quote}=await price(request);
 const data={quoteId:quote.quoteId,requestId:randomUUID(),address:request.address};
 const result=await send('checkout',data);
 assert.equal(result.payment.amountCents,sandbox?quote.totalCents:491200);
 if(sandbox)console.log('Checkout ZAR cents',JSON.stringify({subtotal:quote.subtotalCents,shipping:quote.shippingCents,payment:result.payment.amountCents}));
 assert.equal((await send('checkout',data)).payment.reference,result.payment.reference);
 assert.equal(initialized,1);
 const v=await send('verify',{reference:payment.reference});
 assert.equal(v.payment.orderStatus,'manual_fulfilment_pending');
 if(sandbox){
   assert.equal(payment.amount,quote.totalCents);
   await sql('RESET ROLE; SET LOCAL ROLE teyza_supplier_manual_admin');
   const rows=(await sql('SELECT teyza_supplier_commerce.manual_queue() AS items')).rows[0].items;
   assert.equal(rows.length,1);
   assert.equal(rows[0].state,'awaiting_supplier');
   await sql('RESET ROLE');
   assert.equal((await sql('SELECT count(*)::int AS n FROM teyza_supplier_commerce.fulfilment_jobs')).rows[0].n,0);
   console.log('Sandbox rate accepted immediately. One simulated payment, one manual queue entry, zero automated jobs.');
   require('node:fs').writeFileSync(require('node:path').join(process.env.RUNNER_TEMP,'qa167-screen.json'),
     JSON.stringify({request,quote,payment:{...result.payment,checkoutUrl:null},verified:v.payment}),{mode:0o600});
   return sql('ROLLBACK');
 }
 const next=await price({...request,items:[{...request.items[0],quantity:24}]});
 await send('checkout',{...data,requestId:randomUUID(),quoteId:next.quote.quoteId},409);
 assert.equal(initialized,1);
 await sql('ROLLBACK');
});
