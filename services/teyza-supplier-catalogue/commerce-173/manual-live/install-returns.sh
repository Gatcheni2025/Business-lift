#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && $# == 1 && $1 =~ ^(install|rollback|verify)$ ]] || exit 1
operation=$1
work=$(mktemp -d /root/teyza-returns173-XXXXXX)
echo "Private update record $work"
# Import the exact same read-only checks, service paths and lock as the live installer.
url=https://raw.githubusercontent.com/Gatcheni2025/Business-lift/5239a38204a212e7e9b914873d587731da70010c/services/teyza-supplier-catalogue/commerce-173/manual-live/activate.sh
curl --disable --proto '=https' -fsS --max-time 50 --retry 2 "$url" -o "$work/base"
echo "2eeb873809903b8ac87938cac09149808590c59c8b0d73bd1aa4a68406e73346  $work/base" | sha256sum -c --status -
sed '/^if \[\[ \$op == verify \]\]; then verify_live; exit; fi/,$d' "$work/base" > "$work/checks"
[[ $(tail -1 "$work/checks") == '}' ]] && ! grep -q '^preflight$' "$work/checks" || exit 1
source "$work/checks" verify 5239a38204a212e7e9b914873d587731da70010c
root_dir "$DROP_DIR"
dest="$NEW_ROOT/returns-173-v1"
unit="$DROP_DIR/zzzzz-teyza-supplier-returns.conf"
cat > "$work/unit" <<EOF
[Service]
BindReadOnlyPaths=$dest/commerce-159/paystack-supplier-159.cjs:$NEW/commerce-159/paystack-supplier-159.cjs
BindReadOnlyPaths=$dest/commerce-160/supplier-http.cjs:$NEW/commerce-160/supplier-http.cjs
EOF
remove_update(){
 root_file "$unit"
 cmp -s "$work/unit" "$unit" || fail 'Unexpected service override; refusing to remove it'
 rm -- "$unit"
 systemctl daemon-reload
 systemctl restart "$HTTP"
}
if [[ $operation == rollback ]];then remove_update; echo 'Original return handlers restored. Payment flags unchanged.';exit;fi
verify_live
cat > "$work/files" <<'HASH'
018ffd66523ad71e8a2977bc785136ab7cd5d86adbdb9c150c7ec8b79f9ca29f  commerce-159/paystack-supplier-159.cjs
7075f47d9ebe9607d06bc86bdd526375d32c6712f49762d71de22320acb7fc9d  commerce-160/supplier-http.cjs
a110eec333dd95fa56a0517a19295fd29342a20e1c37c6d998b1166875b6d60d  returns.test.cjs
HASH
check_files(){
 root_dir "$1"
 for sub in commerce-159 commerce-160;do root_dir "$1/$sub";done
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
if [[ -f $unit ]];then
 root_file "$unit";cmp "$work/unit" "$unit";check_files "$dest";test_pages;echo 'Payment redirects verified';exit
fi
[[ $operation == install && ! -L $unit && ! -e $unit ]] || fail 'Return override unavailable'
stage=$(mktemp -d "$NEW_ROOT/.return-stage-XXXXXX")
chmod 0755 "$stage"
mkdir -m 0755 "$stage/commerce-159" "$stage/commerce-160"
cat > "$stage/commerce-159/paystack-supplier-159.cjs" <<'PS173'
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
PS173
cat > "$stage/commerce-160/supplier-http.cjs" <<'HTTP173'
'use strict';
// Isolated supplier cart/checkout boundary. Keep disabled until approved commercial,
// fulfilment and all deployment prerequisites are independently verified.
const http=require('node:http'),{address,addressHash}=require('./cart-quote.cjs');
const {supplierReference}=require('../commerce-159/paystack-supplier-159.cjs');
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
  const result=await provider.verify(p);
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
  }catch(e){return deny([400,401,403,404,409,429,503].includes(e?.status)?e.status:503);}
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
HTTP173
cat > "$stage/returns.test.cjs" <<'TEST173'
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {createServer,RETURN}=require('./commerce-160/supplier-http.cjs');
const {createPaystackSupplier}=require('./commerce-159/paystack-supplier-159.cjs');
test('New supplier payments use the HTTPS return and a fixed cancel destination',async()=>{
 const reference='teyza-supplier-'+randomUUID(), callbackUrl='https://teyza.co.za'+RETURN;
 let sent;
 const provider=createPaystackSupplier({mode:'test',apiKey:'sk_test_00000000000000000000000000000000',callbackUrl,fetchImpl:async(url,opt)=>{
  sent=JSON.parse(opt.body);
  return Response.json({status:true,data:{reference,authorization_url:'https://checkout.paystack.com/fixture'}});
 }});
 await provider.initialize({reference,amount:27900,currency:'ZAR',mode:'test'},'buyer@example.invalid');
 assert.equal(sent.amount,27900);
 assert.equal(sent.callback_url,callbackUrl);
 assert.deepEqual(sent.metadata,{cancel_action:callbackUrl+'?cancel=1'});
});
for(const cancelled of [true,false])test('Token-free app return, cancellation='+cancelled,async()=>{
 let calls=0;
 const server=createServer(()=>{calls++;throw Error('Unexpected payment call')});
 const page=()=>new Promise(resolve=>{
  let headers;
  server.emit('request',{method:'GET',url:RETURN+'?'+(cancelled?'cancel=1&':'')+'reference=UNTRUSTED-REFERENCE&next=external.invalid&status=success'},
   {writeHead:(code,h)=>{headers=h;assert.equal(code,200)},end:html=>resolve({html,headers})});
 });
 const {html,headers}=await page();
 assert.equal(html.includes('cancelled checkout'),cancelled);
 assert.match(html,/does not confirm payment/);
 assert.doesNotMatch(html,/UNTRUSTED-REFERENCE|external.invalid|status=success/);
 assert.match(html,/href="teyza:\/\/open\/shop\?return=payment"/);
 assert.match(html,/location.replace/);
 assert.equal(headers['Cache-Control'],'no-store');
 const nonce=html.match(/<script nonce="([^"]+)"/)[1];
 assert.ok(headers['Content-Security-Policy'].includes("script-src 'nonce-"+nonce+"'"));
 assert.ok(!(await page()).html.includes(nonce));
 assert.equal(calls,0);
});
TEST173
chmod 0644 "$stage"/*/*.cjs "$stage/returns.test.cjs"
check_files "$stage"
for part in commerce-159 commerce-160 commerce-165 commerce-173-live; do
 install -d -m 0755 "$stage/$part"
 for src in "$NEW/$part/"*.cjs; do
  if [[ ! -e "$stage/$part/${src##*/}" ]];then root_file "$src"; install -m 0644 "$src" "$stage/$part/";fi
 done
done
install -m 0644 "$NEW/catalogue.cjs" "$stage/"
offline_spawn_probe "$stage"
offline_node "$stage" --test "$stage/returns.test.cjs" "$stage/commerce-173-live/server.test.cjs"
if [[ -e $dest || -L $dest ]];then
 check_files "$dest"
else
 install -d -m 0755 "$dest" "$dest/commerce-159" "$dest/commerce-160"
 while read -r h n;do install -m 0644 "$stage/$n" "$dest/$n";done < "$work/files"
 check_files "$dest"
fi
[[ $stage == "$NEW_ROOT"/.return-stage-?????? && ! -L $stage ]] || exit 1
rm -r -- "$stage"
verify_live
install -m 0644 "$work/unit" "$unit"
trap 'rc=$?;trap - EXIT INT TERM;echo "Return check failed, restoring original handlers";remove_update;exit "$rc"' EXIT
trap 'exit 1' INT TERM
systemctl daemon-reload
systemctl restart "$HTTP"
for n in {1..20};do
 if local_get "$LOCAL_API" 2>/dev/null | check_api on >/dev/null 2>&1;then break;fi
 sleep 1
done
verify_live
test_pages
trap - EXIT INT TERM
echo 'PASS: Paystack success and cancellation return pages verified. Payments enabled. Manual fulfilment unchanged.'
