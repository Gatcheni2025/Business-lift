'use strict';
// The only caller of the private payment functions is the server-side Paystack adapter.
// Not installed or enabled by importing this module.
const {randomUUID}=require('node:crypto');
const ROUTE='/api/commerce/v1';
const ORIGIN='https://teyza.co.za';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const deny=status=>({status,body:{ok:false,error:'Commerce request unavailable.'}});
const ok=body=>({status:200,body:{ok:true,...body}});
function createMerchantGateway({db,verify,growth=null,enabled=false,clock=Date.now}={}){
 if(!db||typeof db.query!=='function'||typeof verify!=='function')throw Error('Merchant gateway dependencies required');
 let window=0,total=0,inflight=0;const owners=new Map();
 async function query(sql,args){
  const r=(await db.query(sql,args)).rows[0]?.response;
  return r?.status===200&&r.result&&typeof r.result==='object'?ok(r.result):deny([400,403,404,409].includes(r?.status)?r.status:503);
 }
 return async req=>{
  let claimed=false;
  try{
   if(enabled!==true)return deny(503);
   if(!req||req.url!==ROUTE||req.method!=='POST')return deny(404);
   const h=req.headers||{};
   if(h.origin!==undefined&&h.origin!==ORIGIN)return deny(403);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||''))return deny(400);
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   const len=Number(h['content-length']);if(!Number.isSafeInteger(len)||len<1||len>16000)return deny(400);
   const now=clock();if(now>=window+60000){window=now;total=0;owners.clear();}
   if(++total>240||inflight>=8)return deny(429);inflight++;claimed=true;
   const v=await verify(h.authorization.slice(7));
   if(!v||v.emailVerified!==true||typeof v.firebaseUid!=='string'||!v.firebaseUid||typeof v.providerSubject!=='string'||!v.providerSubject||
    !['google.com','apple.com','facebook.com'].includes(v.providerId)||typeof v.email!=='string'||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))return deny(401);
   const count=(owners.get(v.firebaseUid)||0)+1;owners.set(v.firebaseUid,count);if(count>60)return deny(429);
   const raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let body;try{body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!exact(body,['action','data']))return deny(400);
   const {action,data}=body,ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email];
   if(action==='growth_start'){
    if(!growth)return deny(503);
    if(!exact(data,['service','revision','confirm']))return deny(400);
    return ok({payment:await growth.start(v,data)});
   }
   if(action==='growth_verify'){
    if(!growth)return deny(503);
    if(!exact(data,['reference']))return deny(400);
    return ok({payment:await growth.verify(v,data.reference)});
   }
   const sql='SELECT teyza_registration.commerce_owner_catalogue($1,$2,$3,$4,$5::uuid,$6,$7::jsonb) AS response';
   if(action==='merchant_products'){
    if(!exact(data,[]))return deny(400);
    return query(sql,[...ids,null,null,null]);
   }
   if(action==='merchant_product_save'){
    if(!exact(data,['id','revision','product'])||!Number.isSafeInteger(data.revision)||data.revision<0||data.revision>999999999||
     !(data.id===null&&data.revision===0||uuid(data.id)&&data.revision>0)||!exact(data.product,['name','category','priceCents','stock','published']))return deny(400);
    return query(sql,[...ids,data.id||randomUUID(),data.revision,JSON.stringify(data.product)]);
   }
   return deny(404);
  }catch(e){return deny([400,401,403,404,409,429,503].includes(e?.status)?e.status:503);}
  finally{if(claimed)inflight--;}
 };
}
module.exports={createMerchantGateway,ROUTE};
