'use strict';
// Deliberately manual supplier fulfilment: no CJ order/debit adapter imported.
// Existing identity and restricted supplier checkout DB role. Payment only via
// live Paystack with exact quote, verified response and durable manual queue.
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{setTimeout:sleep}=require('node:timers/promises');
const {createPgLedger}=require('../commerce-160/pg-ledger.cjs'),{makeHandler,createServer}=require('../commerce-160/supplier-http.cjs');
const {createPaystackSupplier}=require('../commerce-159/paystack-supplier-159.cjs');
const {inventory}=require('../commerce-165/domestic.cjs');
const {makeQuote,quoteReady}=require('./quote.cjs');
const {makeGuestQuote}=require('./guest-cart.cjs');
const verifiedRoleQuery=`SELECT current_user=$1 AS login,
 pg_has_role(current_user,'teyza_supplier_checkout_api','USAGE') AS supplier_role,
 NOT coalesce((SELECT bool_or(rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname=current_user),true) AS safe_role,
 NOT has_schema_privilege(current_user,'teyza_registration','USAGE') AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('teyza_registration','teyza_supplier_commerce') AND NOT(n.nspname='teyza_supplier_commerce' AND c.relname='settings') AND has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS isolated,
 has_table_privilege(current_user,'teyza_supplier_commerce.settings','SELECT') AND NOT has_table_privilege(current_user,'teyza_supplier_commerce.settings','UPDATE,INSERT,DELETE') AS flags_read_only,
 has_function_privilege(current_user,'teyza_supplier_commerce.save_cart_quote(uuid,text,text,text,jsonb,bigint,bigint,bigint,bigint,date,date,timestamptz)','EXECUTE')
 AND has_function_privilege(current_user,'teyza_supplier_commerce.claim_order_payment(text,uuid,uuid,text,jsonb,text,text)','EXECUTE') AS allowed`;
const ROLE='teyza_supplier_http';
const legacyRequire=createRequire('/opt/teyza-approved-location/approved-location-entry.cjs');
function credentials(){
 const dir=process.env.CREDENTIALS_DIRECTORY;
 if(!dir||dir!=='/run/credentials/teyza-supplier-http-161.service')throw Error('Systemd credential directory unavailable');
 // The service manager provides a private read-only directory. Do not require
 // specific file owner/mode conventions that vary by systemd implementation.
 const file=path.join(dir,'paystack-live-secret'),st=fs.lstatSync(file);
 if(!st.isFile()||(st.mode&0o022)||st.size>4096)throw Error('Unexpected protected credential');
 const key=fs.readFileSync(file,'utf8').trim();
 if(!/^sk_live_[A-Za-z0-9_-]{8,512}$/.test(key))throw Error('Live Paystack credential required');
 return key;
}
function assertOffPolicy(){
 const dir=process.env.CREDENTIALS_DIRECTORY;
 if(dir!=='/run/credentials/teyza-supplier-http-161.service')throw Error('Protected payment policy required');
 const fd=fs.openSync(path.join(dir,'payment-policy'),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);
  if(!st.isFile()||st.mode&0o022||st.size>1024)throw Error('Invalid protected payment policy');
  const j=JSON.parse(fs.readFileSync(fd,'utf8'));
  if(j?.schema!==173||j.enabled!==false||Object.keys(j).length!==2)throw Error('Only explicitly disabled payment policy is supported');
 }finally{fs.closeSync(fd);}
}
function makeManualLedger(db){
 const base=createPgLedger(db);
 return {...base,readQuoteItems:async p=>((await db.query('SELECT teyza_supplier_commerce.domestic_items($1,$2) AS items',[p.uid,p.quoteId])).rows[0]||{}).items,
  readSettings:async()=>{
   const x=(await db.query('SELECT checkout_enabled,live_payments_enabled,fulfilment_enabled,manual_fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')).rows[0];
   return {checkoutEnabled:x?.checkout_enabled===true,livePaymentsEnabled:x?.live_payments_enabled===true,fulfilmentEnabled:x?.fulfilment_enabled===true,manualFulfilmentEnabled:x?.manual_fulfilment_enabled===true};
  },pending:async()=>((await db.query('SELECT teyza_supplier_commerce.manual_pending_payments() AS pending')).rows[0]?.pending??[])};
}
const deny=status=>({status,body:{ok:false,error:'Supplier checkout unavailable.'}});
const failure=()=>Object.assign(Error('Supplier payment not authorised'),{status:409});
function createRuntime({ledger,verifyIdentity,provider,guestQuote,readStock=inventory,readPrices,clock=Date.now,queueReady,paymentAuthority=null}){
 if(provider?.mode!=='live'||typeof queueReady!=='function'||typeof ledger.readSettings!=='function')throw Error('Manual prerequisites missing');
 const payableReady=async()=>{
  try{if(!paymentAuthority||await paymentAuthority.ready()!==true||await queueReady()!==true)return false;
   const f=await ledger.readSettings();return f.checkoutEnabled===true&&f.livePaymentsEnabled===true&&f.manualFulfilmentEnabled===true&&f.fulfilmentEnabled===false;
  }catch{return false;}
 };
 // Explicitly unavailable in production until a trusted supplier-supported
 // stock reservation and account-pricing adapter is implemented and reviewed.
 const authority=paymentAuthority?{ready:payableReady,authorize:paymentAuthority.authorize,revalidate:paymentAuthority.revalidate}:null;
 const options={readStock,readPrices,clock,guestQuote};
 const cartQuote=makeQuote({...options,paymentAuthority:authority,save:q=>ledger.save(q)});
 const safeLedger={...ledger,claim:async p=>{
  if(!await payableReady())throw failure();
  const items=await ledger.readQuoteItems(p);
  await cartQuote.revalidate({buyerUid:p.uid,quotedItems:items,dest:p.address});
  if(!await payableReady())throw failure();
  try{return await ledger.claim(p);}catch(e){if(e.code==='P0001')throw failure();throw e;}
 }};
 const safeProvider={...provider,initialize:async(p,email)=>{
  if(!await payableReady()||Date.parse(p.expiresAt)<=clock()+10000)throw failure();
  return provider.initialize(p,email);
 }};
 // Preserve the existing authentication, rate limiting, idempotency,
 // hosted checkout, verification, webhook and reconciliation boundary.
 const ready=()=>quoteReady(options);
 const base=makeHandler({verifyIdentity,cartQuote,ledger:safeLedger,provider:safeProvider,mode:'live',enabled:true,liveRuntimeReady:ready,manualLive:true,clock});
 const handle=async req=>{
  if(req.url==='/api/commerce/v1/supplier-checkout'&&req.method==='GET'){
   const out=await base(req);
   if(out.status===200)Object.assign(out.body,{supplier:'gadgetgyz',deliveryMode:'address_and_basket',quoteSchema:173,
    quoteEnabled:ready(),checkoutEnabled:ready()&&await payableReady()});
   return out;
  }
  if(req.url==='/api/commerce/v1/supplier-checkout'&&req.method==='POST'){
   // Keep strict bounded JSON and original request bytes for all existing
   // actions. Only explicit checkout173 is translated into a legacy claim.
   const h=req.headers||{},len=Number(h['content-length']);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||
      !Number.isSafeInteger(len)||len<1||len>32000)return deny(400);
   let raw,body;try{raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(body?.action==='checkout')return deny(409);
   if(body?.action==='checkout173'){
    if(Object.keys(body).length!==2||!Object.hasOwn(body,'data')||!await payableReady())return deny(409);
    raw=Buffer.from(JSON.stringify({action:'checkout',data:body.data}));
   }
   const out=await base({...req,headers:{...h,'content-length':String(raw.length)},readBytes:async()=>raw});
   if(out?.body?.payment&&(body?.action==='status'||body?.action==='verify')){
    // Existing payment reconciliation remains available, but old/paused
    // client cannot reopen a hosted payment URL.
    delete out.body.payment.checkoutUrl;
   }
   return out;
  }
  return base(req);
 };
 return {handle,server:createServer(handle),reconcile:makeReconciler({ledger,provider})};
}
function makeReconciler({ledger,provider}){
 let running=false,cursor=0;
 return async()=>{
  if(running)return;
  running=true;
  try{
   const rows=await ledger.pending();if(!Array.isArray(rows)||!rows.length)return;
   const n=Math.min(rows.length,12),selected=Array.from({length:n},(_,i)=>rows[(cursor+i)%rows.length]);cursor=(cursor+n)%rows.length;
   for(const p of selected){
    if(p.mode!=='live'||p.currency!=='ZAR'||!Number.isSafeInteger(p.amount)||p.amount<1)continue;
    try{const v=await provider.verify(p);if(v.status==='success'&&v.domain==='live'&&v.reference===p.reference&&v.amount===p.amount&&v.currency==='ZAR'){
     const r=await ledger.recordVerified(v);
     if(r?.orderStatus==='manual_fulfilment_pending'||r?.state==='paid_review')console.log(JSON.stringify({manualOrderReady:true,orderId:r.orderId,state:r.orderStatus}));
    }}catch{/* unpaid/unavailable; next iteration rechecks same reference, never reinitializes */}
    await sleep(200);
   }
  }catch{console.error('Manual supplier payment reconciliation temporarily unavailable.');}finally{running=false;}
 };
}
async function makeManualServer({db,verifyIdentity,provider,queueReady}){
 if(provider?.mode!=='live'||typeof queueReady!=='function')throw Error('Manual-live prerequisites missing');
 const r=(await db.query(verifiedRoleQuery,[ROLE])).rows?.[0];if(!r||!['login','supplier_role','safe_role','flags_read_only','isolated','allowed'].every(k=>r[k]===true))throw Error('Supplier role isolation failed');
 const ledger=makeManualLedger(db),flags=await ledger.readSettings();
 if(flags.fulfilmentEnabled)throw Error('Automatic fulfilment cannot be enabled in manual mode');
 assertOffPolicy(); // explicit protected OFF policy; never enables guest payments
 return createRuntime({ledger,verifyIdentity,provider,guestQuote:makeGuestQuote(),queueReady,paymentAuthority:null});
}
async function main(){
 let db,timer,phase='configuration';
 try{
  if(process.getuid()===0||!process.env.TEYZA_FIREBASE_WEB_API_KEY)throw Error('Missing config');
  phase='dependencies';
  const {Pool}=legacyRequire('pg'),{createVerifier}=legacyRequire('/opt/teyza-commerce/current/owner-auth-compat.cjs');
  db=new Pool({user:ROLE,host:'/var/run/postgresql',database:'teyza_staff',max:4,connectionTimeoutMillis:4000,statement_timeout:10000});db.on('error',()=>console.error('Supplier DB interrupted'));
  phase='provider';
  const provider=createPaystackSupplier({mode:'live',allowLiveInitialize:false,allowLegacyWebhook:true,apiKey:credentials(),callbackUrl:'https://teyza.co.za/api/commerce/v1/supplier-return'});
  phase='identity_and_role';
  const verifyIdentity=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  const queueReady=async()=>{try{const r=await fetch('http://127.0.0.1:18800/health',{redirect:'error',signal:AbortSignal.timeout(1500)});return r.ok&&(await r.json()).manualQueueReady===true;}catch{return false;}};
  const {server,reconcile}=await makeManualServer({db,verifyIdentity,provider,queueReady});
  server.on('error',()=>{clearInterval(timer);db.end().finally(()=>process.exit(1));});
  server.listen(18799,'127.0.0.1',()=>console.log('Supplier checkout 173: quote-only; supplier account pricing and reservation evidence required for payment.'));
  timer=setInterval(()=>void reconcile(),45000);
  const stop=()=>{clearInterval(timer);server.close(()=>db.end().finally(()=>process.exit(0)));};
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch(e){if(db)await db.end().catch(()=>{});const code=typeof e?.code==='string'&&/^[A-Z0-9_]{2,40}$/.test(e.code)?e.code:'UNKNOWN';console.error(JSON.stringify({manualCheckoutStartupStopped:true,phase,code}));process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={makeManualServer,makeManualLedger,makeReconciler,createRuntime};
