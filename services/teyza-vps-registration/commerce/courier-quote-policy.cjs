'use strict';
// Server-side policy for binding a verified courier quotation to a future
// checkout. This module does not expose a route, create orders, or book parcels.
// The caller must source the merchandise total and seller/parcel/destination
// fingerprint from the server's own validated catalogue and fulfilment data.
const {createHash,createHmac,timingSafeEqual}=require('node:crypto');
const TTL_MS=5*60*1000;
const MAX_CENTS=5000000;
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const cents=v=>Number.isSafeInteger(v)&&v>0&&v<=MAX_CENTS;
const fail=()=>{throw new Error('Courier quotation needs refresh or review');};
function context(c){
 if(!c||!uuid(c.registrationId)||typeof c.shopperUid!=='string'||c.shopperUid.length<1||c.shopperUid.length>128||
 !digest(c.fulfilmentFingerprint)||!cents(c.merchandiseCents))fail();
 return [c.registrationId,c.shopperUid,c.fulfilmentFingerprint,c.merchandiseCents];
}
// Rates are the normalized results of the authenticated carrier request;
// never use rates submitted by a shopper or estimated in a mobile app.
function rate(r){
 if(!r||r.currency!=='ZAR'||typeof r.serviceCode!=='string'||!/^[A-Za-z0-9 _-]{1,60}$/.test(r.serviceCode)||
 !cents(r.deliveryFeeCents))fail();
 return [r.serviceCode,r.deliveryFeeCents];
}
function keyCheck(key){if(!Buffer.isBuffer(key)||key.length<32)fail();}
function mac(key,payload){return createHmac('sha256',key).update('teyza-courier-quote-v1\0').update(JSON.stringify(payload)).digest('hex');}
function issueQuote(key,c,r,now=Date.now()){
 keyCheck(key);if(!Number.isSafeInteger(now)||now<0)fail();
 const [registrationId,shopperUid,fulfilmentFingerprint,merchandiseCents]=context(c);
 const [serviceCode,deliveryFeeCents]=rate(r);
 if(merchandiseCents+deliveryFeeCents>MAX_CENTS)fail();
 const payload={v:1,carrier:'courier_guy',registrationId,shopperUid,fulfilmentFingerprint,merchandiseCents,serviceCode,deliveryFeeCents,
 currency:'ZAR',issuedAt:now,expiresAt:now+TTL_MS};
 return {payload,signature:mac(key,payload)};
}
function acceptQuote(key,quote,c,freshRate,now=Date.now()){
 keyCheck(key);const expected=context(c), currentRate=rate(freshRate), p=quote?.payload;
 if(!p||!digest(quote.signature)||p.v!==1||p.carrier!=='courier_guy'||p.currency!=='ZAR'||
 !Number.isSafeInteger(now)||!Number.isSafeInteger(p.issuedAt)||p.expiresAt!==p.issuedAt+TTL_MS||now<p.issuedAt||now>=p.expiresAt)fail();
 const signed=Buffer.from(mac(key,p),'hex'),present=Buffer.from(quote.signature,'hex');
 if(!timingSafeEqual(signed,present))fail();
 if(JSON.stringify(context(p))!==JSON.stringify(expected)||JSON.stringify(rate(p))!==JSON.stringify(currentRate))fail();
 const totalCents=p.merchandiseCents+p.deliveryFeeCents;
 if(totalCents<10000||totalCents>MAX_CENTS)fail();
 // Proposed split for a Teyza-funded shipment. Teyza's product commission
 // is zero; the platform retains only the exact courier charge.
 // This is not yet the active Paystack allocation contract.
 return {currency:'ZAR',subtotalCents:p.merchandiseCents,deliveryFeeCents:p.deliveryFeeCents,totalCents,
 platformCents:p.deliveryFeeCents,sellerGrossCents:p.merchandiseCents,commissionCents:0,feeBearer:'subaccount',
 serviceCode:p.serviceCode,quoteDigest:createHash('sha256').update(JSON.stringify(p)).digest('hex')};
}
module.exports={issueQuote,acceptQuote,TTL_MS};
