#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && $# -ge 1 && $# -le 2 && $1 =~ ^(install|rollback|verify)$ ]] || exit 1
operation=$1
watch_ref=${2:-}
work=$(mktemp -d /root/teyza-retry174-XXXXXX)
echo "Private update record $work"
# Import the exact same read-only checks, service paths and lock as the live installer.
url=https://raw.githubusercontent.com/Gatcheni2025/Business-lift/5239a38204a212e7e9b914873d587731da70010c/services/teyza-supplier-catalogue/commerce-173/manual-live/activate.sh
curl --disable --proto '=https' -fsS --max-time 50 --retry 2 "$url" -o "$work/base"
echo "2eeb873809903b8ac87938cac09149808590c59c8b0d73bd1aa4a68406e73346  $work/base" | sha256sum -c --status -
sed '/^if \[\[ \$op == verify \]\]; then verify_live; exit; fi/,$d' "$work/base" > "$work/checks"
[[ $(tail -1 "$work/checks") == '}' ]] && ! grep -q '^preflight$' "$work/checks" || exit 1
source "$work/checks" verify 5239a38204a212e7e9b914873d587731da70010c
root_dir "$DROP_DIR"
dest="$NEW/commerce-174"
unit="$DROP_DIR/zzzzzz-teyza-reconcile174.conf"
cat > "$work/unit" <<EOF
[Service]
BindReadOnlyPaths=$dest/server.cjs:$live/server.cjs
EOF
remove_update(){
 root_file "$unit"
 cmp -s "$work/unit" "$unit" || fail 'Unexpected service override; refusing to remove it'
 rm -- "$unit"
 systemctl daemon-reload
 systemctl restart "$HTTP"
}
if [[ $operation == rollback ]];then remove_update; echo 'Previous runtime restored. Ledger history retained.';exit;fi
verify_live
cat > "$work/files" <<'HASH'
b32585d9014525b7337dcee4f54b5c5d68c644cb6629f8288b992395fe8fa902  server.cjs
5d79a1c64232af83705e07c8aed028ee2956e4056e23abbbe82503ea3c14e430  paystack.cjs
027d5dde4d3389baa26242d2b4d3a31b2b9446e676f2ee20d1fc4e66e2e9c9a0  http.cjs
HASH
check_files(){
 root_dir "$1"

 while read -r h n;do root_file "$1/$n";done < "$work/files"
 (cd "$1"; sha256sum --status -c "$work/files")
}
test_pages(){
 for route in 'supplier-return?reference=return-check' 'supplier-return?cancel=1'; do
  get "https://teyza.co.za/api/commerce/v1/$route" > "$work/result"
  grep -Fq 'teyza://open/shop?return=payment' "$work/result"
  grep -Fq 'location.replace' "$work/result"
  if [[ $route == *cancel* ]]; then grep -Fq 'cancelled checkout' "$work/result";fi
 done
}

check174(){
 python3 -I -c 'import sys,json
x=json.load(sys.stdin)
assert x.get("paymentReconciliation")==174 and x["checkoutEnabled"] and x["fulfilmentMode"]=="manual" and x["automaticSupplierDebits"] is False'
}
report(){
 if [[ ${watch_ref:-} =~ ^[0-9a-f]{8}$ ]];then
 for n in {1..12};do
  result=$(pg -c "SELECT right(reference,8),state,verified_at IS NOT NULL FROM teyza_supplier_commerce.payments WHERE environment='live' AND right(reference,8)='$watch_ref'")
  case "$result" in *'|checkout_open|'*|*'|payment_unknown|'*|*'|initializing|'*) sleep 1;; *) break;; esac
 done
 echo "Reference suffix | state | verified: ${result:-no match}"
 fi
 pg -c "SELECT 'Pending now: '||jsonb_array_length(teyza_supplier_commerce.manual_pending_payments()::jsonb)"
 echo 'Reconciliation 174 active. Manual fulfilment unchanged.'
}
if [[ -f $unit ]];then
 root_file "$unit"; cmp "$work/unit" "$unit"; check_files "$dest"
 local_get "$LOCAL_API" | check174
 get "$API" | check174
 test_pages; report; exit
fi
[[ $operation == install && ! -L $unit && ! -e $unit ]] || fail 'Reconciliation override unavailable'
root_file "$DROP_DIR/zzzzz-teyza-supplier-returns.conf"
test_pages
stage=$(mktemp -d "$NEW_ROOT/.retry174-XXXXXX")
chmod 0755 "$stage"
mkdir -m 0755 "$stage/commerce-174"
for part in commerce-159 commerce-160 commerce-165 commerce-173-live; do
 install -d -m 0755 "$stage/$part"
 for src in "$NEW/$part/"*.cjs; do
  if [[ ! -e "$stage/$part/${src##*/}" ]];then root_file "$src"; install -m 0644 "$src" "$stage/$part/";fi
 done
done
install -m 0644 "$NEW/catalogue.cjs" "$stage/"
cat > "$stage/commerce-174/server.cjs" <<'PAY174'
'use strict';
// Deliberately manual supplier fulfilment: no CJ order/debit adapter imported.
// Existing identity and restricted supplier checkout DB role. Payment only via
// live Paystack with exact quote, verified response and durable manual queue.
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{setTimeout:sleep}=require('node:timers/promises');
const {createPgLedger}=require('../commerce-160/pg-ledger.cjs'),{makeHandler,createServer}=require('../commerce-174/http.cjs');
const {createPaystackSupplier}=require('../commerce-174/paystack.cjs');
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
function assertManualPolicy(){
 const dir=process.env.CREDENTIALS_DIRECTORY;
 if(dir!=='/run/credentials/teyza-supplier-http-161.service')throw Error('Protected payment policy required');
 const fd=fs.openSync(path.join(dir,'payment-policy'),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);
  if(!st.isFile()||st.mode&0o022||st.size>1024)throw Error('Invalid protected payment policy');
  const j=JSON.parse(fs.readFileSync(fd,'utf8'));
  if(j?.schema!==173||j.enabled!==true||j.policy!=='teyza_manual_risk_v1'||j.stockReserved!==false||
    j.shortfall!=='teyza'||j.unavailable!=='refund'||Object.keys(j).length!==6)throw Error('Explicit manual payment policy required');
 }finally{fs.closeSync(fd);}
}
function makeManualLedger(db){
 const base=createPgLedger(db);
 return {...base,readQuoteItems:async p=>((await db.query('SELECT teyza_supplier_commerce.domestic_items($1,$2) AS items',[p.uid,p.quoteId])).rows[0]||{}).items,
  readSettings:async()=>{
   const x=(await db.query('SELECT checkout_enabled,live_payments_enabled,fulfilment_enabled,manual_fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')).rows[0];
   return {checkoutEnabled:x?.checkout_enabled===true,livePaymentsEnabled:x?.live_payments_enabled===true,fulfilmentEnabled:x?.fulfilment_enabled===true,manualFulfilmentEnabled:x?.manual_fulfilment_enabled===true};
  },
  observe:async(v,when)=>(await db.query('SELECT teyza_supplier_commerce.observe_unpaid174($1,$2,$3,$4) AS result',[v.reference,v.amount,v.status,when])).rows[0].result,
  prior:async p=>(await db.query('SELECT teyza_supplier_commerce.prior174($1,$2) AS result',[p.uid,p.quoteId])).rows[0].result,
  claim:async(p,prior)=>(await db.query('SELECT teyza_supplier_commerce.claim174($1,$2,$3,$4,$5::jsonb,$6,$7) AS result',[p.uid,p.quoteId,p.requestId,p.addressHash,JSON.stringify(p.address),p.email,prior])).rows[0].result,
  recheck:async()=>(await db.query('SELECT teyza_supplier_commerce.recheck174() AS result')).rows[0].result,
  pending:async()=>((await db.query('SELECT teyza_supplier_commerce.manual_pending_payments() AS pending')).rows[0]?.pending??[])};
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
 const authority=paymentAuthority?{ready:payableReady}:null;
 const options={readStock,readPrices,clock,guestQuote};
 const cartQuote=makeQuote({...options,paymentAuthority:authority,save:q=>ledger.save(q)});
 const safeLedger={...ledger,claim:async p=>{
  if(!await payableReady())throw failure();
  const items=await ledger.readQuoteItems(p);
  await cartQuote.revalidate({buyerUid:p.uid,quotedItems:items,dest:p.address});
  if(!await payableReady())throw failure();
  try{
   const prior=await ledger.prior(p);
   if(prior){
    const blocked=()=>Object.assign(Error('Payment needs confirmation'),{status:423});
    if(!['abandoned','failed','checkout_open','payment_unknown','initializing'].includes(prior.state))throw blocked();
    const when=new Date().toISOString();
    const v=await provider.verify(prior).catch(()=>{throw blocked()});
    if(v.domain!=='live'||v.currency!=='ZAR'||v.reference!==prior.reference||v.amount!==prior.amount)throw blocked();
    if(v.status==='success'){await ledger.recordVerified(v);throw blocked();}
    const row=await ledger.observe(v,when);
    if(!['abandoned','failed'].includes(v.status)||row?.state!==v.status||row.reference!==prior.reference)throw blocked();
   }
   if(!await payableReady())throw failure();
   return await ledger.claim(p,prior?.reference??null);
  }catch(e){if(e.code==='P0174')throw Object.assign(Error('Payment conflict'),{status:423});if(e.code==='P0001')throw failure();throw e;}
 }};
 const safeProvider={...provider,initialize:async(p,email)=>{
  if(!await payableReady()||!Number.isFinite(Date.parse(p.expiresAt))||Date.parse(p.expiresAt)<=clock()+10000)throw failure();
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
    paymentReconciliation:174,paymentPolicy:'teyza_manual_risk_v1',stockReserved:false,quoteEnabled:ready(),checkoutEnabled:ready()&&await payableReady()});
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
 let running=false,cursor=0,lateCursor=0,cycles=0;
 return async()=>{
  if(running)return;
  running=true;
  try{
   const rows=await ledger.pending();if(!Array.isArray(rows))return;
   const n=Math.min(rows.length,12),selected=Array.from({length:n},(_,i)=>rows[(cursor+i)%rows.length]);cursor=rows.length?(cursor+n)%rows.length:0;
   if(ledger.recheck&&++cycles%10===0){
    const late=await ledger.recheck();
    if(late.length){
     const count=Math.min(4,late.length);
     for(let i=0;i<count;i++)selected.push(late[(lateCursor+i)%late.length]);
     lateCursor=(lateCursor+count)%late.length;
    }
   }
   for(const p of selected){
    if(p.mode!=='live'||p.currency!=='ZAR'||!Number.isSafeInteger(p.amount)||p.amount<1)continue;
    try{
     const when=new Date().toISOString();
     const v=await provider.verify(p);
     if(v.domain!=='live'||v.reference!==p.reference||v.amount!==p.amount||v.currency!=='ZAR')continue;
     if(v.status!=='success')await ledger.observe(v,when);
     if(v.status==='success'&&v.domain==='live'&&v.reference===p.reference&&v.amount===p.amount&&v.currency==='ZAR'){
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
 assertManualPolicy();
 return createRuntime({ledger,verifyIdentity,provider,guestQuote:makeGuestQuote(),queueReady,paymentAuthority:{ready:async()=>{assertManualPolicy();return true;}}});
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
  const {server,reconcile}=await makeManualServer({db,verifyIdentity,provider,queueReady});
  server.on('error',()=>{clearInterval(timer);db.end().finally(()=>process.exit(1));});
  server.listen(18799,'127.0.0.1',()=>console.log('Supplier 173 manual risk mode. Admission depends on live settings and queue readiness.'));
  void reconcile();timer=setInterval(()=>void reconcile(),45000);
  const stop=()=>{clearInterval(timer);server.close(()=>db.end().finally(()=>process.exit(0)));};
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch(e){if(db)await db.end().catch(()=>{});const code=typeof e?.code==='string'&&/^[A-Z0-9_]{2,40}$/.test(e.code)?e.code:'UNKNOWN';console.error(JSON.stringify({manualCheckoutStartupStopped:true,phase,code}));process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={makeManualServer,makeManualLedger,makeReconciler,createRuntime};
PAY174
cat > "$stage/commerce-174/paystack.cjs" <<'PAY174'
'use strict';
// Server-only supplier Paystack adapter. Never consumes client totals or unverified
// webhook data as payment evidence; live initialization must be deliberately enabled.
// API: https://paystack.com/docs/v2/api/transaction
// Verify: https://paystack.com/docs/v2/za/payments/online/verify-payments
// Signatures: https://paystack.com/docs/v2/developer-tools/integration/webhooks
const {createHmac,timingSafeEqual}=require('node:crypto');
const API='https://api.paystack.co';
const REF=/^teyza-supplier-([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/;
const MAX_BYTES=1024*1024;
const MAX_TX=18446744073709551615n;
class PaystackSupplierError extends Error {
 constructor(code,{retryable=false}={}){super(code);this.name='PaystackSupplierError';this.code=code;this.retryable=retryable;}
}
const fail=(code,opts)=>{throw new PaystackSupplierError(code,opts);};
const isMode=x=>x==='test'||x==='live';
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
function supplierReference(reference){
 const match=typeof reference==='string'&&REF.exec(reference);if(!match||match[0]!==reference)fail('invalid_supplier_reference');return match[1];
}
function transactionId(value){
 if(typeof value==='number'){if(!Number.isSafeInteger(value)||value<=0)fail('invalid_paystack_transaction_id');value=String(value);}
 if(typeof value!=='string'||!/^[0-9]{1,20}$/.test(value)||value.trim()!==value||BigInt(value)<1n||BigInt(value)>MAX_TX)fail('invalid_paystack_transaction_id');
 return BigInt(value).toString();
}
// JSON.parse's reviver context preserves exact unsigned-64-bit provider IDs on
// modern Node. Older runtimes fail closed if an ID cannot be represented exactly.
function parseJSON(bytes){
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes),function(k,v,ctx){
   if(k==='id'&&typeof v==='number'&&ctx&&/^\d{1,20}$/.test(ctx.source||''))return ctx.source;
   return v;
 });}catch{fail('invalid_provider_json');}
}
function validateExpectation(p,mode){
 if(!object(p)||p.mode!==mode||p.currency!=='ZAR'||!Number.isSafeInteger(p.amount)||p.amount<=0)fail('invalid_payment_expectation');
 supplierReference(p.reference);return {reference:p.reference,amount:p.amount,currency:'ZAR',mode};
}
function validateEmail(email){
 if(typeof email!=='string'||email.length>254||email!==email.trim()||!/^([^\s@]+)@([^\s@]+\.[^\s@]+)$/.test(email)||/[\x00-\x1f\x7f]/.test(email))fail('invalid_customer_email');
 return email;
}
function callback(value){
 if(typeof value!=='string'||/[\x00-\x20\x7f]/.test(value))fail('invalid_supplier_callback');
 let u;try{u=new URL(value);}catch{fail('invalid_supplier_callback');}
 // Fixed server config; no end-user supplied redirect or query parameters.
 if(u.origin!=='https://teyza.co.za'||u.username||u.password||u.search||u.hash||u.pathname==='/'||!/^\/[a-zA-Z0-9/_\-.]+$/.test(u.pathname))fail('invalid_supplier_callback');
 return u.href;
}
function hosted(value){
 if(typeof value!=='string'||/[\x00-\x20\x7f]/.test(value))fail('invalid_checkout_url');
 let u;try{u=new URL(value);}catch{fail('invalid_checkout_url');}
 if(u.origin!=='https://checkout.paystack.com'||u.username||u.password||u.hash||u.search||!/^\/[A-Za-z0-9_-]+$/.test(u.pathname))fail('invalid_checkout_url');
 return u.href;
}
function normalizeKey(value,mode){
 if(typeof value!=='string'||!new RegExp('^(sk|rk)_'+mode+'_[A-Za-z0-9_-]{8,512}$').test(value)||/[\r\n]/.test(value))fail('invalid_paystack_api_key');
 return value;
}
async function boundedResponse(response){
 if(!response||!Number.isInteger(response.status)||!response.ok)fail('provider_http_error',{retryable:true});
 const contentLength=response.headers?.get?.('content-length');
 if(contentLength&&(!/^\d+$/.test(contentLength)||Number(contentLength)>MAX_BYTES))fail('provider_response_too_large');
 // A fetch-compatible Response is required: do not call .json() on unbounded data.
 if(!response.body||typeof response.body.getReader!=='function')fail('invalid_provider_response');
 const reader=response.body.getReader(),parts=[];let n=0;
 try{
  while(true){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>MAX_BYTES){try{await reader.cancel();}catch{}fail('provider_response_too_large');}parts.push(Buffer.from(x.value));}
 }catch(e){if(e instanceof PaystackSupplierError)throw e;fail('provider_transport_error',{retryable:true});}
 finally{try{reader.releaseLock();}catch{}}
 const data=parseJSON(Buffer.concat(parts,n));
 if(!object(data)||data.status!==true||!object(data.data))fail('provider_request_unsuccessful',{retryable:true});return data.data;
}
function headerValue(headers,name){
 if(headers&&typeof headers.get==='function'){
  const x=headers.get(name);if(x===null)return undefined;if(typeof x!=='string')fail('invalid_webhook_signature');return x;
 }
 if(!object(headers))fail('invalid_webhook_signature');
 const found=Object.keys(headers).filter(k=>k.toLowerCase()===name.toLowerCase());
 if(found.length>1)fail('invalid_webhook_signature');if(!found.length)return undefined;
 const x=headers[found[0]];if(typeof x!=='string')fail('invalid_webhook_signature');return x;
}
function validHex(signature){return typeof signature==='string'&&/^[a-f0-9]{128}$/.test(signature)&&signature.length===128;}
function sameHash(expected,hex){return validHex(hex)&&timingSafeEqual(expected,Buffer.from(hex,'hex'));}
function modernSignature(raw,header,secrets,now){
 if(typeof header!=='string'||header.length>4096)fail('invalid_webhook_signature');
 let stamp;const signatures=[];
 for(const token of header.split(',')){
  const eq=token.indexOf('=');if(eq<0)continue;
  const k=token.slice(0,eq).trim(),v=token.slice(eq+1).trim();
  if(k==='t'){
   if(stamp!==undefined||!/^(0|[1-9]\d{0,11})$/.test(v))fail('invalid_webhook_signature');stamp=v;
  }else if(k==='v1'){
   const split=v.indexOf(':');if(split<0)continue;
   const id=v.slice(0,split),hex=v.slice(split+1);
   if(/^whk_[A-Za-z0-9_-]{1,100}$/.test(id)&&validHex(hex))signatures.push({id,hex});
  }
 }
 if(stamp===undefined||!signatures.length||signatures.length>16||!Number.isSafeInteger(now)||Math.abs(now-Number(stamp))>300)fail('invalid_webhook_signature');
 let match=false;
 for(const item of secrets){
  const h=createHmac('sha512',item.secret).update(stamp+'.').update(raw).digest();
  for(const sig of signatures){const equal=sameHash(h,sig.hex);if(equal&&item.id===sig.id)match=true;}
 }
 if(!match)fail('invalid_webhook_signature');
}
function configureWebhookSecrets(input){
 if(!Array.isArray(input)||input.length>8)fail('invalid_webhook_secret_config');
 const ids=new Set();return input.map(x=>{
  if(!object(x)||typeof x.id!=='string'||!/^whk_[A-Za-z0-9_-]{1,100}$/.test(x.id)||ids.has(x.id)||typeof x.secret!=='string'||!/^whsec_[A-Za-z0-9_-]{8,512}$/.test(x.secret))fail('invalid_webhook_secret_config');
  ids.add(x.id);return {id:x.id,secret:x.secret};
 });
}
function configureLegacyKeys(input,mode){
 if(!Array.isArray(input)||input.length>8)fail('invalid_webhook_secret_config');
 return input.map(k=>{const key=normalizeKey(k,mode);if(!key.startsWith('sk_'))fail('invalid_webhook_secret_config');return key;});
}
// Durable inbox contract: caller MUST commit a UNIQUE dedupeKey record before
// acknowledging an actionable supplier charge; it may then reconcile by Verify.
// Event data is merely a signed trigger, never trusted as payment/fulfilment proof.
function supplierWebhookTrigger(data,mode){
 if(!object(data)||typeof data.event!=='string')fail('invalid_webhook_event');
 if(data.event!=='charge.success')return {kind:'ignored'};
 if(!object(data.data))fail('invalid_webhook_event');
 const d=data.data,reference=d.reference;
 if(typeof reference!=='string')fail('invalid_webhook_event');
 // Preserve other local checkout/membership namespaces; hand them to existing routes.
 if(!reference.startsWith('teyza-supplier-'))return {kind:'ignored'};
 const orderId=supplierReference(reference);
 if(d.domain!==mode||d.status!=='success'||d.currency!=='ZAR'||!Number.isSafeInteger(d.amount)||d.amount<=0)fail('invalid_webhook_event');
 const id=transactionId(d.id);
 return {kind:'supplier_charge_success',mode,orderId,reference,transactionId:id,dedupeKey:'paystack:'+mode+':charge.success:'+id};
}
function createPaystackSupplier({mode='test',apiKey,callbackUrl,fetchImpl=globalThis.fetch,allowLiveInitialize=false,timeoutMs=15000,webhookSecrets=[],legacyWebhookKeys=[],allowLegacyWebhook=false,nowSeconds=()=>Math.floor(Date.now()/1000)}={}){
 if(!isMode(mode)||typeof fetchImpl!=='function'||typeof nowSeconds!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>60000||typeof allowLiveInitialize!=='boolean'||typeof allowLegacyWebhook!=='boolean')fail('invalid_payment_configuration');
 const key=normalizeKey(apiKey,mode),returnUrl=callback(callbackUrl),secrets=configureWebhookSecrets(webhookSecrets),legacy=configureLegacyKeys(legacyWebhookKeys,mode);
 if(allowLegacyWebhook&&!legacy.length&&!key.startsWith('sk_'))fail('invalid_webhook_secret_config');
 async function request(path,method,body){
  let response;try{
   response=await fetchImpl(API+path,{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),headers:{Authorization:'Bearer '+key,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  }catch{fail('provider_transport_error',{retryable:true});}
  return boundedResponse(response);
 }
 async function initialize(expectation,serverEmail){
  const e=validateExpectation(expectation,mode),email=validateEmail(serverEmail);
  if(mode==='live'&&!allowLiveInitialize)fail('live_supplier_checkout_disabled');
  // All monetary/reference fields were persisted by the server, not taken from client input.
  const d=await request('/transaction/initialize','POST',{email,amount:e.amount,currency:'ZAR',reference:e.reference,channels:['card'],callback_url:returnUrl,metadata:{cancel_action:returnUrl+'?cancel=1'}});
  if(d.reference!==e.reference)fail('provider_reference_mismatch');
  return {reference:e.reference,authorization_url:hosted(d.authorization_url)};
 }
 async function verify(expectation){
  const e=validateExpectation(expectation,mode);
  const d=await request('/transaction/verify/'+encodeURIComponent(e.reference),'GET');
  if(d.reference!==e.reference||d.amount!==e.amount||d.currency!=='ZAR'||d.domain!==mode)fail('provider_transaction_mismatch');
  if(['abandoned','failed','pending','processing','ongoing','queued'].includes(d.status)&&d.paid_at==null&&d.paidAt==null&&d.paid!==true)
   return {...e,domain:mode,status:d.status};
  if(d.status!=='success')fail('payment_not_successful',{retryable:['pending','ongoing','processing','queued'].includes(d.status)});
  return {id:transactionId(d.id),reference:e.reference,amount:e.amount,currency:'ZAR',domain:mode,status:'success'};
 }
 function parseWebhook(raw,headers){
  if(!Buffer.isBuffer(raw)||!raw.length||raw.length>MAX_BYTES)fail('invalid_webhook_body');
  const modern=headerValue(headers,'paystack-signature');
  if(modern!==undefined){modernSignature(raw,modern,secrets,nowSeconds());}
  else{
   if(!allowLegacyWebhook)fail('invalid_webhook_signature');
   const signature=headerValue(headers,'x-paystack-signature');
   const keys=legacy.length?legacy:[key];let matched=false;
   for(const k of keys){if(sameHash(createHmac('sha512',k).update(raw).digest(),signature))matched=true;}
   if(!matched)fail('invalid_webhook_signature');
  }
  return supplierWebhookTrigger(parseJSON(raw),mode);
 }
 return Object.freeze({mode,initialize,verify,parseWebhook});
}
module.exports={createPaystackSupplier,PaystackSupplierError,supplierReference,transactionId,supplierWebhookTrigger,validateExpectation,validateEmail};
PAY174
cat > "$stage/commerce-174/http.cjs" <<'PAY174'
'use strict';
// Isolated supplier cart/checkout boundary. Keep disabled until approved commercial,
// fulfilment and all deployment prerequisites are independently verified.
const http=require('node:http'),{address,addressHash}=require('../commerce-160/cart-quote.cjs');
const {supplierReference}=require('./paystack.cjs');
const ROUTE='/api/commerce/v1/supplier-checkout',WEBHOOK='/api/commerce/v1/supplier-webhook',RETURN='/api/commerce/v1/supplier-return';
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const fail=status=>Object.assign(Error('Supplier checkout unavailable'),{status});
const deny=status=>({status,body:{ok:false,error:'Supplier checkout unavailable.'}});
const success=body=>({status:200,body:{ok:true,...body}});
const str=(x,min,max)=>typeof x==='string'&&x.length>=min&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
function buyer(v){
 if(v?.emailVerified!==true||!str(v.firebaseUid,1,128)||!str(v.providerSubject,1,128)||
 !['google.com','apple.com','facebook.com'].includes(v.providerId)||!str(v.email,3,254))throw fail(401);
 return {uid:v.firebaseUid,email:v.email,shopper:true};
}
function publicPayment(p,clock){
 if(!p||!p.reference||!uuid(p.orderId)||p.currency!=='ZAR'||!Number.isSafeInteger(p.amount)||p.amount<1)throw fail(409);
 supplierReference(p.reference);
 const result={orderId:p.orderId,reference:p.reference,amountCents:p.amount,currency:'ZAR',state:p.state,orderStatus:p.orderStatus};
 if(p.state==='checkout_open'&&Date.parse(p.expiresAt)>clock()&&typeof p.authorization_url==='string'&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]+$/.test(p.authorization_url))result.checkoutUrl=p.authorization_url;
 return result;
}
function makeHandler({verifyIdentity,cartQuote,ledger,provider,mode='test',enabled=false,liveRuntimeReady=false,manualLive=false,clock=Date.now}){
 if(typeof verifyIdentity!=='function'||typeof cartQuote!=='function'||!ledger||!provider||provider.mode!==mode||!['test','live'].includes(mode))throw Error('Supplier dependencies required');
 let minute=-1,total=0,inflight=0;const users=new Map();
 const liveReady=async()=>typeof liveRuntimeReady==='function'?await liveRuntimeReady()===true:liveRuntimeReady===true;
 function throttle(){
  const m=Math.floor(clock()/60000);if(m!==minute){minute=m;total=0;users.clear();}
  if(++total>120||inflight>=6)throw fail(429);
 }
 async function verifiedPayment(p,expectedTx){
  if(!p)throw fail(404);
  if(['paid','paid_review','test_paid','refunded'].includes(p.state)&&expectedTx===undefined)return p;
  const checkedAt=new Date().toISOString();
  const result=await provider.verify(p);
  if(expectedTx===undefined&&result.status!=='success'&&ledger.observe){
   if(result.reference!==p.reference||result.domain!==mode||result.amount!==p.amount||result.currency!=='ZAR')throw fail(409);
   return ledger.observe(result,checkedAt);
  }
  if(expectedTx!==undefined&&String(result.id)!==String(expectedTx))throw fail(409);
  if(result.status!=='success'||result.reference!==p.reference||result.domain!==mode||result.amount!==p.amount||result.currency!=='ZAR')throw fail(409);
  const saved=await ledger.recordVerified(result);if(!saved)throw fail(409);return saved;
 }
 return async req=>{
  if(![ROUTE,WEBHOOK].includes(req.url))return deny(404);
  if(!enabled)return deny(503);
  let held=false;
  try{
   if(req.url===ROUTE&&req.method==='GET'){
    const s=await ledger.readSettings();
    const ready=mode==='live'&&await liveReady()&&s.checkoutEnabled===true&&s.livePaymentsEnabled===true&&(manualLive?s.manualFulfilmentEnabled===true&&s.fulfilmentEnabled===false:s.fulfilmentEnabled===true&&s.manualFulfilmentEnabled!==true);
    return success({schema:1,checkoutEnabled:ready,...(manualLive?{fulfilmentMode:'manual',automaticSupplierDebits:false}:{} )});
   }
   const h=req.headers||{},len=Number(h['content-length']);
   if(req.method!=='POST')return deny(405);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||
      !Number.isSafeInteger(len)||len<1||len>(req.url===WEBHOOK?1024*1024:32000))return deny(400);
   throttle();inflight++;held=true;
   if(req.url===WEBHOOK){
    const raw=await req.readBytes(len);
    let e;try{e=provider.parseWebhook(raw,h);}catch{return deny(401);}
    if(e.kind==='ignored')return success({});
    if(e.mode!==mode)return deny(400);
    const state=await ledger.queueEvent(e);
    if(state==='unknown'||state==='verified')return success({});
    if(state!=='queued')return deny(503);
    const p=await ledger.state(null,e.reference,mode);
    await verifiedPayment(p,e.transactionId);
    if(await ledger.completeEvent(e)!==true)return deny(503);
    return success({});
   }
   if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   const shopper=buyer(await verifyIdentity(h.authorization.slice(7)));
   const calls=(users.get(shopper.uid)||0)+1;users.set(shopper.uid,calls);if(calls>20)return deny(429);
   const raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let body;try{body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!exact(body,['action','data']))return deny(400);
   if(body.action==='quote'){
    if(mode==='live'&&!await liveReady())return deny(503);
    return success({quote:await cartQuote(shopper,body.data)});
   }
   if(body.action==='checkout'){
    if(!exact(body.data,['quoteId','requestId','address'])||!uuid(body.data.quoteId)||!uuid(body.data.requestId))return deny(400);
    if(mode==='live'&&!await liveReady())return deny(503);
    let a;try{a=address(body.data.address);}catch{return deny(400);}
    const p=await ledger.claim({uid:shopper.uid,email:shopper.email,quoteId:body.data.quoteId,requestId:body.data.requestId,address:a,addressHash:addressHash(a),mode});
    if(!p||p.mode!==mode||p.email?.toLowerCase()!==shopper.email.toLowerCase())return deny(409);
    if(p.claimed!==true)return success({payment:publicPayment(p,clock)});
    let hosted;
    try{hosted=await provider.initialize(p,shopper.email);}catch{
     // Provider initialization may be ambiguous. Reconcile exact reference only.
     await ledger.recordCheckout(p.reference,mode,null);return deny(503);
    }
    if(hosted.reference!==p.reference)return deny(503);
    const saved=await ledger.recordCheckout(p.reference,mode,hosted.authorization_url);
    return success({payment:publicPayment(saved,clock)});
   }
   if(body.action==='verify'){
    if(!exact(body.data,['reference']))return deny(400);try{supplierReference(body.data.reference);}catch{return deny(400);}
    const p=await ledger.state(shopper.uid,body.data.reference,mode);
    if(!p)return deny(404);
    const saved=await verifiedPayment(p);
    return success({payment:publicPayment(saved,clock)});
   }
   if(body.action==='status'){
    if(!exact(body.data,['reference']))return deny(400);try{supplierReference(body.data.reference);}catch{return deny(400);}
    const p=await ledger.state(shopper.uid,body.data.reference,mode);if(!p)return deny(404);
    return success({payment:publicPayment(p,clock)});
   }
   return deny(400);
  }catch(e){return deny([400,401,403,404,409,423,429,503].includes(e?.status)?e.status:503);}
  finally{if(held)inflight--;}
 };
}
function createServer(handle){
 const server=http.createServer({maxHeaderSize:16384,requestTimeout:30000,headersTimeout:10000},async(req,res)=>{
  // Provider browser redirect is only a navigation affordance. Never reflect
  // reference/query data into HTML or treat the redirect as payment evidence.
  if(req.method==='GET'&&typeof req.url==='string'&&req.url.split('?')[0]===RETURN){
   returnPage(req,res);
   return;
  }
  let out;try{out=await handle({url:req.url,method:req.method,headers:req.headers,readBytes:async len=>{
   let n=0;const chunks=[];for await(const c of req){n+=c.length;if(n>len||n>1024*1024)throw fail(400);chunks.push(c);}
   if(n!==len)throw fail(400);return Buffer.concat(chunks,n);
  }});}catch{out=deny(503);}
  res.writeHead(out.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'",'Connection':'close'});
  res.end(JSON.stringify(out.body));
 });server.maxConnections=16;return server;
}
module.exports={makeHandler,createServer,ROUTE,WEBHOOK,RETURN};

// Navigation only. Never forward a reference, status, address or browser-supplied URL.
const {randomBytes}=require('node:crypto');
function returnPage(req,res){
 const cancelled=new URLSearchParams(req.url.slice(req.url.indexOf('?')+1)).get('cancel')==='1';
 // Build 173 consumes /shop with non-product parameters without pushing a
 // second Shop screen over an active checkout. No transaction data in this URI.
 const link='teyza://open/shop?return=payment';
 const nonce=randomBytes(18).toString('base64');
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'"});
 res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
 <title>Return to Teyza</title><style nonce="${nonce}">
 body{margin:0;font:17px/1.55 system-ui,sans-serif;background:#f3f8f7;color:#16332d;display:grid;place-items:center;min-height:100svh}
 main{margin:18px;padding:clamp(22px,6vw,44px);max-width:395px;background:white;border-radius:24px;box-shadow:0 12px 48px #002c3010}
 strong{color:#00524a;font-size:26px;letter-spacing:-1px;border-bottom:3px solid #e5b944}h1{font-size:26px;line-height:1.2;margin:30px 0 12px}
 a{display:block;background:#065641;color:white;text-align:center;padding:14px;border-radius:14px;font-weight:700;text-decoration:none}small{display:block;margin-top:20px;color:#52625f}
 </style></head><body><main><strong>Teyza</strong><h1>${cancelled?'Returning from cancelled checkout':'Returning to Teyza'}</h1>
 <p>This page does not confirm payment. In the app, tap <b>Check payment status</b> to confirm the result before trying again.</p>
 <a href="${link}" id="open">Open Teyza</a>
 <small>If your browser keeps this page open, switch back to the Teyza app. If you were charged and cannot find the order, contact support@teyza.co.za before paying again.</small></main>
 <script nonce="${nonce}">try{history.replaceState(null,'',location.pathname)}catch{}window.addEventListener('load',()=>setTimeout(()=>location.replace(document.getElementById('open').href),100),{once:true})</script></body></html>`);
}
PAY174
cat > "$stage/commerce-173-live/server.test.cjs" <<'PAY174'
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHmac}=require('node:crypto');
const {createRuntime}=require('./server.cjs');
const {contextDigest}=require('./quote.cjs');
const {createPaystackSupplier}=require('../commerce-174/paystack.cjs');
const {addressHash}=require('../commerce-160/cart-quote.cjs');
const {fixture}=require('./quote.test.cjs');
const ROUTE='/api/commerce/v1/supplier-checkout',WEBHOOK='/api/commerce/v1/supplier-webhook';
const TOKEN='fixture'.repeat(10),KEY='sk_live_fixture_only_not_a_real_provider_key_000000000';
function runtime({payable=false,withAuthority=payable}={}){
 const f=fixture();let saves=0,claims=0,initializes=0,verifies=0,queue=true,policy=payable,settings=payable;
 let outcome='success',prior=null;
 let fee=9212;const quotes=new Map(),payments=new Map(),requests=new Map(),events=new Map();
 const ledger={
  readSettings:async()=>({checkoutEnabled:settings,livePaymentsEnabled:settings,manualFulfilmentEnabled:true,fulfilmentEnabled:false}),
  save:async q=>{saves++;quotes.set(q.quoteId,structuredClone(q));return q.quoteId;},
  readQuoteItems:async p=>{const q=quotes.get(p.quoteId);if(q?.shopperUid!==p.uid||Date.parse(q.expiresAt)<=f.clock())return null;
   // PostgreSQL JSONB can reorder nested object keys.
   return q.items.map(x=>({...x,delivery:Object.fromEntries(Object.entries(x.delivery).reverse()),manualSnapshot:x.manualSnapshot&&Object.fromEntries(Object.entries(x.manualSnapshot).reverse())}));},
  prior:async()=>prior,
  observe:async v=>{const p=payments.get(v.reference);p.state=v.status;return p;},
  claim:async (p,ref)=>{
   if(ref){const prev=payments.get(ref);return {...prev,claimed:false,state:'checkout_open'};}
   claims++;const q=quotes.get(p.quoteId);
   if(!q||q.shopperUid!==p.uid||addressHash(p.address)!==q.addressHash||Date.parse(q.expiresAt)<=f.clock()||!settings)throw Error('reject');
   const old=requests.get(p.requestId);if(old){if(old.quoteId!==p.quoteId)throw Error('conflict');return {...payments.get(old.reference),claimed:false};}
   if([...requests.values()].some(x=>x.quoteId===p.quoteId))throw Error('duplicate quote');
   const orderId=randomUUID(),reference='teyza-supplier-'+orderId;
   const payment={orderId,reference,amount:q.totalCents,currency:'ZAR',mode:'live',email:p.email,state:'initializing',orderStatus:'awaiting_payment',expiresAt:q.expiresAt};
   payments.set(reference,payment);requests.set(p.requestId,{quoteId:p.quoteId,reference});return {...payment,claimed:true};
  },
  recordCheckout:async(ref,mode,url)=>{const p=payments.get(ref);assert.equal(mode,'live');p.state=url?'checkout_open':'payment_unknown';p.authorization_url=url;return p;},
  state:async(uid,ref,mode)=>payments.get(ref)||null,
  recordVerified:async v=>{const p=payments.get(v.reference);assert.equal(p.amount,v.amount);p.state='paid';p.orderStatus='manual_fulfilment_pending';return p;},
  queueEvent:async e=>{if(events.has(e.dedupeKey))return events.get(e.dedupeKey);events.set(e.dedupeKey,'queued');return 'queued';},
  completeEvent:async e=>{events.set(e.dedupeKey,'verified');return true;},
  pending:async()=>[]
 };
 const provider=createPaystackSupplier({mode:'live',apiKey:KEY,allowLiveInitialize:true,allowLegacyWebhook:true,callbackUrl:'https://teyza.co.za/api/commerce/v1/supplier-return',fetchImpl:async(url,o)=>{
  assert.equal(new URL(url).origin,'https://api.paystack.co');
  if(new URL(url).pathname==='/transaction/initialize'){
   initializes++;const b=JSON.parse(o.body);const p=payments.get(b.reference);assert.equal(b.amount,p.amount);assert.equal(b.currency,'ZAR');assert.equal(b.email,'test@example.invalid');
   return Response.json({status:true,data:{reference:b.reference,authorization_url:'https://checkout.paystack.com/fixture'}});
  }
  if(new URL(url).pathname.startsWith('/transaction/verify/')){
   verifies++;const ref=decodeURIComponent(new URL(url).pathname.split('/').at(-1)),p=payments.get(ref);return Response.json({status:true,data:{id:691000001,reference:ref,amount:p.amount,currency:'ZAR',domain:'live',status:outcome}});
  }
  throw Error('No other provider action allowed');
 }});
 const authority={ready:async()=>policy};
 const {handle}=createRuntime({...f,ledger,provider,guestQuote:async lines=>({...await f.guestQuote(lines),shippingCents:fee}),queueReady:async()=>queue,
  verifyIdentity:async token=>{assert.equal(token,TOKEN);return {firebaseUid:'fixture',providerSubject:'fixture-subject',providerId:'google.com',email:'test@example.invalid',emailVerified:true};},
  paymentAuthority:withAuthority?authority:null});
 const send=async(action,data,auth=true)=>{const raw=Buffer.from(JSON.stringify({action,data}));return handle({url:ROUTE,method:'POST',headers:{'content-type':'application/json','content-length':String(raw.length),...(auth?{authorization:'Bearer '+TOKEN}:{})},readBytes:async()=>raw});};
 const get=()=>handle({url:ROUTE,method:'GET'});
 const webhook=async ref=>{const p=payments.get(ref),raw=Buffer.from(JSON.stringify({event:'charge.success',data:{id:691000001,reference:ref,amount:p.amount,currency:'ZAR',domain:'live',status:'success'}}));return handle({url:WEBHOOK,method:'POST',headers:{'content-type':'application/json','content-length':String(raw.length),'x-paystack-signature':createHmac('sha512',KEY).update(raw).digest('hex')},readBytes:async()=>raw});};
 return {f,send,get,webhook,setOutcome:x=>outcome=x,setPrior:x=>prior=x,counts:()=>({saves,claims,initializes,verifies}),quotes,payments,setPolicy:v=>policy=v,setFee:v=>fee=v,setQueue:v=>queue=v};
}
test('OFF default quotes even with SQL flags paused; no payable ledger, legacy checkout and checkout173 blocked, auth enforced',async()=>{
 const r=runtime();const h=await r.get();assert.equal(h.body.quoteEnabled,true);assert.equal(h.body.quoteSchema,173);assert.equal(h.body.checkoutEnabled,false);
 assert.equal((await r.send('quote',r.f.request,false)).status,401);
 const q=await r.send('quote',r.f.request);assert.equal(q.status,200);assert.equal(q.body.quote.payable,false);
 const data={quoteId:q.body.quote.quoteId,requestId:randomUUID(),address:r.f.request.address};
 assert.equal((await r.send('checkout',data)).status,409);assert.equal((await r.send('checkout173',data)).status,409);
 assert.deepEqual(r.counts(),{saves:0,claims:0,initializes:0,verifies:0});
});
test('even legacy SQL flags ON cannot initialize without verified authority; any old quote is blocked',async()=>{
 const r=runtime({payable:true,withAuthority:false});assert.equal((await r.get()).body.checkoutEnabled,false);
 const q=await r.send('quote',r.f.request);assert.equal(q.body.quote.payable,false);
 assert.equal((await r.send('checkout173',{quoteId:randomUUID(),requestId:randomUUID(),address:r.f.request.address})).status,409);
 assert.deepEqual(r.counts(),{saves:0,claims:0,initializes:0,verifies:0});
});
test('Teyza risk without supplier reservation: exact quote and authenticated checkout173, no duplicate Paystack initialize, manual fulfillment after verify/webhook',async()=>{
 const r=runtime({payable:true});assert.equal((await r.get()).body.checkoutEnabled,true);
 const q=await r.send('quote',r.f.request);assert.equal(q.status,200);assert.equal(q.body.quote.payable,true);
 assert.equal(q.body.quote.rateBasis,'supplier_guest_cart');
 const data={quoteId:q.body.quote.quoteId,requestId:randomUUID(),address:r.f.request.address};
 assert.equal((await r.send('checkout',data)).status,409);
 const p=await r.send('checkout173',data);assert.equal(p.status,200);assert.equal(p.body.payment.amountCents,77728);assert.ok(p.body.payment.checkoutUrl);
 const again=await r.send('checkout173',data);assert.equal(again.status,200);assert.equal(again.body.payment.reference,p.body.payment.reference);assert.equal(r.counts().initializes,1);
 const ref=p.body.payment.reference;
 r.setPolicy(false);assert.equal((await r.get()).body.checkoutEnabled,false);
 const status=await r.send('status',{reference:ref});assert.equal(status.status,200);assert.equal(status.body.payment.checkoutUrl,undefined);
 const verified=await r.send('verify',{reference:ref});assert.equal(verified.status,200);assert.equal(verified.body.payment.orderStatus,'manual_fulfilment_pending');
 assert.equal((await r.webhook(ref)).status,200);assert.equal((await r.webhook(ref)).status,200);assert.equal(r.counts().initializes,1);
});
for(const k of ['policy','fee','stock','prices','expired','tampered','legacy_quote','refundPolicy','addressChange','queue','missingSnapshot','reservationClaim']){
 test('claim rejects '+k+' before provider initialize',async()=>{
  const r=runtime({payable:true});const q=(await r.send('quote',r.f.request)).body.quote;
  const data={quoteId:q.quoteId,requestId:randomUUID(),address:r.f.request.address};
  const line=r.quotes.get(q.quoteId).items[0];
  if(k==='refundPolicy')line.manualSnapshot.unavailable='ignore';
  if(k==='reservationClaim')line.manualSnapshot.stockReserved=true;
  if(k==='missingSnapshot')delete line.manualSnapshot;
  if(k==='queue')r.setQueue(false);
  if(k==='addressChange')data.address={...data.address,line1:'45 Other road'};
  if(k==='policy')r.setPolicy(false);
  if(k==='fee')r.setFee(9213);
  if(k==='stock')r.f.products.get(r.f.entries[0].id).stock--;
  if(k==='prices'){r.f.entries[0].approvedRegular--;r.f.entries[0].sale--;r.f.entries[1].approvedRegular++;r.f.entries[1].sale++;}
  if(k==='expired')r.f.advance(240001);
  if(k==='tampered')data.totalCents=1;
  if(k==='legacy_quote')delete r.quotes.get(q.quoteId).items[0].quoteSchema;
  const p=await r.send('checkout173',data);assert.notEqual(p.status,200);assert.equal(r.counts().initializes,0);
 });
}

for(const outcome of ['abandoned','failed','pending','ongoing','processing','queued','reversed','success']){
 test('retry checks Paystack again and cannot initialize twice: '+outcome,async()=>{
  const r=runtime({payable:true});
  async function checkout(){
   const q=(await r.send('quote',r.f.request)).body.quote;
   return r.send('checkout173',{quoteId:q.quoteId,requestId:randomUUID(),address:r.f.request.address});
  }
  const first=(await checkout()).body.payment;
  r.setOutcome('abandoned');
  const status=await r.send('verify',{reference:first.reference});
  assert.equal(status.body.payment.state,'abandoned');
  assert.equal(status.body.payment.checkoutUrl,undefined);
  r.setPrior(r.payments.get(first.reference));r.setOutcome(outcome);
  const second=await checkout();
  if(['abandoned','failed'].includes(outcome)){
   assert.equal(second.status,200);assert.equal(second.body.payment.reference,first.reference);
   assert.equal(second.body.payment.checkoutUrl,first.checkoutUrl);
  }else assert.equal(second.status,423);
  assert.equal(r.counts().initializes,1);
 });
}
test('background poll records abandonment even without an app return',async()=>{
 const p={amount:120,mode:'live',reference:randomUUID(),currency:'ZAR'};
 let observed;
 await require('./server.cjs').makeReconciler({
  ledger:{pending:async()=>[p],observe:async v=>{observed=v;}},
  provider:{verify:async()=>({...p,domain:'live',status:'abandoned'})}
 })();
 assert.equal(observed.status,'abandoned');
});
PAY174
cat > "$work/migration.sql" <<'PAY174'
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='15s';
-- The existing HTTP role already has payment verification and claim rights.
-- Preserve success, manual review and webhook idempotency for late settlements.
DO $patch$
DECLARE f regprocedure:='teyza_supplier_commerce.record_verified_payment(text,text,bigint,text,text)'::regprocedure;
 src text:=pg_get_functiondef(f);
 old text:=$a$IF p.state NOT IN ('initializing','checkout_open','payment_unknown') THEN$a$;
 new text:=$a$IF p.state NOT IN ('initializing','checkout_open','payment_unknown','abandoned','failed') THEN$a$;
BEGIN
 IF position('manual_fulfilment_pending' in src)=0 OR position('Transaction identity conflict' in src)=0 THEN RAISE EXCEPTION 'Unexpected payment verification function'; END IF;
 IF position(old in src)>0 THEN EXECUTE replace(src,old,new);
 ELSIF position(new in src)=0 THEN RAISE EXCEPTION 'Unexpected payment state guard'; END IF;
END;$patch$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.observe_unpaid174(ref text,amt bigint,outcome text,observed timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p teyza_supplier_commerce.payments%ROWTYPE; o teyza_supplier_commerce.orders%ROWTYPE; next_state text;
BEGIN
 IF outcome IS NULL OR outcome NOT IN ('abandoned','failed','pending','processing','ongoing','queued') OR observed IS NULL OR observed>clock_timestamp()+interval '5 seconds' OR observed<clock_timestamp()-interval '45 seconds' THEN RAISE EXCEPTION 'Unknown observation';END IF;
 SELECT * INTO STRICT p FROM teyza_supplier_commerce.payments WHERE reference=ref AND environment='live' FOR UPDATE;
 SELECT * INTO STRICT o FROM teyza_supplier_commerce.orders WHERE order_id=p.order_id FOR UPDATE;
 IF amt IS DISTINCT FROM p.amount_cents OR amt<>o.total_cents OR p.currency<>'ZAR' OR NOT EXISTS(SELECT 1 FROM teyza_supplier_commerce.quotes WHERE quote_id=o.quote_id AND items->0->>'provider'='gadgetgyz' AND items->0->>'manualFulfilmentApproved'='true') THEN RAISE EXCEPTION 'Payment mismatch';END IF;
 IF p.verified_at IS NOT NULL OR p.state NOT IN ('checkout_open','initializing','payment_unknown','abandoned','failed') OR o.updated_at>observed THEN
  RETURN teyza_supplier_commerce.payment_state(NULL,ref,'live');
 END IF;
 next_state:=CASE WHEN outcome IN ('abandoned','failed') THEN outcome ELSE 'payment_unknown' END;
 IF next_state<>p.state THEN
  UPDATE teyza_supplier_commerce.payments SET state=next_state WHERE payment_id=p.payment_id;
  UPDATE teyza_supplier_commerce.orders SET status=CASE WHEN next_state='abandoned' THEN 'payment_abandoned' WHEN next_state='failed' THEN 'payment_failed' ELSE 'awaiting_payment' END,updated_at=clock_timestamp() WHERE order_id=o.order_id;
  INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type) VALUES(o.order_id,'paystack_'||outcome);
 END IF;
 RETURN teyza_supplier_commerce.payment_state(NULL,ref,'live');
END;$$;
-- Preserve the normal pending count. Recheck late settlements separately.
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.recheck174() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('reference',p.reference,'amount',p.amount_cents,'mode',p.environment,'currency',p.currency) ORDER BY p.reference),'[]'::jsonb)
 FROM teyza_supplier_commerce.payments p JOIN teyza_supplier_commerce.orders o USING(order_id)
 WHERE p.environment='live' AND p.verified_at IS NULL AND p.state IN ('abandoned','failed') AND o.updated_at>clock_timestamp()-interval '24 hours';
$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.prior174(uid text,qid uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('reference',p.reference,'amount',p.amount_cents,'mode',p.environment,'currency',p.currency,'state',p.state)
 FROM teyza_supplier_commerce.quotes q JOIN teyza_supplier_commerce.orders o ON o.shopper_uid=q.shopper_uid
 JOIN teyza_supplier_commerce.payments p ON p.order_id=o.order_id
 JOIN teyza_supplier_commerce.quotes old ON old.quote_id=o.quote_id
 WHERE q.shopper_uid=uid AND q.quote_id=qid AND q.items->0->>'provider'='gadgetgyz'
 AND p.environment='live' AND old.items->0->>'provider'='gadgetgyz'
 AND (p.verified_at IS NULL OR p.verified_at>=q.created_at OR p.verified_at>clock_timestamp()-interval '5 minutes')
 AND (SELECT jsonb_object_agg(i->>'productId',i->'quantity') FROM jsonb_array_elements(old.items) i)
  =(SELECT jsonb_object_agg(i->>'productId',i->'quantity') FROM jsonb_array_elements(q.items) i)
 ORDER BY (p.verified_at IS NOT NULL) DESC,o.updated_at DESC LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.claim174(uid text,qid uuid,rid uuid,addrhash text,addr jsonb,email text,prior_ref text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prev jsonb; p teyza_supplier_commerce.payments%ROWTYPE; o teyza_supplier_commerce.orders%ROWTYPE;
 q teyza_supplier_commerce.quotes%ROWTYPE; line jsonb; held numeric;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('supplier:shopper:'||uid,0));
 prev:=teyza_supplier_commerce.prior174(uid,qid);
 IF (prev->>'reference') IS DISTINCT FROM prior_ref THEN RAISE EXCEPTION 'Payment changed' USING ERRCODE='P0174'; END IF;
 IF prev IS NULL THEN RETURN teyza_supplier_commerce.claim_order_payment(uid,qid,rid,addrhash,addr,email,'live'); END IF;
 SELECT * INTO STRICT p FROM teyza_supplier_commerce.payments WHERE reference=prior_ref AND environment='live' FOR UPDATE;
 SELECT * INTO STRICT o FROM teyza_supplier_commerce.orders WHERE order_id=p.order_id FOR UPDATE;
 SELECT * INTO STRICT q FROM teyza_supplier_commerce.quotes WHERE quote_id=qid AND shopper_uid=uid FOR UPDATE;
 IF p.verified_at IS NOT NULL OR p.state NOT IN ('abandoned','failed') OR p.checkout_url IS NULL OR p.checkout_url !~ '^https://checkout[.]paystack[.]com/[a-zA-Z0-9_-]+$'
 OR p.amount_cents<>q.total_cents OR p.currency<>'ZAR' OR lower(p.payer_email) IS DISTINCT FROM lower(email)
 OR o.shopper_uid IS DISTINCT FROM uid OR o.delivery_address IS DISTINCT FROM addr OR o.total_cents<>q.total_cents
 OR q.address_hash IS DISTINCT FROM addrhash OR NOT q.supplier_data_consent OR q.expires_at<=clock_timestamp()+interval '10 seconds'
 OR NOT EXISTS(SELECT 1 FROM teyza_supplier_commerce.settings WHERE id=1 AND checkout_enabled AND live_payments_enabled AND manual_fulfilment_enabled AND NOT fulfilment_enabled FOR SHARE)
 THEN RAISE EXCEPTION 'Cannot safely resume' USING ERRCODE='P0174'; END IF;
 FOR line IN SELECT i FROM jsonb_array_elements(q.items) i ORDER BY i->>'productId' LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('gadgetgyz:'||(line->>'productId'),0));
  SELECT coalesce(sum((i->>'quantity')::bigint),0) INTO held
  FROM teyza_supplier_commerce.orders x JOIN teyza_supplier_commerce.quotes y ON y.quote_id=x.quote_id
  JOIN teyza_supplier_commerce.payments pay ON pay.order_id=x.order_id
  LEFT JOIN teyza_supplier_commerce.manual_fulfilment mf ON mf.order_id=x.order_id
  CROSS JOIN LATERAL jsonb_array_elements(y.items) i
  WHERE x.order_id<>o.order_id AND pay.environment='live' AND i->>'productId'=line->>'productId' AND
   ((pay.verified_at IS NULL AND y.expires_at>clock_timestamp()) OR mf.state IN ('awaiting_supplier','review_required','refund_review')
     OR (mf.state IN ('supplier_ordered','shipped') AND mf.updated_at>clock_timestamp()-interval '30 minutes'));
  IF held+(line->>'quantity')::bigint>(line->>'stock')::bigint THEN RAISE EXCEPTION 'Stock changed'; END IF;
 END LOOP;
 INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type,details) VALUES(o.order_id,'paystack_resume',jsonb_build_object('previousQuote',o.quote_id,'previousRequest',o.request_id,'newQuote',qid));
 UPDATE teyza_supplier_commerce.orders SET quote_id=qid,request_id=rid::text,status='awaiting_payment',updated_at=clock_timestamp() WHERE order_id=o.order_id;
 UPDATE teyza_supplier_commerce.payments SET state='checkout_open' WHERE payment_id=p.payment_id;
 RETURN teyza_supplier_commerce.payment_state(uid,prior_ref,'live')||jsonb_build_object('claimed',false);
END;$$;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.observe_unpaid174(text,bigint,text,timestamptz),teyza_supplier_commerce.recheck174(),teyza_supplier_commerce.prior174(text,uuid),teyza_supplier_commerce.claim174(text,uuid,uuid,text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.observe_unpaid174(text,bigint,text,timestamptz),teyza_supplier_commerce.recheck174(),teyza_supplier_commerce.prior174(text,uuid),teyza_supplier_commerce.claim174(text,uuid,uuid,text,jsonb,text,text) TO teyza_supplier_checkout_api;
COMMIT;
PAY174

chmod 0644 "$stage"/commerce-174/*.cjs "$stage/commerce-173-live/server.test.cjs"
check_files "$stage/commerce-174"
install -m 0644 "$stage/commerce-174/server.cjs" "$stage/commerce-173-live/server.cjs"
offline_spawn_probe "$stage"
offline_node "$stage" --test "$stage/commerce-173-live/server.test.cjs"
if [[ -e $dest || -L $dest ]]; then check_files "$dest"
else
 mv -T "$stage/commerce-174" "$dest"
 check_files "$dest"
fi
[[ $stage == "$NEW_ROOT"/.retry174-?????? && ! -L $stage ]] || exit 1
rm -r -- "$stage"
verify_live
pg < "$work/migration.sql"
install -m 0644 "$work/unit" "$unit"
trap 'rc=$?;trap - EXIT INT TERM;echo "Restoring previous runtime. Payment history retained.";remove_update;exit "$rc"' EXIT
trap 'exit 1' INT TERM
systemctl daemon-reload
systemctl restart "$HTTP"
for n in {1..20};do
 if local_get "$LOCAL_API" 2>/dev/null | check174 2>/dev/null;then break;fi
 sleep 1
done
verify_live
local_get "$LOCAL_API" | check174
get "$API" | check174
test_pages
trap - EXIT INT TERM
report
