'use strict';
// Dedicated payment process, separate from the public merchant service and listing billing.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {createHmac,timingSafeEqual}=require('node:crypto');
const {createVerifier}=require('../owner-auth-compat.cjs');
const {createGrowthCheckout}=require('./growth-checkout.cjs');
const {createSellingCheckout,TERMS}=require('./selling-checkout.cjs');
const ROUTE='/api/commerce/v1/payment',HOOK='/api/commerce/v1/paystack-webhook',ROLE='teyza_commerce_payment';
const DB='postgresql://'+ROLE+'@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const ref=v=>typeof v==='string'&&/^TZG-[a-f0-9]{32}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const out=(status,body)=>({status,body});
const ok=body=>out(200,{ok:true,...body});
const deny=status=>out(status,{ok:false,error:status===409?'Business payment requires review or the request changed.':status===401?'Sign in again.':'Secure checkout is not available.'});
async function checkRole(db){
 const r=(await db.query("SELECT current_user AS role,has_function_privilege(current_user,'teyza_registration.commerce_selling_first_paid(text,text,text,timestamptz,text,integer,text,timestamptz)','EXECUTE') AS selling,has_function_privilege(current_user,'teyza_registration.commerce_advertising_by_reference(text,text)','EXECUTE') AS advertising,has_function_privilege(current_user,'teyza_registration.commerce_owner_catalogue(text,text,text,text,uuid,integer,jsonb)','EXECUTE') AS catalogue,has_table_privilege(current_user,'teyza_registration.commerce_growth_payments','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
 if(r?.role!==ROLE||r.selling!==true||r.advertising!==true||r.catalogue!==false||r.direct!==false)throw Error('Payment database role isolation failed');
}
function createPaymentRuntime({db,verify,growth,selling,shopperCards=null,sellerBank=null,nativeCommerce=null,secret,environment='test',enabled=false,liveAccepted=false,clock=Date.now}={}){
 const ready=enabled===true&&Boolean(db&&verify&&growth&&selling&&secret)&&['test','live'].includes(environment)&&(environment!=='live'||liveAccepted===true);
 async function cardReady(){try{return ready&&environment==='live'&&shopperCards!==null&&await shopperCards.ready()===true;}catch{return false;}}
 let since=-Infinity,total=0,inflight=0;
 async function references(v){
  const r=(await db.query('SELECT teyza_registration.commerce_payment_references($1,$2,$3,$4,$5) AS response',
   [v.firebaseUid,v.providerId,v.providerSubject,v.email,environment])).rows[0]?.response;
  if(r?.status!==200)throw Object.assign(Error('Owner unavailable'),{status:r?.status===403?403:503});
  const p=r.result;
  if(!uuid(p?.registrationId)||typeof p.listingActive!=='boolean'||typeof p.sellingActive!=='boolean'||
   (p.sellReference!==null&&!ref(p.sellReference))||(p.advertiseReference!==null&&!ref(p.advertiseReference)))throw Error('Invalid payment references');
  return p;
 }
 return async req=>{
  let reserved=false;
  try{
   if(req?.method==='GET'&&req.url===ROUTE+'/health')return ok({schema:1,checkoutReady:ready&&environment==='live',testReady:ready&&environment==='test',provider:'paystack',sellingMonthlyCents:9900,advertisingSevenDaysCents:2900,customerCardPaymentsReady:await cardReady(),nativeCommerceReady:ready&&environment==='live'&&typeof nativeCommerce==='function',termsVersion:TERMS});
   if(!ready)return deny(503);
   if(req?.method!=='POST'||![ROUTE,HOOK].includes(req.url))return deny(404);
   const h=req.headers||{},hook=req.url===HOOK;
   if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||''))return deny(400);
   const len=Number(h['content-length']);if(!Number.isSafeInteger(len)||len<1||len>(hook?128000:16000))return deny(400);
   const now=clock();if(now-since>=60000){since=now;total=0;}
   if(++total>300||inflight>=8)return deny(429);inflight++;reserved=true;
   if(hook){
    const sig=h['x-paystack-signature'];
    if(typeof sig!=='string'||!/^[a-f0-9]{128}$/i.test(sig))return deny(401);
    const raw=await req.readBytes(len);
    if(!Buffer.isBuffer(raw)||raw.length!==len||!timingSafeEqual(createHmac('sha512',secret).update(raw).digest(),Buffer.from(sig,'hex')))return deny(401);
    let event;try{event=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
    if(event?.data?.domain!==environment)return ok({accepted:true});
    if(event.event==='charge.success'&&typeof event.data.reference==='string'&&/^TZO-[a-f0-9]{32}$/.test(event.data.reference)&&shopperCards){await shopperCards.webhook(raw,sig);return ok({accepted:true});}
    if(event.event==='charge.success'&&ref(event.data.reference))await growth.verifyProviderReference(event.data.reference);
    await selling.webhook(raw,sig);
    return ok({accepted:true});
   }
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   if(/^Bearer vps1\.[A-Za-z0-9_-]{43}$/.test(h.authorization)){
    if(typeof nativeCommerce!=='function')return deny(503);
    const bytes=await req.readBytes(len);if(!Buffer.isBuffer(bytes)||bytes.length!==len)return deny(400);
    let native;try{native=JSON.parse(bytes.toString('utf8'));}catch{return deny(400);}
    if(!exact(native,['action','data'])||typeof native.action!=='string')return deny(400);
    const r=await nativeCommerce({action:native.action,bearer:h.authorization.slice(7),body:native.data});
    if(![200,400,401,403,404,409,429,503].includes(r?.status)||r.result?.schema!==1)return deny(503);
    return out(r.status,{ok:r.status===200,...r.result});
   }
   const v=await verify(h.authorization.slice(7));
   if(!v||v.emailVerified!==true||typeof v.firebaseUid!=='string'||!v.firebaseUid||typeof v.providerSubject!=='string'||!v.providerSubject||
    !['google.com','apple.com','facebook.com'].includes(v.providerId)||typeof v.email!=='string')return deny(401);
   const raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let body;try{body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   // Shopper orders and bank submissions are separate from subscription ownership.
   if(exact(body,['action','data'])){
    const {action,data}=body;
    if(action==='order_paystack_checkout'){
     if(!shopperCards)return deny(503);
     if(!exact(data,['orderId'])||!uuid(data.orderId))return deny(400);
     return ok(await shopperCards.start(v,data.orderId));
    }
    if(action==='order_paystack_verify'){
     if(!shopperCards)return deny(503);
     if(!exact(data,['reference'])||typeof data.reference!=='string'||!/^TZO-[a-f0-9]{32}$/.test(data.reference))return deny(400);
     return ok(await shopperCards.verify(v,data.reference));
    }
    if(action==='seller_bank_status'||action==='seller_bank_list'){
     if(!sellerBank)return deny(503);if(!exact(data,[]))return deny(400);
     return ok(await (action==='seller_bank_status'?sellerBank.status(v):sellerBank.banks(v)));
    }
    if(action==='seller_bank_submit'){
     if(!sellerBank)return deny(503);
     return ok(await sellerBank.submit(v,data));
    }
    return deny(404);
   }
   if(!exact(body,['action','business','data'])||!uuid(body.business))return deny(400);
   const {action,business,data}=body;
   const own=await references(v);if(own.registrationId!==business)return deny(403);
   if(action==='payment_status'){
    if(!exact(data,['service'])||!['sell','advertise'].includes(data.service))return deny(400);
    const reference=data.service==='sell'?own.sellReference:own.advertiseReference;
    let payment=null;
    if(reference&&data.service==='sell')payment=await selling.status(v,reference);
    if(reference&&data.service==='advertise'&&own.listingActive)payment=await growth.status(v,reference);
    return ok({registrationId:business,listingActive:own.listingActive,sellingActive:own.sellingActive,payment});
   }
   if(action==='payment_start'){
    if(!own.listingActive)return deny(403);
    if(!data||!['sell','advertise'].includes(data.service))return deny(400);
    let payment;
    if(data.service==='sell'){
     if(!exact(data,['service','revision','confirm','recurringConsent','termsVersion']))return deny(400);
     payment=await selling.start(v,{revision:data.revision,confirm:data.confirm,recurringConsent:data.recurringConsent,termsVersion:data.termsVersion});
    }else{
     if(!exact(data,['service','revision','confirm']))return deny(400);
     payment=await growth.start(v,data);
    }
    if(payment.registrationId!==business)return deny(409);
    return ok({registrationId:business,payment});
   }
   if(action==='payment_verify'){
    if(!exact(data,['service','reference'])||!['sell','advertise'].includes(data.service)||!ref(data.reference)||
     data.reference!==(data.service==='sell'?own.sellReference:own.advertiseReference))return deny(400);
    const payment=await (data.service==='sell'?selling.verify(v,data.reference):growth.verify(v,data.reference));
    if(payment.registrationId!==business)return deny(409);
    return ok({registrationId:business,payment});
   }
   if(action==='selling_manage'){
    if(!exact(data,['reference'])||!ref(data.reference)||data.reference!==own.sellReference)return deny(400);
    return ok({registrationId:business,...await selling.manage(v,data.reference)});
   }
   if(action==='selling_trial_cancel'){
    if(!exact(data,['reference'])||!ref(data.reference)||data.reference!==own.sellReference)return deny(400);
    return ok({registrationId:business,...await selling.cancelTrial(v,data.reference)});
   }
   return deny(404);
  }catch(e){return deny([400,401,403,404,409,429,503].includes(e?.status)?e.status:503);}
  finally{if(reserved)inflight--;}
 };
}
function createServer(handler){
 const s=http.createServer({maxHeaderSize:16384,requestTimeout:20000,headersTimeout:10000},async(req,res)=>{
  let r;
  try{r=await handler({url:req.url,method:req.method,headers:req.headers,readBytes:async len=>{
   let size=0;const chunks=[];
   for await(const c of req){size+=c.length;if(size>len||size>128000)throw Object.assign(Error('Body too large'),{status:400});chunks.push(c);}
   if(size!==len)throw Object.assign(Error('Invalid body'),{status:400});return Buffer.concat(chunks,size);
  }});}catch{r=deny(503);}
  res.writeHead(r.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'",'Connection':'close'});
  res.end(JSON.stringify(r.body));
 });s.maxConnections=16;return s;
}
async function main(){
 const enabled=process.env.TEYZA_COMMERCE_PAYMENT_ENABLED==='true',environment=process.env.TEYZA_COMMERCE_PAYMENT_ENVIRONMENT||'test';
 let db,secretBytes,handler;
 try{
  if(!enabled)handler=createPaymentRuntime({});
  else{
   const liveAccepted=process.env.TEYZA_COMMERCE_LIVE_ACCEPTED==='true'&&process.env.TEYZA_COMMERCE_WEBHOOK_FANOUT_ACCEPTED==='true'&&process.env.TEYZA_COMMERCE_HISTORY_ACCEPTED==='true';
   if(!['test','live'].includes(environment)||environment==='live'&&!liveAccepted)throw Error('Payment acceptance missing');
   const credentials=process.env.CREDENTIALS_DIRECTORY;
   if(!credentials||!path.isAbsolute(credentials))throw Error('Protected credentials unavailable');
   const {Pool}=require('pg');db=new Pool({connectionString:DB,max:4,connectionTimeoutMillis:4000,statement_timeout:8000});
   db.on('error',()=>process.stderr.write('Payment database interrupted.\n'));await checkRole(db);
   secretBytes=fs.readFileSync(path.join(credentials,'paystack-secret'));const secret=secretBytes.toString('utf8').trim();
   const planCode=fs.readFileSync(path.join(credentials,'selling-plan'),'utf8').trim(),listingPlanCode=fs.readFileSync(path.join(credentials,'listing-plan'),'utf8').trim();
   const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
   const options={db,secret,environment,enabled:true,liveAccepted};
   const growth=createGrowthCheckout(options),selling=createSellingCheckout({...options,planCode,listingPlanCode});
   await selling.checkPlan();handler=createPaymentRuntime({...options,verify,growth,selling});
  }
  const s=createServer(handler);
  s.on('error',()=>{secretBytes?.fill(0);Promise.resolve(db?.end()).finally(()=>process.exit(1));});
  s.listen(18792,'127.0.0.1',()=>process.stdout.write(enabled?'Private commerce payment loopback ready.\n':'Commerce payment loopback locked.\n'));
  const stop=()=>s.close(()=>{secretBytes?.fill(0);Promise.resolve(db?.end()).finally(()=>process.exit(0));});
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{secretBytes?.fill(0);if(db)await db.end();process.stderr.write('Commerce payment startup rejected; verify independent plan, credentials and release acceptance.\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createPaymentRuntime,createServer,checkRole,ROUTE,HOOK};

