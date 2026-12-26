'use strict';
// Deliberately manual supplier fulfilment: no CJ order/debit adapter imported.
// Existing identity and restricted supplier checkout DB role. Payment only via
// live Paystack with exact quote, verified response and durable manual queue.
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{setTimeout:sleep}=require('node:timers/promises');
const {createPgLedger}=require('../commerce-160/pg-ledger.cjs'),{makeHandler,createServer}=require('../commerce-160/supplier-http.cjs');
const {createPaystackSupplier}=require('../commerce-159/paystack-supplier-159.cjs');
const {makeQuote,inventory,revalidate}=require('./domestic.cjs');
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
function makeManualLedger(db,read){
 const base=createPgLedger(db);
 return {...base,
  claim:async p=>{
   const row=(await db.query('SELECT teyza_supplier_commerce.domestic_items($1,$2) AS items',[p.uid,p.quoteId])).rows[0];
   revalidate(row?.items,read);
   try{return await base.claim(p);}catch(e){
    if(e.code==='P0001')throw Object.assign(Error('Unavailable'),{status:409});
    throw e;
   }
  },
  readSettings:async()=>{
  const x=(await db.query('SELECT checkout_enabled,live_payments_enabled,fulfilment_enabled,manual_fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')).rows[0];
  return {checkoutEnabled:x?.checkout_enabled===true,livePaymentsEnabled:x?.live_payments_enabled===true,fulfilmentEnabled:x?.fulfilment_enabled===true,manualFulfilmentEnabled:x?.manual_fulfilment_enabled===true};
 },pending:async()=>((await db.query('SELECT teyza_supplier_commerce.manual_pending_payments() AS pending')).rows[0]?.pending??[])};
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
async function makeManualServer({db,verifyIdentity,provider,read=inventory,shippingCents,queueReady}){
 if(provider?.mode!=='live'||typeof queueReady!=='function')throw Error('Manual-live prerequisites missing');
 const r=(await db.query(verifiedRoleQuery,[ROLE])).rows?.[0];if(!r||!['login','supplier_role','safe_role','isolated','flags_read_only','allowed'].every(k=>r[k]===true))throw Error('Supplier role isolation failed');
 const ledger=makeManualLedger(db,read),flags=await ledger.readSettings();if(flags.fulfilmentEnabled)throw Error('Automatic fulfilment cannot be enabled in manual mode');
 const readiness=async()=>{try{return read().products.size>0&&await queueReady()===true;}catch{return false;}};
 const cartQuote=makeQuote({read,shippingCents,save:ledger.save});
 const handle=makeHandler({verifyIdentity,cartQuote,ledger,provider,mode:'live',enabled:true,liveRuntimeReady:readiness,manualLive:true});
 const server=createServer(async req=>{
  const out=await handle(req);
  if(req.method==='GET'&&out.status===200&&out.body.fulfilmentMode==='manual'){
   out.body.supplier='gadgetgyz';
   out.body.deliveryCents=shippingCents;
   try{out.body.eligibleItems=read().products.size;}catch{out.body.eligibleItems=0;out.body.checkoutEnabled=false;}
  }
  return out;
 });
 return {server,reconcile:makeReconciler({ledger,provider})};
}
async function main(){
 let db,timer,phase='configuration';
 try{
  if(process.getuid()===0||!process.env.TEYZA_FIREBASE_WEB_API_KEY)throw Error('Missing config');
  phase='dependencies';
  const {Pool}=legacyRequire('pg'),{createVerifier}=legacyRequire('/opt/teyza-commerce/current/owner-auth-compat.cjs');
  db=new Pool({user:ROLE,host:'/var/run/postgresql',database:'teyza_staff',max:4,connectionTimeoutMillis:4000,statement_timeout:10000});db.on('error',()=>console.error('Supplier DB interrupted'));
  phase='provider';
  const provider=createPaystackSupplier({mode:'live',allowLiveInitialize:true,allowLegacyWebhook:true,apiKey:credentials(),callbackUrl:'https://teyza.co.za/api/commerce/v1/supplier-return'});
  phase='identity_and_role';
  const verifyIdentity=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  const queueReady=async()=>{try{const r=await fetch('http://127.0.0.1:18800/health',{redirect:'error',signal:AbortSignal.timeout(1500)});return r.ok&&(await r.json()).manualQueueReady===true;}catch{return false;}};
  const {server,reconcile}=await makeManualServer({db,verifyIdentity,provider,shippingCents:Number(process.env.TEYZA_DOMESTIC_DELIVERY_CENTS),queueReady});
  server.on('error',()=>{clearInterval(timer);db.end().finally(()=>process.exit(1));});
  server.listen(18799,'127.0.0.1',()=>console.log('Manual supplier checkout listener ready; actual admission governed by database flags and protected queue.'));
  timer=setInterval(()=>void reconcile(),45000);
  const stop=()=>{clearInterval(timer);server.close(()=>db.end().finally(()=>process.exit(0)));};
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch(e){if(db)await db.end().catch(()=>{});const code=typeof e?.code==='string'&&/^[A-Z0-9_]{2,40}$/.test(e.code)?e.code:'UNKNOWN';console.error(JSON.stringify({manualCheckoutStartupStopped:true,phase,code}));process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={makeManualServer,makeManualLedger,makeReconciler};
