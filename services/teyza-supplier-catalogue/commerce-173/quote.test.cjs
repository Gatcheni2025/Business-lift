'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {idFor}=require('../commerce-165/domestic.cjs');
const {makeQuote,quoteReady}=require('./quote.cjs');
const {makeGuestQuote}=require('./guest-cart.cjs');
function fixture(){
 let now=Date.parse('2026-12-26T12:00:00Z');
 const products=new Map(),entries=[];
 for(const [sku,price,approved,sale] of [['AB-1',23515,23516,23516],['XY-2',50000,50000,45000]]){
  const id=idFor(sku);products.set(id,{id,sku,title:'Product '+sku,price,stock:10,fingerprint:idFor('fingerprint-'+sku)});
  entries.push({id,regular:price,approvedRegular:approved,sale,marginVerified:true,minimumBps:700});
 }
 const readStock=()=>({start:now-1000,end:now+300000,products});
 const readPrices=()=>({schema:170,currency:'ZAR',generatedAt:new Date(now-1000).toISOString(),validUntil:new Date(now+240000).toISOString(),entries});
 const request={items:entries.map(x=>({productId:x.id,quantity:1})),address:{recipient:'Test Shopper',phone:'+27821234567',line1:'Example road',line2:'Unit 1',city:'Durban',province:'KwaZulu-Natal',postalCode:'4001',country:'ZA',suburb:'Berea',addressType:'business'},supplierDataConsent:true};
 const guestQuote=async lines=>({unitPrices:new Map(lines.map(l=>[l.id,l.sale])),shippingCents:9212,estimatedArrivalFrom:'2026-12-28',estimatedArrivalTo:'2026-12-30',deliveryService:'Courier Door to Door Delivery – Economy',validUntil:now+300000});
 return {readStock,readPrices,clock:()=>now,advance:x=>now+=x,request,guestQuote,entries,products,buyer:{uid:'fixture',shopper:true,email:'test@example.invalid'}};
}
test('guest quote uses exact approved per-line regular/promotion values, actual delivery and no ledger save',async()=>{
 const f=fixture();let saved=0;
 const quote=await makeQuote({...f,save:async()=>saved++})(f.buyer,f.request);
 assert.equal(quote.quoteSchema,173);assert.equal(quote.payable,false);assert.equal(saved,0);
 assert.equal(quote.subtotalCents,68516);assert.equal(quote.shippingCents,9212);assert.equal(quote.totalCents,77728);assert.equal(quote.estimatedArrivalTo,'2026-12-30');
 assert.deepEqual(quote.items.map(x=>x.approvedUnitCents),[23516,45000]);
 assert.equal(JSON.stringify(quote).includes('AB-1'),true); // title only; no SKU field or address
 assert.equal(quote.items.some(x=>'sku'in x),false);assert.equal('address'in quote,false);
 assert.equal(quoteReady(f),true);
});
test('consent, exact IDs, quantity, duplicate lines, missing approval and price expiry fail before returning quote',async()=>{
 const f=fixture();let calls=0;const q=makeQuote({...f,guestQuote:async l=>{calls++;return f.guestQuote(l);}});
 for(const r of [{...f.request,supplierDataConsent:false},{...f.request,items:[{productId:f.entries[0].id,quantity:11}]},{...f.request,items:[f.request.items[0],f.request.items[0]]},{...f.request,items:[{...f.request.items[0],price:1}]}])await assert.rejects(q(f.buyer,r));
 assert.equal(calls,0);
 f.entries.splice(0,1);await assert.rejects(q(f.buyer,f.request));assert.equal(calls,0);
});
test('offsetting price/approval changes and stock/fingerprint changes are rejected after remote delivery',async()=>{
 const f=fixture();
 await assert.rejects(makeQuote({...f,guestQuote:async lines=>{const r=await f.guestQuote(lines);f.entries[0].regular++;f.entries[0].approvedRegular++;f.entries[0].sale++;f.products.get(f.entries[0].id).price++;f.entries[1].regular--;f.entries[1].approvedRegular--;f.entries[1].sale--;f.products.get(f.entries[1].id).price--;return r;}})(f.buyer,f.request));
 const x=fixture();await assert.rejects(makeQuote({...x,guestQuote:async lines=>{x.products.get(x.entries[0].id).stock--;return x.guestQuote(lines);}})(x.buyer,x.request));
 const y=fixture();await assert.rejects(makeQuote({...y,guestQuote:async lines=>{const r=await y.guestQuote(lines);r.unitPrices.set(lines[0].id,99999);return r;}})(y.buyer,y.request));
});
function guestFixture({wrongSku=false,wrongAddress=false,wrongFee=false,noEta=false}={}){
 const f=fixture(),skus=[...f.products.values()].map(p=>p.sku);
 let token='fixture-token',sid=[];
 const calls=[];
 const fake=async(u,o)=>{
  assert.equal(u.origin,'https://gadgetgyz.com');assert.equal(o.redirect,'error');
  const path=u.pathname.split('/v1/')[1];calls.push(path);
  assert.ok(['products','cart','cart/add-item','cart/update-customer'].includes(path));
  if(path==='products'){assert.equal(o.method,'GET');return Response.json([{id:skus.indexOf(u.searchParams.get('search'))+1,sku:u.searchParams.get('search'),is_in_stock:true,is_purchasable:true,type:'simple'}]);}
  if(path==='cart')return Response.json({items:[]},{headers:{'cart-token':token}});
  assert.equal(o.headers['Cart-Token'],token);
  const b=JSON.parse(o.body);
  if(path==='cart/add-item'){sid.push(b.id);return Response.json({});}
  assert.deepEqual(sid,[1,2]);assert.deepEqual(Object.keys(b.shipping_address).sort(),['address_1','address_2','city','country','postcode','state']);
  assert.equal(b.shipping_address.address_2,'Unit 1, Berea');assert.equal(JSON.stringify(b).includes('Test Shopper'),false);assert.equal(JSON.stringify(b).includes('+27'),false);
  const zar={currency_code:'ZAR',currency_minor_unit:2};
  return Response.json({shipping_address:{...b.shipping_address,...(wrongAddress?{address_2:'Other'}:{})},items:[{id:1,sku:wrongSku?'X':skus[0],quantity:1,totals:{...zar,line_total:'23516',line_total_tax:'0'}},{id:2,sku:skus[1],quantity:1,totals:{...zar,line_total:'45000',line_total_tax:'0'}}],
  totals:{...zar,total_shipping:'9212',total_shipping_tax:'0',total_price:wrongFee?'77729':'77728'},shipping_rates:[{shipping_rates:[{selected:true,method_id:'bobgo_shipping',name:'Courier Door to Door Delivery &#8211; Economy',price:'9212',taxes:'0',...zar,meta_data:[{key:'min_delivery_date',value:'2026-12-28'},...(noEta?[]:[{key:'max_delivery_date',value:'2026-12-30'}])]}]}]});
 };
 return {f,calls,guestQuote:makeGuestQuote({fetchImpl:fake,clock:f.clock})};
}
test('supplier Store API guest cart quote sends only address needed, exact full basket, matches selected rates and dates',async()=>{
 const {f,calls,guestQuote}=guestFixture();const r=await makeQuote({...f,guestQuote})(f.buyer,f.request);
 assert.equal(r.totalCents,77728);assert.equal(r.deliveryService,'Courier Door to Door Delivery – Economy');assert.deepEqual(calls,['products','products','cart','cart/add-item','cart/add-item','cart/update-customer']);
});
for(const k of ['wrongSku','wrongAddress','wrongFee','noEta'])test('supplier guest quote rejects '+k,async()=>{
 const {f,guestQuote}=guestFixture({[k]:true});await assert.rejects(makeQuote({...f,guestQuote})(f.buyer,f.request));
});
module.exports={fixture};
