'use strict';
// Isolated GitHub Actions PostgreSQL container ONLY. No production account, token or data.
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {createServer}=require('./business-services-sidecar-158.cjs');
const {createBusinessServicesHandler}=require('./business-services-158.cjs');
test('HTTP to PostgreSQL: matching, two quotations, booking, cancellation, no payments',async t=>{
 assert.equal(process.env.TEYZA_SERVICES_FIXTURE_ONLY,'yes');
 const container=process.env.TEYZA_SERVICES_FIXTURE_CONTAINER;
 assert.match(container,/^[a-f0-9]{12,64}$/);
 const psql=(sql,vars=[])=>execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-U','postgres','-d','services_test','-v','ON_ERROR_STOP=1',...vars],{input:sql,encoding:'utf8',timeout:10000}).trim();
 psql('GRANT USAGE ON SCHEMA teyza_registration TO teyza_commerce_api;');
 const tokens=new Map(['owner1','owner2','owner3','owner4','http-shopper1','http-shopper2'].map(id=>['fixture-token-'+id+'-158',id]));
 const db={query:async(sql,params)=>{
  assert.equal(sql,'SELECT teyza_registration.bs_api($1,$2,$3,$4,$5,$6::jsonb) AS response');
  const vars=params.flatMap((v,i)=>['-v','v'+i+'='+v]);
  const json=psql("SET ROLE teyza_commerce_api; SELECT teyza_registration.bs_api(:'v0',:'v1',:'v2',:'v3',:'v4',:'v5'::jsonb);",vars);
  return {rows:[{response:JSON.parse(json)}]};
 }};
 const verify=async token=>{const id=tokens.get(token);return id?{firebaseUid:id,providerId:'google.com',providerSubject:id,email:'fixture@example.invalid',emailVerified:true}:null;};
 const server=createServer(createBusinessServicesHandler({db,verify,enabled:true}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/api/commerce/v1/services';
 async function call(id,action,data={},status=200){
  const r=await fetch(url,{method:'POST',headers:{authorization:'Bearer fixture-token-'+id+'-158','content-type':'application/json'},body:JSON.stringify({action,data})});
  const j=await r.json();assert.equal(r.status,status,action+': '+JSON.stringify(j));if(status===200)assert.equal(j.checkoutEnabled,false);return j;
 }
 const offer={revision:0,category:'cleaning',title:'Fixture cleaning',description:'Fixture service only',pricingMode:'quote',priceCents:null,radiusKm:20,active:true};
 await call('owner1','service_offer_save',{...offer,id:randomUUID()});
 await call('owner2','service_offer_save',{...offer,id:randomUUID()});
 await call('owner3','service_offer_save',{...offer,id:randomUUID()},403);
 await call('owner4','service_offer_save',{...offer,id:randomUUID()});
 const request={category:'cleaning',latitude:-29.85,longitude:31.02,radiusKm:20,requestKey:randomUUID(),area:'Durban',description:'Fixture-only cleaning request',preferredAt:null};
 const made=await call('http-shopper1','service_request',request);assert.equal(made.matched,2);
 const rid=made.requestId;
 assert.equal((await call('http-shopper1','service_request',request)).requestId,rid);
 const ownerInbox=await call('owner1','service_owner_inbox');assert(ownerInbox.requests.some(x=>x.id===rid));
 const distantInbox=await call('owner4','service_owner_inbox');assert(!distantInbox.requests.some(x=>x.id===rid));
 assert(!(await call('http-shopper2','service_my_requests')).requests.some(x=>x.id===rid));
 const iso=ms=>new Date(Date.now()+ms).toISOString(),day=86400000;
 const quote={requestId:rid,revision:0,amountCents:25000,terms:'Fixture cleaning scope',startsAt:iso(day*5),endsAt:iso(day*5+3600000),expiresAt:iso(day)};
 const q1=await call('owner1','service_quote',quote);
 const q2=await call('owner2','service_quote',{...quote,amountCents:23000});
 const result=(await call('http-shopper1','service_my_requests')).requests.find(x=>x.id===rid);
 assert.equal(result.quotes.length,2);assert(result.quotes.some(q=>q.id===q1.quoteId));assert(result.quotes.some(q=>q.id===q2.quoteId));
 await call('http-shopper2','service_accept_quote',{requestId:rid,quoteId:q2.quoteId,revision:1},403);
 const booked=await call('http-shopper1','service_accept_quote',{requestId:rid,quoteId:q2.quoteId,revision:1});
 const customer=(await call('http-shopper1','service_my_requests')).requests.find(x=>x.id===rid);
 assert.equal(customer.booking.id,booked.bookingId);assert.equal(customer.booking.state,'confirmed');assert.equal(customer.booking.agreedCents,23000);
 const provider=(await call('owner2','service_owner_inbox')).requests.find(x=>x.id===rid);
 assert.equal(provider.booking.id,booked.bookingId);
 await call('http-shopper1','service_cancel',{requestId:rid});
 assert.equal((await call('http-shopper1','service_my_requests')).requests.find(x=>x.id===rid).booking.state,'cancelled');
 const payment=await fetch(url.replace('/services','/payment'));assert.equal(payment.status,404);
 console.log('BUSINESS_SERVICES_HTTP_POSTGRES_LIFECYCLE_PASSED; FIXTURE_IDENTITIES_ONLY; CHECKOUT_DISABLED');
});
