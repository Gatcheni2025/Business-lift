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
function createMerchantGateway({db,verify,growth=null,enabled=false,cardEnabled=false,clock=Date.now}={}){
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
   if(typeof action==='string'&&action.startsWith('chat_')&&!growth){
    const thread=uuid(data?.threadId);
    const valid={
     chat_open:exact(data,['shopId'])&&uuid(data.shopId),
     chat_list:exact(data,[])||(exact(data,['asOwner'])&&typeof data.asOwner==='boolean'),
     chat_read:thread&&exact(data,['threadId']),
     chat_send:thread&&exact(data,['threadId','message','messageId'])&&typeof data.message==='string'&&
       data.message.trim().length>0&&data.message.length<=1000&&!data.message.includes('\0')&&typeof data.messageId==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(data.messageId),
     chat_block:thread&&exact(data,['threadId','blocked'])&&typeof data.blocked==='boolean',
     chat_report:thread&&exact(data,['threadId','messageId','reason'])&&uuid(data.messageId)&&
       ['harassment','hate','scam','spam','unsafe','other'].includes(data.reason)
    };
    if(valid[action]!==true)return deny(400);
    return await query('SELECT teyza_registration.listing_chat($1,$2,$3,$4,$5,$6::jsonb) AS response',[...ids,action,JSON.stringify(data)]);
   }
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
    return await query(sql,[...ids,null,null,null]);
   }
   if(action==='merchant_product_save'){
    if(!exact(data,['id','revision','product'])||!Number.isSafeInteger(data.revision)||data.revision<0||data.revision>999999999||
     !(data.id===null&&data.revision===0||uuid(data.id)&&data.revision>0)||!exact(data.product,['name','category','priceCents','stock','published']))return deny(400);
    return await query(sql,[...ids,data.id||randomUUID(),data.revision,JSON.stringify(data.product)]);
   }
   if(action==='order_quote'||action==='order_request'){
    const base=['shopId','mode','items','paymentMethod','deliveryLatitude','deliveryLongitude'];
    if(!exact(data,action==='order_request'?[...base,'requestId','expectedQuoteId','phone','address']:base)||
     !uuid(data.shopId)||!['collection','delivery'].includes(data.mode)||!(data.paymentMethod==='cash'||cardEnabled===true&&data.paymentMethod==='card_online')||!Array.isArray(data.items)||data.items.length<1||data.items.length>40||
     !data.items.every(i=>exact(i,['id','quantity'])&&uuid(i.id)&&Number.isSafeInteger(i.quantity)&&i.quantity>=1&&i.quantity<=99)||
     (data.mode==='collection'?(data.deliveryLatitude!==null||data.deliveryLongitude!==null):
     (!Number.isFinite(data.deliveryLatitude)||data.deliveryLatitude< -35||data.deliveryLatitude> -22||!Number.isFinite(data.deliveryLongitude)||data.deliveryLongitude<16||data.deliveryLongitude>34)))return deny(400);
    const args=[v.firebaseUid,data.shopId,data.mode,JSON.stringify(data.items),data.deliveryLatitude,data.deliveryLongitude];
    const card=data.paymentMethod==='card_online';
    let cardReady=false;
    if(cardEnabled===true){
     // A failed readiness lookup must never block the cash checkout.
     try{cardReady=(await db.query('SELECT teyza_registration.shopper_card_seller_ready($1) AS ready',[data.shopId])).rows[0]?.ready===true;}catch{cardReady=false;}
    }
    if(card&&!cardReady)return deny(409);
    if(action==='order_quote'){
     const fn=card?'commerce_card_quote':'commerce_quote_local';
     const q=await query('SELECT teyza_registration.'+fn+'($1,$2,$3,$4::jsonb,$5,$6) AS response',args);
     if(q.status!==200)return q;const {ok:_,...quote}=q.body;
     if(cardReady){quote.commerce={...quote.commerce,onlinePaymentsReady:true,onlinePaymentsEnabled:true,onlinePaymentsReason:'',shopperPaymentEligible:true};}
     return ok({quote});
    }
    if(typeof data.requestId!=='string'||typeof data.expectedQuoteId!=='string'||typeof data.phone!=='string'||typeof data.address!=='string')return deny(400);
    return await query('SELECT teyza_registration.'+(card?'commerce_card_order_request':'commerce_order_request')+'($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11::uuid) AS response',
     [...args,data.requestId,data.expectedQuoteId,data.phone,data.address,randomUUID()]);
   }
   if(action==='order_list'){
    if(!exact(data,['asOwner'])||typeof data.asOwner!=='boolean')return deny(400);
    return await query('SELECT teyza_registration.commerce_order_list($1,$2,$3,$4,$5) AS response',[...ids,data.asOwner]);
   }
   if(action==='order_update'){
    if(!exact(data,['orderId','status'])||!uuid(data.orderId)||!['confirmed','preparing','ready','out_for_delivery','completed','cancelled'].includes(data.status))return deny(400);
    return await query('SELECT teyza_registration.commerce_order_update($1,$2,$3,$4,$5::uuid,$6) AS response',[...ids,data.orderId,data.status]);
   }
   return deny(404);
  }catch(e){return deny([400,401,403,404,409,429,503].includes(e?.status)?e.status:503);}
  finally{if(claimed)inflight--;}
 };
}
module.exports={createMerchantGateway,ROUTE};
