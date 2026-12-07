'use strict';
// Private checkout transport. Only original Firebase credentials cross the
// socket; the payment process independently verifies owner identity. No
// secret, reusable authorization, staff access, or arbitrary provider proxy.
const http=require('node:http');
const SOCKET='/run/teyza-public-payment/payment.sock',PREFIX='/internal/listing-verification/';
const validToken=x=>typeof x==='string'&&/^[A-Za-z0-9_.-]{20,12000}$/.test(x);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const keys=['termsVersion','refundVerification','recurringAfterApproval','cancelFutureCharges'];
const fail=status=>Object.assign(Error('Secure payment unavailable'),{status});
const allowed=new Set([400,401,403,404,409,429]);
const states=new Set(['initializing','checkout','refund_required','verification_refunded','refunded_card_not_eligible']);
function projection(x){
 const expected=['schema','state','verificationCents','monthlyCents','currency','businessApproved','membershipActive'];
 if(object(x)&&Object.hasOwn(x,'checkoutUrl'))expected.push('checkoutUrl');
 if(!exact(x,expected)||x.schema!==1||!states.has(x.state)||x.verificationCents!==1000||x.monthlyCents!==9900||x.currency!=='ZAR'||x.businessApproved!==false||x.membershipActive!==false||
  (Object.hasOwn(x,'checkoutUrl')&&(x.state!=='checkout'||typeof x.checkoutUrl!=='string'||x.checkoutUrl.length>300||!/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]+$/.test(x.checkoutUrl))))throw fail(503);
 return x;
}
function createPaymentHandler({verify,service,enabled=false}={}){
 if(enabled&&(typeof verify!=='function'||typeof service?.start!=='function'||typeof service?.lookup!=='function'))throw Error('Payment bridge prerequisites unavailable');
 let active=0;
 return async req=>{
  const deny=status=>({status,body:{schema:1,status:'unavailable'}});
  if(req.method==='GET'&&req.url==='/health')return {status:200,body:{schema:1,paymentReady:enabled===true}};
  if(!enabled||![PREFIX+'start',PREFIX+'status'].includes(req.url))return deny(404);
  if(req.method!=='POST')return deny(405);
  const h=req.headers||{};
  if(h.origin!==undefined||h['transfer-encoding']!==undefined||h['content-type']!=='application/json')return deny(400);
  const token=typeof h.authorization==='string'&&h.authorization.startsWith('Bearer ')?h.authorization.slice(7):null;
  if(!validToken(token))return deny(401);
  if(!/^[1-9][0-9]{0,3}$/.test(h['content-length']||''))return deny(400);
  const len=Number(h['content-length']);if(len>2048)return deny(400);
  if(active>=2)return deny(429);active++;
  try{
   const body=await req.readBytes(len);if(!Buffer.isBuffer(body)||body.length!==len)return deny(400);
   let input;try{input=JSON.parse(body.toString('utf8'));}catch{return deny(400);}finally{body.fill(0);}
   const start=req.url.endsWith('/start');
   if(!exact(input,start?keys:[]))return deny(400);
   if(start&&(input.termsVersion!=='enhanced-listing-card-verification-v1-20261203'||input.refundVerification!==true||input.recurringAfterApproval!==true||input.cancelFutureCharges!==true))return deny(400);
   const identity=await verify(token);
   if(!identity||identity.emailVerified!==true) return deny(401);
   return {status:200,body:projection(start?await service.start(identity,input):await service.lookup(identity))};
  }catch(e){return deny(allowed.has(e?.status)?e.status:503);}finally{active--;}
 };
}
function createPaymentClient({socketPath=SOCKET,requestImpl=http.request}={}){
 if(typeof socketPath!=='string'||!socketPath.startsWith('/')||socketPath.includes('\0'))throw Error('Private socket required');
 async function call(action,token,input){
  if(!validToken(token))throw fail(401);
  const body=Buffer.from(JSON.stringify(input));if(body.length>2048)throw fail(400);
  return new Promise((resolve,reject)=>{
   let req;try{
    req=requestImpl({socketPath,path:PREFIX+action,method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(body.length),Connection:'close'}},res=>{
     let size=0;const chunks=[];
     res.on('data',c=>{size+=c.length;if(size>8192){res.destroy();req.destroy();reject(fail(503));}else chunks.push(c);});
     res.on('error',()=>reject(fail(503)));
     res.on('end',()=>{try{
      if(res.statusCode!==200)throw fail(allowed.has(res.statusCode)?res.statusCode:503);
      if(!/^application\/json(?:;|$)/i.test(res.headers['content-type']||''))throw fail(503);
      resolve(projection(JSON.parse(Buffer.concat(chunks,size).toString('utf8'))));
     }catch(e){reject(fail(allowed.has(e?.status)?e.status:503));}finally{for(const c of chunks)c.fill(0);}});
    });
    req.setTimeout(20000,()=>{req.destroy();reject(fail(503));});
    req.on('error',()=>reject(fail(503)));req.end(body,()=>body.fill(0));
   }catch{body.fill(0);reject(fail(503));}
  });
 }
 return {start:(_identity,consent,token)=>call('start',token,consent),lookup:(_identity,token)=>call('status',token,{})};
}
module.exports={createPaymentHandler,createPaymentClient,SOCKET,PREFIX};
