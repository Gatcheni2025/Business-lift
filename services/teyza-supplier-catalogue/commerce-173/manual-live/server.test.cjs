'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHmac}=require('node:crypto');
const {createRuntime}=require('./server.cjs');
const {contextDigest}=require('./quote.cjs');
const {createPaystackSupplier}=require('../commerce-159/paystack-supplier-159.cjs');
const {addressHash}=require('../commerce-160/cart-quote.cjs');
const {fixture}=require('./quote.test.cjs');
const ROUTE='/api/commerce/v1/supplier-checkout',WEBHOOK='/api/commerce/v1/supplier-webhook';
const TOKEN='fixture'.repeat(10),KEY='sk_live_fixture_only_not_a_real_provider_key_000000000';
function runtime({payable=false,withAuthority=payable}={}){
 const f=fixture();let saves=0,claims=0,initializes=0,verifies=0,queue=true,policy=payable,settings=payable;
 let fee=9212;const quotes=new Map(),payments=new Map(),requests=new Map(),events=new Map();
 const ledger={
  readSettings:async()=>({checkoutEnabled:settings,livePaymentsEnabled:settings,manualFulfilmentEnabled:true,fulfilmentEnabled:false}),
  save:async q=>{saves++;quotes.set(q.quoteId,structuredClone(q));return q.quoteId;},
  readQuoteItems:async p=>{const q=quotes.get(p.quoteId);if(q?.shopperUid!==p.uid||Date.parse(q.expiresAt)<=f.clock())return null;
   // PostgreSQL JSONB can reorder nested object keys.
   return q.items.map(x=>({...x,delivery:Object.fromEntries(Object.entries(x.delivery).reverse()),manualSnapshot:x.manualSnapshot&&Object.fromEntries(Object.entries(x.manualSnapshot).reverse())}));},
  claim:async p=>{
   claims++;const q=quotes.get(p.quoteId);
   if(!q||q.shopperUid!==p.uid||addressHash(p.address)!==q.addressHash||Date.parse(q.expiresAt)<=f.clock()||!settings)throw Error('reject');
   const old=requests.get(p.requestId);if(old){if(old.quoteId!==p.quoteId)throw Error('conflict');return {...payments.get(old.reference),claimed:false};}
   if([...requests.values()].some(x=>x.quoteId===p.quoteId))throw Error('duplicate quote');
   const orderId=randomUUID(),reference='teyza-supplier-'+orderId;
   const payment={orderId,reference,amount:q.totalCents,currency:'ZAR',mode:'live',email:p.email,state:'initializing',orderStatus:'awaiting_payment',expiresAt:q.expiresAt};
   payments.set(reference,payment);requests.set(p.requestId,{quoteId:p.quoteId,reference});return {...payment,claimed:true};
  },
  recordCheckout:async(ref,mode,url)=>{const p=payments.get(ref);assert.equal(mode,'live');p.state=url?'checkout_open':'payment_unknown';p.authorization_url=url;return p;},
  state:async(uid,ref,mode)=>payments.get(ref)||null,
  recordVerified:async v=>{const p=payments.get(v.reference);assert.equal(p.amount,v.amount);p.state='paid';p.orderStatus='manual_fulfilment_pending';return p;},
  queueEvent:async e=>{if(events.has(e.dedupeKey))return events.get(e.dedupeKey);events.set(e.dedupeKey,'queued');return 'queued';},
  completeEvent:async e=>{events.set(e.dedupeKey,'verified');return true;},
  pending:async()=>[]
 };
 const provider=createPaystackSupplier({mode:'live',apiKey:KEY,allowLiveInitialize:true,allowLegacyWebhook:true,callbackUrl:'https://teyza.co.za/api/commerce/v1/supplier-return',fetchImpl:async(url,o)=>{
  assert.equal(new URL(url).origin,'https://api.paystack.co');
  if(new URL(url).pathname==='/transaction/initialize'){
   initializes++;const b=JSON.parse(o.body);const p=payments.get(b.reference);assert.equal(b.amount,p.amount);assert.equal(b.currency,'ZAR');assert.equal(b.email,'test@example.invalid');
   return Response.json({status:true,data:{reference:b.reference,authorization_url:'https://checkout.paystack.com/fixture'}});
  }
  if(new URL(url).pathname.startsWith('/transaction/verify/')){
   verifies++;const ref=decodeURIComponent(new URL(url).pathname.split('/').at(-1)),p=payments.get(ref);return Response.json({status:true,data:{id:691000001,reference:ref,amount:p.amount,currency:'ZAR',domain:'live',status:'success'}});
  }
  throw Error('No other provider action allowed');
 }});
 const authority={ready:async()=>policy};
 const {handle}=createRuntime({...f,ledger,provider,guestQuote:async lines=>({...await f.guestQuote(lines),shippingCents:fee}),queueReady:async()=>queue,
  verifyIdentity:async token=>{assert.equal(token,TOKEN);return {firebaseUid:'fixture',providerSubject:'fixture-subject',providerId:'google.com',email:'test@example.invalid',emailVerified:true};},
  paymentAuthority:withAuthority?authority:null});
 const send=async(action,data,auth=true)=>{const raw=Buffer.from(JSON.stringify({action,data}));return handle({url:ROUTE,method:'POST',headers:{'content-type':'application/json','content-length':String(raw.length),...(auth?{authorization:'Bearer '+TOKEN}:{})},readBytes:async()=>raw});};
 const get=()=>handle({url:ROUTE,method:'GET'});
 const webhook=async ref=>{const p=payments.get(ref),raw=Buffer.from(JSON.stringify({event:'charge.success',data:{id:691000001,reference:ref,amount:p.amount,currency:'ZAR',domain:'live',status:'success'}}));return handle({url:WEBHOOK,method:'POST',headers:{'content-type':'application/json','content-length':String(raw.length),'x-paystack-signature':createHmac('sha512',KEY).update(raw).digest('hex')},readBytes:async()=>raw});};
 return {f,send,get,webhook,counts:()=>({saves,claims,initializes,verifies}),quotes,payments,setPolicy:v=>policy=v,setFee:v=>fee=v,setQueue:v=>queue=v};
}
test('OFF default quotes even with SQL flags paused; no payable ledger, legacy checkout and checkout173 blocked, auth enforced',async()=>{
 const r=runtime();const h=await r.get();assert.equal(h.body.quoteEnabled,true);assert.equal(h.body.quoteSchema,173);assert.equal(h.body.checkoutEnabled,false);
 assert.equal((await r.send('quote',r.f.request,false)).status,401);
 const q=await r.send('quote',r.f.request);assert.equal(q.status,200);assert.equal(q.body.quote.payable,false);
 const data={quoteId:q.body.quote.quoteId,requestId:randomUUID(),address:r.f.request.address};
 assert.equal((await r.send('checkout',data)).status,409);assert.equal((await r.send('checkout173',data)).status,409);
 assert.deepEqual(r.counts(),{saves:0,claims:0,initializes:0,verifies:0});
});
test('even legacy SQL flags ON cannot initialize without verified authority; any old quote is blocked',async()=>{
 const r=runtime({payable:true,withAuthority:false});assert.equal((await r.get()).body.checkoutEnabled,false);
 const q=await r.send('quote',r.f.request);assert.equal(q.body.quote.payable,false);
 assert.equal((await r.send('checkout173',{quoteId:randomUUID(),requestId:randomUUID(),address:r.f.request.address})).status,409);
 assert.deepEqual(r.counts(),{saves:0,claims:0,initializes:0,verifies:0});
});
test('Teyza risk without supplier reservation: exact quote and authenticated checkout173, no duplicate Paystack initialize, manual fulfillment after verify/webhook',async()=>{
 const r=runtime({payable:true});assert.equal((await r.get()).body.checkoutEnabled,true);
 const q=await r.send('quote',r.f.request);assert.equal(q.status,200);assert.equal(q.body.quote.payable,true);
 assert.equal(q.body.quote.rateBasis,'supplier_guest_cart');
 const data={quoteId:q.body.quote.quoteId,requestId:randomUUID(),address:r.f.request.address};
 assert.equal((await r.send('checkout',data)).status,409);
 const p=await r.send('checkout173',data);assert.equal(p.status,200);assert.equal(p.body.payment.amountCents,77728);assert.ok(p.body.payment.checkoutUrl);
 const again=await r.send('checkout173',data);assert.equal(again.status,200);assert.equal(again.body.payment.reference,p.body.payment.reference);assert.equal(r.counts().initializes,1);
 const ref=p.body.payment.reference;
 r.setPolicy(false);assert.equal((await r.get()).body.checkoutEnabled,false);
 const status=await r.send('status',{reference:ref});assert.equal(status.status,200);assert.equal(status.body.payment.checkoutUrl,undefined);
 const verified=await r.send('verify',{reference:ref});assert.equal(verified.status,200);assert.equal(verified.body.payment.orderStatus,'manual_fulfilment_pending');
 assert.equal((await r.webhook(ref)).status,200);assert.equal((await r.webhook(ref)).status,200);assert.equal(r.counts().initializes,1);
});
for(const k of ['policy','fee','stock','prices','expired','tampered','legacy_quote','refundPolicy','addressChange','queue','missingSnapshot','reservationClaim']){
 test('claim rejects '+k+' before provider initialize',async()=>{
  const r=runtime({payable:true});const q=(await r.send('quote',r.f.request)).body.quote;
  const data={quoteId:q.quoteId,requestId:randomUUID(),address:r.f.request.address};
  const line=r.quotes.get(q.quoteId).items[0];
  if(k==='refundPolicy')line.manualSnapshot.unavailable='ignore';
  if(k==='reservationClaim')line.manualSnapshot.stockReserved=true;
  if(k==='missingSnapshot')delete line.manualSnapshot;
  if(k==='queue')r.setQueue(false);
  if(k==='addressChange')data.address={...data.address,line1:'45 Other road'};
  if(k==='policy')r.setPolicy(false);
  if(k==='fee')r.setFee(9213);
  if(k==='stock')r.f.products.get(r.f.entries[0].id).stock--;
  if(k==='prices'){r.f.entries[0].approvedRegular--;r.f.entries[0].sale--;r.f.entries[1].approvedRegular++;r.f.entries[1].sale++;}
  if(k==='expired')r.f.advance(240001);
  if(k==='tampered')data.totalCents=1;
  if(k==='legacy_quote')delete r.quotes.get(q.quoteId).items[0].quoteSchema;
  const p=await r.send('checkout173',data);assert.notEqual(p.status,200);assert.equal(r.counts().initializes,0);
 });
}
