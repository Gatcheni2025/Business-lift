'use strict';
// No invitation, client-supplied identity, evidence, merchant, payment or
// approval route. Runtime remains uninstalled and disabled by default.
const crypto=require('node:crypto');
const {createServer}=require('./identity-pilot-gateway.cjs');
const {createTwilioPhone}=require('./twilio-phone-service.cjs');
const PREFIX='/api/registration/v1/public-intake',ORIGIN='https://teyza.co.za',NOTICE='public-contact-v1';
const providers={'google.com':'google','apple.com':'apple','facebook.com':'facebook'};
const safe=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const deny=status=>({status,body:{schema:1,status:'unavailable'}});
const ok=body=>({status:200,body});
const fail=status=>Object.assign(Error('Public contact registration unavailable'),{status});
function createPublicIntake({db,verify,twilio,enabled=false,clock=Date.now}={}){
 if(!db||typeof verify!=='function'||!twilio)throw Error('Public intake dependencies required');
 let windowStart=0,total=0,inflight=0;const limits=new Map();
 function permit(key,limit){
  const now=clock();for(const [k,b] of limits)if(b.until<=now)limits.delete(k);
  let b=limits.get(key);
  if(!b){if(limits.size>=2048)return false;b={n:0,until:now+60000};limits.set(key,b);}
  return ++b.n<=limit;
 }
 async function verified(token){
  const v=await verify(token);
  if(!v||!safe(v.firebaseUid)||!safe(v.providerSubject)||!Object.hasOwn(providers,v.providerId)||providers[v.providerId]!==v.provider||v.emailVerified!==true||typeof v.email!=='string'||v.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))throw fail(401);
  return v;
 }
 // The existing adapter retains its durable OTP budget and same-owner
 // confirmation; public mode additionally checks admitted owner and uses
 // public-only SQL wrappers. Never accept arbitrary phone provider selection.
 const {AsyncLocalStorage}=require('node:async_hooks');const context=new AsyncLocalStorage();
 const phone=createTwilioPhone({db,twilio,publicAdmission:true,whatsappReady:true,clock,verify:async token=>{
  const c=context.getStore();if(!c||c.token!==token)throw fail(401);return c.identity;
 }});
 const routes=new Map([
  ['/intake',[null,['intent','noticeVersion','consent']]],
  ['/phone/status',['status',[]]],['/phone/send',['send',['phone','consent']]],['/phone/confirm',['confirm',['phone','challengeId','code']]],
  ['/whatsapp/status',['whatsappStatus',[]]],['/whatsapp/save',['whatsappSave',['choice','serviceContactConsent']]],
  ['/whatsapp/send',['whatsappSend',['phone','consent']]],['/whatsapp/confirm',['whatsappConfirm',['phone','challengeId','code']]]
 ]);
 return async req=>{
  let active=false;
  try{
   const action=typeof req.url==='string'&&req.url.startsWith(PREFIX+'/')?req.url.slice(PREFIX.length):'';
   if(enabled!==true||(!routes.has(action)&&action!=='/readiness'))return deny(404);
   const h=req.headers||{},read=action==='/readiness';
   if(req.method!==(read?'GET':'POST'))return deny(405);
   if(read?h.origin!==undefined&&h.origin!==ORIGIN:h.origin!==ORIGIN)return deny(403);
   if(h['transfer-encoding']!==undefined)return deny(400);
   const len=Number(h['content-length']||0);
   if(!Number.isSafeInteger(len)||(read?len!==0:len<1||len>2048))return deny(400);
   const now=clock();if(now>=windowStart+60000){windowStart=now;total=0;}
   // Trust only actual socket address, never X-Forwarded-For from a browser.
   // A deployment must separately configure nginx IP limits on exact routes.
   if(++total>90||!permit('socket:'+String(req.remoteAddress||'local'),60)||inflight>=4)return deny(429);
   if(read)return ok({schema:1,publicContactEnabled:true,publicRegistrationEnabled:false,phoneProvider:'twilio',noticeVersion:NOTICE});
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||''))return deny(400);
   inflight++;active=true;
   const token=h.authorization.slice(7),identity=await verified(token);
   if(!permit('uid:'+identity.firebaseUid,12))return deny(429);
   const [method,keys]=routes.get(action),body=await req.readJson(len);
   if(!exact(body,keys))return deny(400);
   if(action==='/intake'){
    if(!['new_business','existing_business','unsure'].includes(body.intent)||body.noticeVersion!==NOTICE||body.consent!==true)return deny(400);
    const result=(await db.query('SELECT teyza_registration.public_contact_admit($1::uuid,$2,$3,$4,$5,$6,$7,$8) AS response',[crypto.randomUUID(),identity.firebaseUid,identity.providerId,identity.providerSubject,identity.email,body.intent,NOTICE,true])).rows[0]?.response;
    if(result?.status!==200)return deny([400,403,409,429].includes(result?.status)?result.status:503);
    const x=result.result;
    if(x?.schema!==1||!['pending_identity_review','linked_identity','assisted_review'].includes(x.status)||x.registrationCreated!==false||x.merchantAccess!==false)return deny(503);
    return ok({schema:1,status:x.status,registrationCreated:false,merchantAccess:false});
   }
   return ok(await context.run({identity,token},()=>phone[method]({...body,idToken:token})));
  }catch(e){
   const r=deny([400,401,403,404,409,429].includes(e?.status)?e.status:503);
   if(typeof e?.reference==='string'&&/^SMS-TWILIO-[A-Z0-9_-]{3,48}$/.test(e.reference))r.body.reference=e.reference;
   return r;
  }finally{if(active)inflight--;}
 };
}
module.exports={createPublicIntake,createServer,PREFIX,NOTICE};
