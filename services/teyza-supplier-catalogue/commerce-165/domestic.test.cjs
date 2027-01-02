'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {idFor,project,makeQuote,revalidate}=require('./domestic.cjs');
const {createPaystackSupplier}=require('../commerce-159/paystack-supplier-159.cjs');
const {randomUUID}=require('node:crypto');
const address={recipient:'Demo buyer',line1:'Unit 12',line2:'',city:'Durban',suburb:'Berea',addressType:'residential',postalCode:'4001',province:'KwaZulu-Natal',country:'ZA',phone:'+27110000000'};
const buyer={shopper:true,uid:'fixture'};
function fixture(now=Date.now()){
 const rows=Array.from({length:12},(_,n)=>({sku:'G'+n,title:'Key '+n,category:'Electronics',unitCostCents:17000,quantity:25,referenceRetailCents:20000,reason:'browse_eligible'}));
 const validUntil=new Date(now+1800000).toISOString();
 const feed={scope:'gadgetgyz_domestic_browse',schema:1,currency:'ZAR',generatedAt:new Date(now).toISOString(),validUntil,
 entries:rows.map(r=>({id:idFor(r.sku),category:r.category,title:r.title,source:'gadgetgyz_domestic_browse',priceCents:20000,published:true,currency:'ZAR',validUntil}))};
 const data=project(feed,{rows},now),read=()=>({...data,products:new Map(data.products.map(p=>[p.id,p]))});
 const request={items:data.products.map(p=>({productId:p.id,quantity:2})),address,supplierDataConsent:true};
 return {rows,feed,read,request};
}
test('Fresh reviewed domestic SKUs only, stale or mismatched feed fails closed',()=>{
 const {feed,rows}=fixture();
 assert.equal(project(feed,{rows}).products.length,12);
 assert.throws(()=>project(feed,{rows},Date.now()+1800001));
 rows[0].quantity=0;assert.throws(()=>project(feed,{rows}));
 rows[0].quantity=20;feed.entries[0].source='cj';assert.throws(()=>project(feed,{rows}));
});
test('Multi-product server quote includes one basket fee, no import charge and no client prices',async()=>{
 const {read,request}=fixture();let saved;
 const quote=makeQuote({read,rate:async()=>({cents:11200,until:Date.now()+300000,source:"fixture"}),save:async q=>{saved=q;return q.quoteId;}});
 const q=await quote(buyer,request);
 assert.equal(q.totalCents,491200);assert.equal(q.importCents,0);assert.equal(q.shippingCents,11200);
 assert.ok(saved.items.every(i=>i.provider==='gadgetgyz'&&i.supplierBalanceApproved===false));
 revalidate(saved.items,read);
 saved.items[0].fingerprint='changed';assert.throws(()=>revalidate(saved.items,read));
 await assert.rejects(quote(buyer,{...request,totalCents:1}));
 await assert.rejects(quote(buyer,{...request,supplierDataConsent:false}));
 const line=request.items[0];
 for(const items of [[line,line],[{...line,quantity:26}],[{...line,productId:'b'.repeat(64)}],[{...line,unitCents:1}]]){
  await assert.rejects(quote(buyer,{...request,items}));
 }
});
test('Only the approved live adapter can initialise a hosted payment (stubbed requests)',async()=>{
 const reference='teyza-supplier-'+randomUUID(),amount=491200;
 const options={mode:'live',apiKey:'sk_live_fixtureonly',callbackUrl:'https://teyza.co.za/api/commerce/v1/supplier-return',
  fetchImpl:async(url,opt)=>{
   assert.equal(JSON.parse(opt.body).amount,amount);
   return new Response(JSON.stringify({status:true,data:{reference,authorization_url:'https://checkout.paystack.com/fixture'}}));
  }};
 const p={amount,reference,mode:'live',currency:'ZAR'};
 await assert.rejects(createPaystackSupplier(options).initialize(p,'fixture@example.invalid'));
 assert.equal((await createPaystackSupplier({...options,allowLiveInitialize:true}).initialize(p,'fixture@example.invalid')).reference,reference);
});
module.exports={fixture};
test('Courier Guy rates use the exact dispatch and destination and fall back to staff without invented weights or a flat fee',async()=>{
 const {rateForBasket}=require('./rates.cjs');
 const {createCourierGuyQuoteService}=require('../../teyza-vps-registration/commerce/courier-guy-quote-service.cjs');
 const db={query:async()=>({rows:[{result:{pending:true}}]})};
 let calls=0;
 const courier=createCourierGuyQuoteService({db,secret:'fixture-key',fetchImpl:async(url,opt)=>{
  calls++;
  assert.equal(url,'https://api.portal.thecourierguy.co.za/rates');
  const body=JSON.parse(opt.body);
  assert.equal(body.delivery_address.local_area,'Berea');
  assert.equal(body.parcels.length,2);
  assert.equal(body.delivery_address.phone,undefined);
  return new Response(JSON.stringify({rates:[{service_level:{code:'ECO',name:'Economy'},rate:141.13}]}));
 }});
 const profiles={G0:{confirmed:true,individuallyPacked:true,
  collection_address:{street_address:'Example road',local_area:'Example',city:'Sandton',zone:'Gauteng',code:'2196',country:'ZA',type:'business'},
  parcel:{submitted_length_cm:30,submitted_width_cm:20,submitted_height_cm:15,submitted_weight_kg:2}}};
 const rate=rateForBasket({db,courier,profiles});
 const req={uid:'fixture',dest:address,items:[{sku:'G0',productId:'a',quantity:2}]};
 assert.equal((await rate(req)).cents,14113);
 delete profiles.G0;
 assert.equal(await rate(req),null);assert.equal(calls,1);
});
