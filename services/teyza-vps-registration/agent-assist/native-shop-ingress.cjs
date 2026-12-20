'use strict';
const {createNativeShopRoute}=require('./native-shop-route.cjs');
const deny=status=>({status,body:{ok:false,schema:1,error:'Shop request unavailable.'}});
function createNativeShopIngress({db,merchant,clock=Date.now}={}){
 if(typeof merchant!=='function'||typeof clock!=='function')throw Error('Existing merchant handler required');
 const handle=createNativeShopRoute({db,enabled:true});
 let window=-Infinity,total=0,inflight=0;
 return async req=>{
  const h=req?.headers||{};
  // Only native seller requests on the exact existing private commerce path.
  // All social, public catalogue, advertisement and shopper-card traffic uses
  // the existing runtime (including its own authentication and body reader).
  if(req?.method!=='POST'||req.url!=='/api/commerce/v1'||typeof h.authorization!=='string'||!h.authorization.startsWith('Bearer vps1.'))return merchant(req);
  if(!/^Bearer vps1\.[A-Za-z0-9_-]{43}$/.test(h.authorization))return deny(401);
  if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
  if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||''))return deny(400);
  const len=Number(h['content-length']);
  if(!Number.isSafeInteger(len)||len<1||len>16000||typeof req.readBytes!=='function')return deny(400);
  const now=clock();if(now-window>=60000){window=now;total=0;}
  if(++total>240||inflight>=8)return deny(429);
  inflight++;
  try{
   const raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let body;try{body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==2||!Object.hasOwn(body,'action')||!Object.hasOwn(body,'data')||typeof body.action!=='string')return deny(400);
   return await handle({bearer:h.authorization.slice(7),action:body.action,data:body.data});
  }catch{return deny(400);}finally{inflight--;}
 };
}
module.exports={createNativeShopIngress};
