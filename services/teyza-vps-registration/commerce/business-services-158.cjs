'use strict';
// On the existing VPS commerce trust boundary. No payment adapters or cloud data access.
const ROUTE='/api/commerce/v1/services';
const categories=new Set(['plumber','electrician','cleaning','salon','mechanic','building','gardening','laundry','repairs','professional','technology','education','photography','transport','other']);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const number=(x,a,b)=>typeof x==='number'&&Number.isFinite(x)&&x>=a&&x<=b;
const str=(x,a,b)=>typeof x==='string'&&x.trim().length>=a&&x.length<=b&&!/[\x00-\x1f\x7f]/.test(x);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(x)&&Number.isFinite(Date.parse(x));
const region=d=>categories.has(d.category)&&number(d.latitude,-35,-22)&&number(d.longitude,16,34)&&int(d.radiusKm,1,50);
function valid(a,d){
 const regionKeys=['category','latitude','longitude','radiusKm'];
 if(['service_offers','service_owner_inbox','service_my_requests'].includes(a))return exact(d,[]);
 if(a==='service_discover')return exact(d,regionKeys)&&region(d);
 if(a==='service_request')return exact(d,[...regionKeys,'requestKey','area','description','preferredAt'])&&region(d)&&uuid(d.requestKey)&&str(d.area,2,100)&&str(d.description,10,1000)&&(d.preferredAt===null||date(d.preferredAt));
 if(a==='service_offer_save')return exact(d,['id','revision','category','title','description','pricingMode','priceCents','radiusKm','active'])&&uuid(d.id)&&int(d.revision,0,1000000)&&categories.has(d.category)&&str(d.title,3,120)&&str(d.description,0,1000)&&['quote','fixed','callout'].includes(d.pricingMode)&&(d.pricingMode==='quote'?d.priceCents===null:int(d.priceCents,1,100000000))&&int(d.radiusKm,1,50)&&typeof d.active==='boolean';
 if(a==='service_quote')return exact(d,['requestId','revision','amountCents','terms','startsAt','endsAt','expiresAt'])&&uuid(d.requestId)&&int(d.revision,0,1000000)&&int(d.amountCents,1,100000000)&&str(d.terms,3,1000)&&date(d.startsAt)&&date(d.endsAt)&&date(d.expiresAt);
 if(a==='service_accept_quote')return exact(d,['requestId','quoteId','revision'])&&uuid(d.requestId)&&uuid(d.quoteId)&&int(d.revision,1,1000000);
 if(['service_cancel','service_complete'].includes(a))return exact(d,['requestId'])&&uuid(d.requestId);
 return false;
}
const deny=status=>({status,body:{ok:false,error:'Service request unavailable.'}});
function createBusinessServicesHandler({db,verify,other=async()=>deny(404),enabled=false,clock=Date.now}={}){
 if(typeof db?.query!=='function'||typeof verify!=='function')throw Error('VPS service dependencies required');
 let minute=-1,total=0,inflight=0;const counts=new Map();
 return async req=>{
  if(req.url!==ROUTE)return other(req);
  if(!enabled)return deny(503);
  if(req.method==='GET')return {status:200,body:{ok:true,schema:1,checkoutEnabled:false,serviceRequestsEnabled:true}};
  let claimed=false;
  try{
   const h=req.headers||{},len=Number(h['content-length']);
   if(req.method!=='POST')return deny(405);
   if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||!int(len,1,12000))return deny(400);
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   const now=Math.floor(clock()/60000);if(now!==minute){minute=now;counts.clear();total=0;}
   if(++total>120||inflight>=6)return deny(429);inflight++;claimed=true;
   const v=await verify(h.authorization.slice(7));
   if(v?.emailVerified!==true||!str(v.firebaseUid,1,128)||!str(v.providerSubject,1,128)||!['google.com','apple.com','facebook.com'].includes(v.providerId)||!str(v.email,3,254))return deny(401);
   const calls=(counts.get(v.firebaseUid)||0)+1;counts.set(v.firebaseUid,calls);if(calls>30)return deny(429);
   const raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let body;try{body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!exact(body,['action','data'])||!valid(body.action,body.data))return deny(400);
   const r=(await db.query('SELECT teyza_registration.bs_api($1,$2,$3,$4,$5,$6::jsonb) AS response',[v.firebaseUid,v.providerId,v.providerSubject,v.email,body.action,JSON.stringify(body.data)])).rows[0]?.response;
   if(r?.status!==200)return deny([400,403,404,409,429].includes(r?.status)?r.status:503);
   if(r.result?.checkoutEnabled!==false)return deny(503);
   return {status:200,body:{ok:true,...r.result}};
  }catch(e){return deny([400,401,403,409,429,503].includes(e?.status)?e.status:503);}
  finally{if(claimed)inflight--;}
 };
}
module.exports={ROUTE,valid,createBusinessServicesHandler};
