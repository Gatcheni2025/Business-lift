'use strict';
// Staged adapter. Only an accepted live runtime may initialize new payments.
// All pricing, settlement and order state come from the locked SQL ledger.
const {randomUUID,createHmac,timingSafeEqual}=require('node:crypto');
const card=require('./shopper-card-provider.cjs');
const fail=status=>Object.assign(Error('Secure shopper payment requires review'),{status});
const ref=x=>typeof x==='string'&&/^TZO-[a-f0-9]{32}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
const checkout=x=>typeof x==='string'&&x.length<=300&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9/_-]+$/.test(x);
const code=x=>typeof x==='string'&&/^ACCT_[A-Za-z0-9]{1,100}$/.test(x);
const states=new Set(['initializing','pending','payment_failed','review_required','test_paid','paid','refund_review','refunded']);
// Match the existing private review manager's canonical HMAC for ordinary
// names. Non-ASCII case-fold differences fail closed, never bypass comparison.
function textNorm(x){
 if(typeof x!=='string'||x.length<1||x.length>200||/\p{C}/u.test(x))throw fail(409);
 const n=x.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');
 if(!n)throw fail(409);return n;
}
function canonical(x){
 const sorted=Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]]));
 return JSON.stringify(sorted).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
}
function checkSettlement(p,s,key){
 if(!Buffer.isBuffer(key)||key.length!==32||!s||!code(p.subaccount)||s.subaccount_code!==p.subaccount||
  s.domain!=='live'||s.currency!=='ZAR'||s.active!==true||s.is_verified!==true||
  s.settlement_schedule!=='AUTO'||s.product!=='collection'||s.id!==p.subaccountId||
  !Number.isSafeInteger(s.id)||s.id<=0||!Number.isSafeInteger(s.integration)||s.integration<=0||
  s.managed_by_integration!==s.integration||!Number.isSafeInteger(s.bank)||s.bank<=0||
  typeof s.account_number!=='string'||!/^[0-9]{5,20}$/.test(s.account_number))throw fail(409);
 const bps=Number(s.percentage_charge)*100,round=Math.round(bps);
 if(!Number.isFinite(bps)||Math.abs(bps-round)>1e-7||round<0||round>=10000)throw fail(409);
 const record={domain:'live',currency:'ZAR',id:s.id,code:s.subaccount_code,integration:s.integration,
 bank:s.bank,bankName:textNorm(s.settlement_bank),holder:textNorm(s.account_name),account:s.account_number,
 business:textNorm(s.business_name),commissionBps:round,settlement:'AUTO'};
 const computed=createHmac('sha256',key).update('provider-v1\0').update(canonical(record)).digest();
 if(typeof p.settlementFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(p.settlementFingerprint)||
  !timingSafeEqual(computed,Buffer.from(p.settlementFingerprint,'hex'))||
  Math.floor(p.amountCents*round/10000)!==p.platformCents)throw fail(409);
}
function createShopperCardCheckout({db,secret,fingerprintKey,fetchImpl=globalThis.fetch,enabled=false}={}){
 if(!db||typeof db.query!=='function'||typeof secret!=='string'||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret)||
  !Buffer.isBuffer(fingerprintKey)||fingerprintKey.length!==32||typeof fetchImpl!=='function')throw fail(503);
 async function query(name,args){
  // Function names are internal constants only.
  const sql='SELECT teyza_registration.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS response';
  return (await db.query(sql,args)).rows[0]?.response;
 }
 async function ready(){
  if(enabled!==true)return false;
  return await query('shopper_card_release_ready',[])===true;
 }
 function identity(v){
  if(v?.emailVerified!==true||!email(v.email)||typeof v.firebaseUid!=='string'||v.firebaseUid.length<1||v.firebaseUid.length>128||
  !['google.com','apple.com','facebook.com'].includes(v.providerId)||typeof v.providerSubject!=='string'||!v.providerSubject)throw fail(401);
  return v;
 }
 function checked(x){
  if(x?.status!==200)throw fail([400,403,404,409].includes(x?.status)?x.status:503);
  const p=x.result;
  if(!p||!uuid(p.orderId)||!uuid(p.registrationId)||!ref(p.reference)||p.environment!=='live'||!email(p.email)||
   p.currency!=='ZAR'||!states.has(p.state)||!Number.isSafeInteger(p.amountCents)||p.amountCents<1||
   p.amountCents>5000000||!code(p.subaccount)||!Number.isSafeInteger(p.subaccountId)||p.subaccountId<1||
   !Number.isSafeInteger(p.platformCents)||p.platformCents<0||p.platformCents>=p.amountCents||
   !['account','subaccount'].includes(p.feeBearer)||typeof p.initializationClaimed!=='boolean'||
   (p.checkoutUrl!==null&&!checkout(p.checkoutUrl)))throw fail(503);
  return p;
 }
 async function provider(route,method='GET',body){
  const response=await fetchImpl('https://api.paystack.co'+route,{method,redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+secret,Accept:'application/json',
     ...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw fail(503);
  const x=await response.json();if(x?.status!==true||!x.data)throw fail(503);return x.data;
 }
 function publicState(p){
  return {orderId:p.orderId,reference:p.reference,amountCents:p.amountCents,paymentEnvironment:'live',
   status:p.state==='initializing'||p.state==='pending'?'checkout_pending':p.state,
   verified:['paid','refund_review','refunded'].includes(p.state)};
 }
 async function start(v,id){
  identity(v);if(!uuid(id))throw fail(400);if(!await ready())throw fail(503);
  let p=checked(await query('shopper_card_claim',[v.firebaseUid,v.email,id,'TZO-'+randomUUID().replaceAll('-',''),'live']));
  if(p.orderId!==id||p.email.toLowerCase()!==v.email.toLowerCase())throw fail(409);
  if(p.orderStatus!=='confirmed'||p.stockReserved!==true||p.sellerVerified!==true)throw fail(409);
  // Recheck actual provider destination before returning even an old checkout.
  checkSettlement(p,await provider('/subaccount/'+p.subaccount),fingerprintKey);
  if(!p.initializationClaimed){
   if(!['pending','payment_failed'].includes(p.state)||!checkout(p.checkoutUrl))throw fail(409);
   return {...publicState(p),checkoutUrl:p.checkoutUrl};
  }
  if(p.state!=='initializing')throw fail(409);
  const init=card.initialization(p);
  const response=card.checkoutResponse(p,await provider('/transaction/initialize','POST',init));
  if(await query('shopper_card_save_checkout',[p.reference,'live',response.checkoutUrl])!==true)throw fail(409);
  return {...publicState({...p,state:'pending'}),checkoutUrl:response.checkoutUrl};
 }
 async function verifyReference(uid,reference){
  if(!ref(reference))throw fail(400);
  const row=await query('shopper_card_read',[uid,reference,'live']);
  if(row?.status===404&&uid===null)return null;
  const p=checked(row);
  // Preserve verification even when new payments are paused.
  if(['paid','refund_review','refunded'].includes(p.state))return publicState(p);
  const response=await provider('/transaction/verify/'+reference);
  const v=card.verification(p,response);
  if(!['paid','refund_review','pending','payment_failed','review_required'].includes(v.status))throw fail(409);
  const saved=checked(await query('shopper_card_record',[reference,'live',v.status,
   v.transactionId??null,v.amountCents??null,v.paidAt??null]));
  return publicState(saved);
 }
 async function verify(v,reference){identity(v);return verifyReference(v.firebaseUid,reference);}
 async function webhook(raw,signature){
  const reference=card.webhookReference(raw,signature,secret);
  if(!reference)return null;
  return verifyReference(null,reference);
 }
 return {ready,start,verify,webhook};
}
module.exports={createShopperCardCheckout,checkSettlement,canonical};
