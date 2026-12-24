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
 if(!object(p)||p.mode!==mode||p.currency!=='ZAR'||!Number.isSafeInteger(p.amount)||p.amount<=0||p.amount>100000000)fail('invalid_payment_expectation');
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
 if(d.domain!==mode||d.status!=='success'||d.currency!=='ZAR'||!Number.isSafeInteger(d.amount)||d.amount<=0||d.amount>100000000)fail('invalid_webhook_event');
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
  const d=await request('/transaction/initialize','POST',{email,amount:e.amount,currency:'ZAR',reference:e.reference,channels:['card'],callback_url:returnUrl});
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
