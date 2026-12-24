'use strict';
// Isolated supplier cart/checkout boundary. Keep disabled until approved commercial,
// fulfilment and all deployment prerequisites are independently verified.
const http=require('node:http'),{address,addressHash}=require('./cart-quote.cjs');
const {supplierReference}=require('../commerce-159/paystack-supplier-159.cjs');
const ROUTE='/api/commerce/v1/supplier-checkout',WEBHOOK='/api/commerce/v1/supplier-webhook',RETURN='/api/commerce/v1/supplier-return';
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const fail=status=>Object.assign(Error('Supplier checkout unavailable'),{status});
const deny=status=>({status,body:{ok:false,error:'Supplier checkout unavailable.'}});
const success=body=>({status:200,body:{ok:true,...body}});
const str=(x,min,max)=>typeof x==='string'&&x.length>=min&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
function buyer(v){
 if(v?.emailVerified!==true||!str(v.firebaseUid,1,128)||!str(v.providerSubject,1,128)||
 !['google.com','apple.com','facebook.com'].includes(v.providerId)||!str(v.email,3,254))throw fail(401);
 return {uid:v.firebaseUid,email:v.email,shopper:true};
}
function publicPayment(p,clock){
 if(!p||!p.reference||!uuid(p.orderId)||p.currency!=='ZAR'||!Number.isSafeInteger(p.amount)||p.amount<1)throw fail(409);
 supplierReference(p.reference);
 const result={orderId:p.orderId,reference:p.reference,amountCents:p.amount,currency:'ZAR',state:p.state,orderStatus:p.orderStatus};
 if(p.state==='checkout_open'&&Date.parse(p.expiresAt)>clock()&&typeof p.authorization_url==='string'&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]+$/.test(p.authorization_url))result.checkoutUrl=p.authorization_url;
 return result;
}
function makeHandler({verifyIdentity,cartQuote,ledger,provider,mode='test',enabled=false,liveRuntimeReady=false,manualLive=false,clock=Date.now}){
 if(typeof verifyIdentity!=='function'||typeof cartQuote!=='function'||!ledger||!provider||provider.mode!==mode||!['test','live'].includes(mode))throw Error('Supplier dependencies required');
 let minute=-1,total=0,inflight=0;const users=new Map();
 const liveReady=async()=>typeof liveRuntimeReady==='function'?await liveRuntimeReady()===true:liveRuntimeReady===true;
 function throttle(){
  const m=Math.floor(clock()/60000);if(m!==minute){minute=m;total=0;users.clear();}
  if(++total>120||inflight>=6)throw fail(429);
 }
 async function verifiedPayment(p,expectedTx){
  if(!p)throw fail(404);
  if(['paid','paid_review','test_paid','refunded'].includes(p.state)&&expectedTx===undefined)return p;
  const result=await provider.verify(p);
  if(expectedTx!==undefined&&String(result.id)!==String(expectedTx))throw fail(409);
  if(result.status!=='success'||result.reference!==p.reference||result.domain!==mode||result.amount!==p.amount||result.currency!=='ZAR')throw fail(409);
  const saved=await ledger.recordVerified(result);if(!saved)throw fail(409);return saved;
 }
 return async req=>{
  if(![ROUTE,WEBHOOK].includes(req.url))return deny(404);
  if(!enabled)return deny(503);
  let held=false;
  try{
   if(req.url===ROUTE&&req.method==='GET'){
    const s=await ledger.readSettings();
    const ready=mode==='live'&&await liveReady()&&s.checkoutEnabled===true&&s.livePaymentsEnabled===true&&(manualLive?s.manualFulfilmentEnabled===true&&s.fulfilmentEnabled===false:s.fulfilmentEnabled===true&&s.manualFulfilmentEnabled!==true);
    return success({schema:1,checkoutEnabled:ready,...(manualLive?{fulfilmentMode:'manual',automaticSupplierDebits:false}:{} )});
   }
   const h=req.headers||{},len=Number(h['content-length']);
   if(req.method!=='POST')return deny(405);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||
      !Number.isSafeInteger(len)||len<1||len>(req.url===WEBHOOK?1024*1024:32000))return deny(400);
   throttle();inflight++;held=true;
   if(req.url===WEBHOOK){
    const raw=await req.readBytes(len);
    let e;try{e=provider.parseWebhook(raw,h);}catch{return deny(401);}
    if(e.kind==='ignored')return success({});
    if(e.mode!==mode)return deny(400);
    const state=await ledger.queueEvent(e);
    if(state==='unknown'||state==='verified')return success({});
    if(state!=='queued')return deny(503);
    const p=await ledger.state(null,e.reference,mode);
    await verifiedPayment(p,e.transactionId);
    if(await ledger.completeEvent(e)!==true)return deny(503);
    return success({});
   }
   if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   const shopper=buyer(await verifyIdentity(h.authorization.slice(7)));
   const calls=(users.get(shopper.uid)||0)+1;users.set(shopper.uid,calls);if(calls>20)return deny(429);
   const raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let body;try{body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!exact(body,['action','data']))return deny(400);
   if(body.action==='quote'){
    if(mode==='live'&&!await liveReady())return deny(503);
    return success({quote:await cartQuote(shopper,body.data)});
   }
   if(body.action==='checkout'){
    if(!exact(body.data,['quoteId','requestId','address'])||!uuid(body.data.quoteId)||!uuid(body.data.requestId))return deny(400);
    if(mode==='live'&&!await liveReady())return deny(503);
    let a;try{a=address(body.data.address);}catch{return deny(400);}
    const p=await ledger.claim({uid:shopper.uid,email:shopper.email,quoteId:body.data.quoteId,requestId:body.data.requestId,address:a,addressHash:addressHash(a),mode});
    if(!p||p.mode!==mode||p.email?.toLowerCase()!==shopper.email.toLowerCase())return deny(409);
    if(p.claimed!==true)return success({payment:publicPayment(p,clock)});
    let hosted;
    try{hosted=await provider.initialize(p,shopper.email);}catch{
     // Provider initialization may be ambiguous. Reconcile exact reference only.
     await ledger.recordCheckout(p.reference,mode,null);return deny(503);
    }
    if(hosted.reference!==p.reference)return deny(503);
    const saved=await ledger.recordCheckout(p.reference,mode,hosted.authorization_url);
    return success({payment:publicPayment(saved,clock)});
   }
   if(body.action==='verify'){
    if(!exact(body.data,['reference']))return deny(400);try{supplierReference(body.data.reference);}catch{return deny(400);}
    const p=await ledger.state(shopper.uid,body.data.reference,mode);
    if(!p)return deny(404);
    const saved=await verifiedPayment(p);
    return success({payment:publicPayment(saved,clock)});
   }
   if(body.action==='status'){
    if(!exact(body.data,['reference']))return deny(400);try{supplierReference(body.data.reference);}catch{return deny(400);}
    const p=await ledger.state(shopper.uid,body.data.reference,mode);if(!p)return deny(404);
    return success({payment:publicPayment(p,clock)});
   }
   return deny(400);
  }catch(e){return deny([400,401,403,404,409,429,503].includes(e?.status)?e.status:503);}
  finally{if(held)inflight--;}
 };
}
function createServer(handle){
 const server=http.createServer({maxHeaderSize:16384,requestTimeout:30000,headersTimeout:10000},async(req,res)=>{
  // Provider browser redirect is only a navigation affordance. Never reflect
  // reference/query data into HTML or treat the redirect as payment evidence.
  if(req.method==='GET'&&typeof req.url==='string'&&req.url.split('?')[0]===RETURN){
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'"}); 
   res.end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Teyza checkout return</title><body style="background:#fcf8f0;color:#174b3c;font:16px system-ui;padding:2rem"><h1>Return to Teyza</h1><p>Open Teyza and check your supplier payment status. A return from Paystack does not confirm payment or supplier fulfilment.</p><p><a href="https://teyza.co.za/">Back to Teyza</a></p></body></html>');
   return;
  }
  let out;try{out=await handle({url:req.url,method:req.method,headers:req.headers,readBytes:async len=>{
   let n=0;const chunks=[];for await(const c of req){n+=c.length;if(n>len||n>1024*1024)throw fail(400);chunks.push(c);}
   if(n!==len)throw fail(400);return Buffer.concat(chunks,n);
  }});}catch{out=deny(503);}
  res.writeHead(out.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'",'Connection':'close'});
  res.end(JSON.stringify(out.body));
 });server.maxConnections=16;return server;
}
module.exports={makeHandler,createServer,ROUTE,WEBHOOK,RETURN};
