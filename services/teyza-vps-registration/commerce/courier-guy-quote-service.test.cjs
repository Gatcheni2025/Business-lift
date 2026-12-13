'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCourierGuyQuoteService,normalize,cents}=require('./courier-guy-quote-service.cjs');
const response={rates:[
 {service_level:{code:'PRI',name:'Priority'},rate:206.17},
 {service_level:{code:'ECO',name:'Economy'},rate:141.13,rate_excluding_vat:122.72173913},
 {service_level:{code:'SDX',name:'Same Day Express'},rate:1135.16},
 {service_level:{code:'BAD',name:'Invalid'},rate:0.001}
]};
const address={street_address:'1 Example Street',local_area:'Example Suburb',city:'Durban',zone:'KwaZulu-Natal',code:'4001',country:'ZA',type:'business'};
const input={registrationId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',shopperUid:'fixture-shopper',items:[{id:'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',quantity:1}],serviceCode:'ECO',packing:{collection_address:address,delivery_address:{...address,street_address:'2 Example Street',city:'Sandton',zone:'Gauteng',code:'2196'},parcels:[{submitted_length_cm:30,submitted_width_cm:20,submitted_height_cm:15,submitted_weight_kg:2}]}};
test('live observed sample: exact cents, cheapest first, invalid gross excluded',()=>{
 assert.deepEqual(normalize(response).map(r=>[r.serviceCode,r.deliveryFeeCents]),[['ECO',14113],['PRI',20617],['SDX',113516]]);
 assert.equal(cents('141.13000'),14113);
 assert.throws(()=>cents('141.131'));
});
test('only fresh carrier response is written to the quote ledger; item pricing comes from DB',async()=>{
 let calls=0,stored=0;
 const svc=createCourierGuyQuoteService({secret:'fixture-only-key',fetchImpl:async(url,req)=>{
  calls++;assert.equal(url,'https://api.portal.thecourierguy.co.za/rates');
  assert.equal(req.method,'POST');assert.deepEqual(JSON.parse(req.body),input.packing);
  return {status:200,text:async()=>JSON.stringify(response)};
 },db:{query:async(sql,args)=>{
  stored++;assert.match(sql,/courier_quote_store_tcg/);
  assert.equal(args[5],'ECO');assert.equal(args[6],14113);
  return {rows:[{response:{status:200,result:{quoteId:args[0],carrier:'courier_guy',currency:'ZAR',serviceCode:'ECO',subtotalCents:25000,deliveryFeeCents:14113,totalCents:39113}}}]};
 }}});
 const result=await svc.quoteAndStore(input);
 assert.equal(result.totalCents,39113);assert.equal(calls,1);assert.equal(stored,1);
 await assert.rejects(()=>svc.quoteAndStore({...input,serviceCode:'UNKNOWN'}));
 assert.equal(stored,1);
 await assert.rejects(()=>svc.quoteAndStore({...input,packing:{...input.packing,parcels:[{...input.packing.parcels[0],submitted_weight_kg:0}]}}));
 assert.equal(calls,2);
});
test('provider failure never writes a quote',async()=>{
 const svc=createCourierGuyQuoteService({secret:'fixture-only-key',fetchImpl:async()=>({status:401}),db:{query:async()=>assert.fail('unexpected DB call')}});
 await assert.rejects(()=>svc.quoteAndStore(input));
});
