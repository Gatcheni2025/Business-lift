'use strict';
// Private provider adapter for a future authorized, durably claimed booking.
// Do not expose this as an endpoint. No live API call on import.
// The exact production shipment response has not yet been observed; unknown
// outcomes are review-required and must never trigger a second POST.
const {createCourierGuyQuoteService,cents:exactRateCents}=require('./courier-guy-quote-service.cjs');
const {createHash}=require('node:crypto');
const HOST='https://api.portal.thecourierguy.co.za';
const fail=()=>{throw Error('Courier shipment requires review');};
const text=(v,n)=>typeof v==='string'&&v.length>0&&v.length<=n&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const ref=v=>typeof v==='string'&&/^TZS-[a-f0-9]{32}$/.test(v);
const tracking=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const cents=v=>Number.isSafeInteger(v)&&v>0&&v<=5000000;
function contact(c){
 if(!c||!text(c.name,160)||!text(c.mobile_number,25)||!/^\+?[0-9 ()-]{9,25}$/.test(c.mobile_number)||!text(c.email,254)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email))fail();
 return {name:c.name,mobile_number:c.mobile_number,email:c.email};
}
function createCourierBookingAdapter({secret,fetchImpl=globalThis.fetch,ledger,enabled=false}={}){
 if(typeof secret!=='string'||!/^[!-~]{10,4096}$/.test(secret)||typeof fetchImpl!=='function'||!ledger||
 !['readPaid','claim','record','review','readShipment'].every(k=>typeof ledger[k]==='function'))fail();
 const quote=createCourierGuyQuoteService({secret,fetchImpl,db:{query:async()=>fail()}});
 async function request(path,method='GET',body){
  const res=await fetchImpl(HOST+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000),
    headers:{Authorization:'Bearer '+secret,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  if(![200,201].includes(res.status))fail();
  const raw=await res.text();if(raw.length>2000000)fail();return JSON.parse(raw);
 }
 async function book(orderId){
  if(enabled!==true||!uuid(orderId))fail();
  // readPaid must verify the durable order and payment ledger, seller parcel,
  // and allocation from the verified Paystack transaction, not client flags.
  const p=await ledger.readPaid(orderId);
  if(!p||p.orderId!==orderId||!ref(p.bookingReference)||p.state!=='awaiting_booking'||p.paymentState!=='paid'||
    p.paymentEnvironment!=='live'||p.sellerConfirmed!==true||p.carrier!=='courier_guy'||!cents(p.deliveryFeeCents)||
    !cents(p.subtotalCents)||p.totalCents!==p.subtotalCents+p.deliveryFeeCents||p.totalCents<10000||
    p.platformCents!==p.deliveryFeeCents||p.splitVerified!==true||p.fundingAuthorized!==true)fail();
  const collection=contact(p.collectionContact),delivery=contact(p.deliveryContact);
  const fresh=await quote.liveRates(p.packing);
  const selected=fresh.rates.find(r=>r.serviceCode===p.serviceCode);
  if(!selected||selected.deliveryFeeCents!==p.deliveryFeeCents)fail();
  const body={...fresh.body,collection_contact:collection,delivery_contact:delivery,
    service_level_code:p.serviceCode,customer_reference:p.bookingReference};
  // Compare-and-set before side effect. A timeout after this point is
  // ambiguous: manual provider reconciliation, never retry the POST.
  if(await ledger.claim(orderId,p.bookingReference,p.deliveryFeeCents)!==true)fail();
  try{
   const x=await request('/shipments','POST',body);
   if(!x||!Number.isSafeInteger(x.id)||x.id<1||x.customer_reference!==p.bookingReference||
     !tracking(x.short_tracking_reference)||x.service_level_code!==p.serviceCode||x.status!=='submitted')fail();
   // ShipLogic SDK response fixtures report a rate in rand. This is still
   // candidate contract evidence, not a verified live charge. Only a
   // confirmed carrier response contract may enable the booking worker.
   const charged=exactRateCents(x.rate);
   if(charged!==p.deliveryFeeCents)fail();
   const record={providerShipmentId:String(x.id),trackingReference:x.short_tracking_reference,carrierChargeCents:charged};
   if(await ledger.record(orderId,p.bookingReference,record)!==true)fail();
   return record;
  }catch(e){
   await ledger.review(orderId,p.bookingReference);
   throw e;
  }
 }
 async function booked(orderId){
  if(!uuid(orderId))fail();
  const p=await ledger.readShipment(orderId);
  if(!p||p.orderId!==orderId||!tracking(p.trackingReference)||!ref(p.bookingReference)||!/^[1-9][0-9]{0,19}$/.test(p.providerShipmentId))fail();
  return p;
 }
 async function track(orderId){
  const p=await booked(orderId);
  const x=await request('/tracking/shipments?tracking_reference='+encodeURIComponent(p.trackingReference));
  if(!Array.isArray(x?.shipments)||x.shipments.length>100)fail();
  const found=x.shipments.filter(s=>String(s.shipment_id)===p.providerShipmentId&&s.customer_reference===p.bookingReference&&s.short_tracking_reference===p.trackingReference);
  if(found.length!==1)fail();
  const item=found[0];
  if(!text(item.status,80)||!Array.isArray(item.tracking_events)||item.tracking_events.length>1000)fail();
  const events=[];
  for(const event of item.tracking_events){
   if(!Number.isSafeInteger(event.id)||event.id<1||!text(event.status,80)||typeof event.date!=='string'||!Number.isFinite(Date.parse(event.date)))fail();
   // Do not expose carrier staff, delivery address, recipient or free-form
   // message fields. Derive a stable deduplication fingerprint from IDs.
   events.push({eventFingerprint:createHash('sha256').update(p.providerShipmentId+':'+event.id).digest('hex'),status:event.status,occurredAt:new Date(event.date).toISOString()});
  }
  return {trackingReference:p.trackingReference,status:item.status,events,
   trackingUrl:'https://portal.thecourierguy.co.za/track?ref='+encodeURIComponent(p.trackingReference)};
 }
 async function waybill(orderId){
  // The caller must authorize the seller or authorized fulfilment staff.
  // This returns a fresh signed label link, never a customer-facing secret.
  const p=await booked(orderId);
  const x=await request('/shipments/label?id='+encodeURIComponent(p.providerShipmentId));
  const value=x?.url;
  if(typeof value!=='string'||value.length>4000)fail();
  const u=new URL(value);
  // Only known AWS S3 HTTPS URL forms; no redirects or credential forwarding.
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||
    !/^(?:[a-z0-9][a-z0-9.-]*\.)?s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(u.hostname)||
    !u.pathname.endsWith('.pdf')||!u.searchParams.has('X-Amz-Signature')||
    !u.searchParams.has('X-Amz-Expires'))fail();
  return {trackingReference:p.trackingReference,waybillUrl:value};
 }
 return {book,track,waybill};
}
module.exports={createCourierBookingAdapter};
