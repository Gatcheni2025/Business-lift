'use strict';
// Independent, invitation-gated identity pilot. Never exposes the full
// registration API, draft creation, approval or payment actions.
const http=require('node:http'),crypto=require('node:crypto');
const {createVerifier}=require('./owner-auth-compat.cjs');
const {createIntakeService}=require('./owner-intake-service.cjs');
const PREFIX='/api/registration/v1/identity-pilot',ORIGIN='https://teyza.co.za';
const intents=new Set(['new_business','existing_business','unsure']);
const fail=(status)=>({status,body:{schema:1,status:'unavailable'}});
const ok=body=>({status:200,body});
function createPilot({db,verify,keyHash,expiresAt,clock=Date.now,maxPerMinute=30,maxClients=2048,phone=null}={}){
 if(!db||typeof verify!=='function'||!Buffer.isBuffer(keyHash)||keyHash.length!==32||
    !Number.isSafeInteger(expiresAt)||!Number.isInteger(maxPerMinute)||maxPerMinute<1||
    !Number.isInteger(maxClients)||maxClients<1)throw Error('Identity pilot dependencies required');
 if(phone&&['send','confirm','status'].some(k=>typeof phone[k]!=='function'))throw Error('Invalid phone pilot dependencies');
 const routes=new Map([
  [PREFIX+'/phone/send',['send',['phone','consent']]],[PREFIX+'/phone/confirm',['confirm',['phone','challengeId','code']]],[PREFIX+'/phone/status',['status',[]]]
 ]);
 if(phone?.whatsappEnabled===true){
  for(const [name,action,fields] of [['status','whatsappStatus',[]],['save','whatsappSave',['choice','serviceContactConsent']],['send','whatsappSend',['phone','consent']],['confirm','whatsappConfirm',['phone','challengeId','code']]]){
   if(typeof phone[action]!=='function')throw Error('Invalid WhatsApp pilot dependencies');
   routes.set(PREFIX+'/whatsapp/'+name,[action,fields]);
  }
 }
 if(phone?.businessEnabled===true&&phone.whatsappEnabled===true){
  for(const [name,action,fields] of [['status','businessStatus',[]],['save','businessSave',['details','consent']]]){
   if(typeof phone[action]!=='function')throw Error('Invalid business pilot dependencies');
   routes.set(PREFIX+'/business/'+name,[action,fields]);
  }
 }
 const limits=new Map();
 function permit(key,max=maxPerMinute){
  const now=clock();
  for(const [k,b] of limits)if(b.until<=now)limits.delete(k);
  let b=limits.get(key);
  if(!b){if(limits.size>=maxClients)return false;b={count:0,until:now+60000};limits.set(key,b);}
  return ++b.count<=max;
 }
 function allowed(key){
  return clock()<expiresAt&&typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)&&
    crypto.timingSafeEqual(crypto.createHash('sha256').update(key).digest(),keyHash);
 }
 const intake=createIntakeService({db,verify:async token=>{
  const identity=await verify(token);
  if(typeof identity?.firebaseUid!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(identity.firebaseUid))
    throw Object.assign(Error('Identity could not be verified'),{status:401});
  if(!permit('uid:'+identity.firebaseUid,6))throw Object.assign(Error('Rate limited'),{status:429});
  if(clock()>=expiresAt)throw Object.assign(Error('Pilot expired'),{status:403});
  return identity;
 }});
 return async (req)=>{
  try{
   const path=req.url;
   if(path==='/health'&&req.method==='GET')return ok({schema:1,service:'teyza-identity-pilot',mode:'identity_only',publicRegistrationEnabled:false});
   const phoneRoute=routes.has(path);
   if(path!==PREFIX+'/readiness'&&path!==PREFIX+'/intake'&&!(phone&&phoneRoute))return fail(404);
   if(!permit('socket:'+String(req.remoteAddress??'local'))){const r=fail(429);if(phoneRoute)r.body.reference='SMS-TWILIO-GATEWAY-QUOTA';return r;}
   if(!allowed(req.headers?.['x-teyza-pilot-key']))return fail(404);
   if(path===PREFIX+'/readiness'){
    if(req.method!=='GET')return fail(405);
    if(req.headers?.origin!==undefined&&req.headers.origin!==ORIGIN)return fail(403);
    if(req.headers?.['transfer-encoding']!==undefined||Number(req.headers?.['content-length']||0)!==0)return fail(400);
    return ok({schema:1,enabled:true,mode:'identity_only',publicRegistrationEnabled:false,expiresAt,...(phone?{phonePilotEnabled:true,phoneProvider:'twilio',...(phone.whatsappEnabled===true?{whatsappPilotEnabled:true,...(phone.businessEnabled===true?{businessPilotEnabled:true}:{})}:{})}:{})});
   }
   if(req.method!=='POST')return fail(405);
   if(req.headers?.origin!==ORIGIN)return fail(403);
   const token=req.headers?.authorization;
   if(typeof token!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(token))return fail(401);
   const len=Number(req.headers?.['content-length']);
   if(req.headers?.['transfer-encoding']!==undefined||!Number.isSafeInteger(len)||len<1||len>(phoneRoute?18000:512)||
      !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers?.['content-type']||''))return fail(400);
   const body=await req.readJson(len);
   if(!body||typeof body!=='object'||Array.isArray(body))return fail(400);
   if(phoneRoute){
    if(!phone||clock()>=expiresAt)return fail(404);
    const [action,fields]=routes.get(path);
    if(Object.keys(body).length!==fields.length||fields.some(k=>!Object.hasOwn(body,k)))return fail(400);
    const data=await phone[action]({...body,idToken:token.slice(7)});
    return ok(data);
   }
   if(Object.keys(body).length!==1||!intents.has(body.intent))return fail(400);
   const data=await intake({idToken:token.slice(7),intent:body.intent});
   if(data?.schema!==1||!['pending_identity_review','linked_identity'].includes(data.status)||
      data.registrationCreated!==false||data.merchantAccess!==false)return fail(503);
   return ok({schema:1,status:data.status,registrationCreated:false,merchantAccess:false,requiresIndependentReview:true});
  }catch(e){const result=fail([400,401,403,409,429].includes(e?.status)?e.status:503);if(typeof e?.reference==='string'&&/^SMS-TWILIO-(?:[A-Z0-9_-]{3,48})$/.test(e.reference))result.body.reference=e.reference;return result;}
 };
}
function createServer(handle){
 return http.createServer({maxHeaderSize:16384,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
  let result;
  try{
   result=await handle({url:req.url,method:req.method,headers:req.headers,remoteAddress:req.socket.remoteAddress,
    readJson:async expected=>{
     const chunks=[];let n=0;
     for await(const chunk of req){
      n+=chunk.length;if(n>expected||n>18000)throw Object.assign(Error('Invalid body'),{status:400});
      chunks.push(chunk);
     }
     if(n!==expected)throw Object.assign(Error('Invalid body'),{status:400});
     try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
     catch{throw Object.assign(Error('Invalid body'),{status:400});}
    }});
  }catch{result=fail(503);}
  // Avoid retaining a connection carrying an unread rejected request body.
  res.writeHead(result.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0',
   'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Connection':'close',
   'Content-Security-Policy':"default-src 'none'"});
  res.end(JSON.stringify(result.body));
 });
}
if(require.main===module){
 const {Pool}=require('pg');
 const hash=process.env.TEYZA_IDENTITY_PILOT_SHA256;
 const expiresAt=Number(process.env.TEYZA_IDENTITY_PILOT_EXPIRES_AT);
 if(!/^[a-f0-9]{64}$/.test(hash||'')||!Number.isSafeInteger(expiresAt)||
    !process.env.TEYZA_IDENTITY_PILOT_DB_URL||!process.env.TEYZA_FIREBASE_WEB_API_KEY)
  throw Error('Private identity pilot configuration required');
 const db=new Pool({connectionString:process.env.TEYZA_IDENTITY_PILOT_DB_URL,max:2,connectionTimeoutMillis:5000,statement_timeout:5000});
 const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
 // The old installation archive deliberately remains runnable with SMS off.
 // New live routes are not mounted until the separate deployment is accepted.
 const smsReady=process.env.TEYZA_IDENTITY_PILOT_SMS_READY==='true';
 if(smsReady&&!/^[a-f0-9]{64}$/.test(process.env.TEYZA_IDENTITY_PILOT_SMS_UID_SHA256||''))throw Error('Private SMS pilot identity restriction required');
 // No Firebase SMS fallback. Only explicitly configured Twilio can send.
 let phone=null;
 if(smsReady&&process.env.TEYZA_IDENTITY_PILOT_SMS_PROVIDER==='twilio'){
  const {createTwilioVerify,createTwilioPhone}=require('./twilio-phone-service.cjs');
  const twilio=createTwilioVerify({accountSid:process.env.TEYZA_TWILIO_ACCOUNT_SID,serviceSid:process.env.TEYZA_TWILIO_VERIFY_SERVICE_SID,
   apiKey:process.env.TEYZA_TWILIO_API_KEY_SID,apiSecret:process.env.TEYZA_TWILIO_API_KEY_SECRET});
  phone=createTwilioPhone({db,verify,twilio,allowedUidHash:process.env.TEYZA_IDENTITY_PILOT_SMS_UID_SHA256,whatsappReady:process.env.TEYZA_IDENTITY_PILOT_WHATSAPP_READY==='true',businessReady:process.env.TEYZA_IDENTITY_PILOT_BUSINESS_READY==='true'});
 }
 const server=createServer(createPilot({db,verify,keyHash:Buffer.from(hash,'hex'),expiresAt,phone}));
 server.listen(8790,'127.0.0.1',()=>process.stdout.write('Teyza identity-only pilot: loopback, invitation required.\n'));
 function close(){server.close(()=>db.end().finally(()=>process.exit(0)));}
 process.once('SIGTERM',close);process.once('SIGINT',close);
}
module.exports={createPilot,createServer,PREFIX};
