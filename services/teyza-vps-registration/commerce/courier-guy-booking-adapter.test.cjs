'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCourierBookingAdapter}=require('./courier-guy-booking-adapter.cjs');
const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',reference='TZS-'+'a'.repeat(32);
const a={street_address:'1 Example Street',local_area:'Example',city:'Durban',zone:'KwaZulu-Natal',code:'4001',country:'ZA',type:'business'};
const packing={collection_address:a,delivery_address:{...a,street_address:'2 Example Street',city:'Sandton',zone:'Gauteng',code:'2196'},parcels:[{submitted_length_cm:30,submitted_width_cm:20,submitted_height_cm:15,submitted_weight_kg:2}]};
const contact={name:'Fixture',mobile_number:'0310000000',email:'fixture@example.invalid'};
const p={orderId:id,bookingReference:reference,state:'awaiting_booking',paymentState:'paid',paymentEnvironment:'live',sellerConfirmed:true,carrier:'courier_guy',deliveryFeeCents:14113,subtotalCents:25000,totalCents:39113,platformCents:14113,splitVerified:true,fundingAuthorized:true,collectionContact:contact,deliveryContact:contact,serviceCode:'ECO',packing};
function fixture({data=p,fee=141.13,response={},enabled=true,claimed=true}={}){
 const calls=[];let saved=0,reviews=0;
 const adapter=createCourierBookingAdapter({secret:'fixture-only-key',enabled,ledger:{
  readPaid:async()=>data,claim:async()=>{calls.push('claim');return claimed;},
  record:async()=>{saved++;return true;},review:async()=>{reviews++;},readShipment:async()=>({orderId:id,bookingReference:reference,providerShipmentId:'123',trackingReference:'EXAMPLE'})},
  fetchImpl:async(url,req)=>{
   if(url.endsWith('/rates')){calls.push('rates');return {status:200,text:async()=>JSON.stringify({rates:[{service_level:{code:'ECO',name:'Economy'},rate:fee}]})};}
   if(url.endsWith('/shipments')){calls.push('book');assert.equal(JSON.parse(req.body).customer_reference,reference);return {status:201,text:async()=>JSON.stringify(response)};}
   if(url.includes('/tracking/shipments?'))return {status:200,text:async()=>JSON.stringify({shipments:[{shipment_id:123,customer_reference:reference,short_tracking_reference:'EXAMPLE',status:'delivered',tracking_events:[{id:456,status:'delivered',date:'2026-12-13T12:00:00Z',source:'private',message:'private'}]}]})};
   if(url.endsWith('/shipments/label?id=123'))return {status:200,text:async()=>JSON.stringify({url:'https://s3.eu-west-1.amazonaws.com/shiplogic-labels/fixture.pdf?X-Amz-Expires=86400&X-Amz-Signature=fixture'})};
   assert.fail('unexpected provider request');
 }});
 return {adapter,calls,counts:()=>[saved,reviews]};
}
test('disabled, unpaid, unfunded and unverified split never call provider',async()=>{
 for(const f of [fixture({enabled:false}),fixture({data:{...p,paymentState:'pending'}}),fixture({data:{...p,fundingAuthorized:false}}),fixture({data:{...p,splitVerified:false}})]){
  await assert.rejects(()=>f.adapter.book(id));assert.deepEqual(f.calls,[]);
 }
});
test('changed price and duplicate claim never submit shipment',async()=>{
 const changed=fixture({fee:142});await assert.rejects(()=>changed.adapter.book(id));assert.deepEqual(changed.calls,['rates']);
 const duplicate=fixture({claimed:false});await assert.rejects(()=>duplicate.adapter.book(id));assert.deepEqual(duplicate.calls,['rates','claim']);
});
test('unrecognized provider response enters review, never retries booking',async()=>{
 const f=fixture({response:{id:123,customer_reference:reference,short_tracking_reference:'EXAMPLE',service_level_code:'ECO',status:'submitted'}});
 await assert.rejects(()=>f.adapter.book(id));
 assert.deepEqual(f.calls,['rates','claim','book']);assert.deepEqual(f.counts(),[0,1]);
});
test('strict success fixture and sanitized tracking projection',async()=>{
 const f=fixture({response:{id:123,customer_reference:reference,short_tracking_reference:'EXAMPLE',service_level_code:'ECO',status:'submitted',rate:141.13}});
 assert.deepEqual(await f.adapter.book(id),{providerShipmentId:'123',trackingReference:'EXAMPLE',carrierChargeCents:14113});
 assert.deepEqual(f.counts(),[1,0]);
 const tracked=await f.adapter.track(id);
 assert.equal(tracked.trackingReference,'EXAMPLE');assert.equal(tracked.status,'delivered');assert.equal(tracked.events.length,1);assert.equal(tracked.events[0].status,'delivered');assert.equal(tracked.events[0].occurredAt,'2026-12-13T12:00:00.000Z');assert.equal(Object.hasOwn(tracked.events[0],'source'),false);assert.equal(tracked.trackingUrl,'https://portal.thecourierguy.co.za/track?ref=EXAMPLE');
 assert.match((await f.adapter.waybill(id)).waybillUrl,/shiplogic-labels\/fixture\.pdf/);
});
