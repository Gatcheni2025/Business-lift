'use strict';
// Separate selling plan. Initial charge is R99; a delayed recurring subscription
// is provisioned once, only after independently verifying the first payment.
const {randomUUID,createHmac,timingSafeEqual}=require('node:crypto');
const {AUTH_CENTS,trialRef,trialEnd,startMail}=require('./selling-trial.cjs');
const TERMS='teyza-selling-r99-monthly-v1',PURPOSE='teyza-selling-v1',AMOUNT=9900,DAY=86400000;
const fail=status=>Object.assign(Error('Selling subscription unavailable'),{status});
const code=(v,p)=>typeof v==='string'&&new RegExp('^'+p+'_[A-Za-z0-9]{1,100}$').test(v);
const ref=v=>typeof v==='string'&&/^TZG-[a-f0-9]{32}$/.test(v);
const providerRef=v=>typeof v==='string'&&/^[A-Za-z0-9=._-]{4,100}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const checkout=v=>typeof v==='string'&&v.length<=300&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9/_-]+$/.test(v);
const txn=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0?String(v):typeof v==='string'&&/^[0-9]{1,20}$/.test(v)?v:null;
const sameDay=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.floor(a/DAY)===Math.floor(b/DAY);
function nextDate(paid){const d=new Date(paid);return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,Math.min(28,d.getUTCDate()));}
function verifiedPlan(p,plan,env){
 return p?.plan_code===plan&&p.domain===env&&p.amount===AMOUNT&&p.currency==='ZAR'&&p.interval==='monthly'&&
 (p.invoice_limit==null||p.invoice_limit===0)&&p.is_archived!==true&&Number.isSafeInteger(p.id)&&p.id>0;
}
function createSellingCheckout({db,secret,planCode,listingPlanCode,environment='test',enabled=false,liveAccepted=false,nativeEnabled=false,fetchImpl=globalThis.fetch,clock=Date.now,sendMail=async()=>false}={}){
 if(!db||typeof db.query!=='function'||!['test','live'].includes(environment)||typeof secret!=='string'||
 !new RegExp('^sk_'+environment+'_[A-Za-z0-9]{20,128}$').test(secret)||!code(planCode,'PLN')||!code(listingPlanCode,'PLN')||planCode===listingPlanCode||
 typeof fetchImpl!=='function')throw fail(503);
 const gate=()=>{if(enabled!==true||(environment==='live'&&liveAccepted!==true))throw fail(503);};
 const ids=v=>{if(v?.emailVerified!==true||!email(v.email)||!['google.com','apple.com','facebook.com'].includes(v.providerId)||
 typeof v.firebaseUid!=='string'||v.firebaseUid.length<1||v.firebaseUid.length>128||typeof v.providerSubject!=='string'||v.providerSubject.length<1||v.providerSubject.length>255)throw fail(401);
 return [v.firebaseUid,v.providerId,v.providerSubject,v.email];};
 async function query(sql,args){return (await db.query(sql,args)).rows[0]?.response;}
 function checked(r){
  if(r?.status!==200)throw fail([400,401,403,404,409].includes(r?.status)?r.status:503);
  const p=r.result;
  if(!p||!uuid(p.paymentId)||!uuid(p.registrationId)||!ref(p.reference)||p.reference!=='TZG-'+p.paymentId.replaceAll('-','')||
   p.environment!==environment||p.planCode!==planCode||p.service!=='sell'||p.amountCents!==AMOUNT||p.blocks!==1||!email(p.email)||
   !Number.isInteger(p.draftRevision)||p.draftRevision<1||!Number.isSafeInteger(p.claimedAt)||p.claimedAt>clock()+30000||
   !['initializing','pending','test_paid','paid','refund_review'].includes(p.state)||typeof p.created!=='boolean'||
   !['awaiting_payment','setup_required','creating','scheduled','action_required','non_renewing','cancelled','payment_failed','refund_review'].includes(p.renewalState)||
   (p.state==='pending'?!checkout(p.authorizationUrl):p.authorizationUrl!==null))throw fail(503);
  return p;
 }
 function publicPayment(p,trial=null){return {reference:p.reference,registrationId:p.registrationId,service:'sell',amountCents:AMOUNT,currency:'ZAR',
  state:trial?.state==='active'?'paid':trial?.authorizationUrl?'pending':p.state,authorizationUrl:trial?.state==='awaiting_card'?trial.authorizationUrl:trial?.state==='active'?null:p.authorizationUrl,renewalState:p.renewalState,automaticRenewal:p.renewalState==='scheduled',
  paidUntil:p.paidUntil,nextBillingAt:trial?.endsAt||p.nextBillingAt,manageAvailable:code(p.subscriptionCode,'SUB'),termsVersion:TERMS,
  trialState:trial?.state||null,trialEndsAt:trial?.endsAt||null,amountDueTodayCents:trial&&trial.state==='awaiting_card'?AUTH_CENTS:0,
  trialOffer:trial?.endsAt?'R99 from '+new Date(trial.endsAt+2*3600000).toISOString().slice(0,10)+', cancel anytime.':'7-day free trial. R99 from the trial end date, cancel anytime.'};}
 function metadata(p){return {purpose:PURPOSE,paymentId:p.paymentId,registrationId:p.registrationId,service:'sell',planCode,termsVersion:TERMS,draftRevision:p.draftRevision};}
 async function provider(path,method='GET',body){
  const r=await fetchImpl('https://api.paystack.co'+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
   headers:{Authorization:'Bearer '+secret,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!r.ok)throw fail(503);
  const value=await r.json();if(value?.status!==true)throw fail(503);return value;
 }
 async function plan(){const p=(await provider('/plan/'+planCode)).data;if(!verifiedPlan(p,planCode,environment))throw fail(503);return p;}
 function validSubscription(s,customer,subscription){
  return s?.subscription_code===subscription&&s.domain===environment&&s.amount===AMOUNT&&s.customer?.customer_code===customer&&
   s.plan?.plan_code===planCode&&s.plan?.currency==='ZAR'&&s.plan?.interval==='monthly'&&s.plan?.amount===AMOUNT;
 }
 async function byProvider(reference,subscription){return checked(await query('SELECT teyza_registration.commerce_selling_by_provider($1,$2,$3) AS response',[environment,reference,subscription]));}
 async function read(identity,reference){
  if(!ref(reference))throw fail(400);
  const p=checked(await query('SELECT teyza_registration.commerce_selling_read($1,$2,$3,$4,$5,$6) AS response',[...ids(identity),reference,environment]));
  if(p.reference!==reference||p.email.toLowerCase()!==identity.email.toLowerCase())throw fail(409);return p;
 }
 async function start(identity,{revision,confirm,recurringConsent,termsVersion}={}){
  gate();const id=ids(identity);
  if(confirm!==true||recurringConsent!==true||termsVersion!==TERMS||!Number.isSafeInteger(revision)||revision<1||revision>1000000000)throw fail(400);
  await plan();
  const p=checked(await query('SELECT teyza_registration.commerce_selling_claim($1,$2,$3,$4,$5,$6::uuid,$7,$8,$9) AS response',[...id,revision,randomUUID(),environment,planCode,TERMS]));
  if(p.email.toLowerCase()!==identity.email.toLowerCase()||p.draftRevision!==revision)throw fail(409);
  return startCheckout(p,'https://teyza.co.za/business-growth.html?business='+p.registrationId+'&service=sell');
 }
 async function readTrial(reference){
  const r=await query('SELECT teyza_registration.commerce_selling_trial_read($1,$2) AS response',[reference,environment]);
  return r?.status===200?r.result:null;
 }
 async function startCheckout(p,callbackUrl,cancelUrl=null){
  const eligible=await query('SELECT teyza_registration.commerce_selling_trial_eligible($1,$2,$3) AS response',[p.registrationId,environment,p.email]);
  if(eligible===true||await readTrial(p.reference))return startTrial(p,callbackUrl);
  return initialize(p,callbackUrl,cancelUrl);
 }
 async function startTrial(p,callbackUrl){
  const auth='TZT-'+randomUUID().replaceAll('-','');
  const claimed=await query('SELECT teyza_registration.commerce_selling_trial_claim($1,$2,$3) AS response',[p.reference,environment,auth]);
  if(claimed?.status!==200)throw fail(claimed?.status===409?409:503);
  const trial=claimed.result;
  if(trial.authorizationUrl)return publicPayment(p,{...trial,endsAt:trial.endsAt});
  if(trial.created!==true&&trial.state!=='awaiting_card')return publicPayment(p,trial);
  const result=(await provider('/transaction/initialize','POST',{email:p.email,amount:String(AUTH_CENTS),currency:'ZAR',channels:['card'],reference:trial.authReference,
   callback_url:callbackUrl,metadata:JSON.stringify({purpose:'teyza-selling-trial-v1',paymentId:p.paymentId,registrationId:p.registrationId,service:'sell',termsVersion:TERMS})})).data;
  if(result?.reference!==trial.authReference||!checkout(result.authorization_url))throw fail(503);
  if(await query('SELECT teyza_registration.commerce_selling_trial_save_checkout($1,$2,$3) AS response',[trial.authReference,environment,result.authorization_url])!==true)throw fail(409);
  return publicPayment({...p,state:'pending',authorizationUrl:result.authorization_url},{state:'awaiting_card',authorizationUrl:result.authorization_url,endsAt:null});
 }
 async function initialize(p,callbackUrl,cancelUrl=null){
  if(!p.created)return publicPayment(p);
  if(p.state!=='initializing'||p.renewalState!=='awaiting_payment')throw fail(503);
  // No plan field here: the first checkout charges only once. Recurring setup
  // is separately reserved after verifying the first card authorization.
  const result=(await provider('/transaction/initialize','POST',{email:p.email,amount:String(AMOUNT),currency:'ZAR',channels:['card'],reference:p.reference,
   callback_url:callbackUrl,metadata:JSON.stringify({...metadata(p),...(cancelUrl?{cancel_action:cancelUrl}:{})})})).data;
  if(result?.reference!==p.reference||!checkout(result.authorization_url))throw fail(503);
  if(await query('SELECT teyza_registration.commerce_growth_save_checkout($1,$2,$3) AS response',[p.reference,environment,result.authorization_url])!==true)throw fail(409);
  return publicPayment({...p,state:'pending',authorizationUrl:result.authorization_url});
 }
 // Server-only native calls. The hash is derived from a real VPS bearer by
 // the private route; the database verifies a current password-backed session.
 // No social identity impersonation, client price, revision or email.
 const nativeGate=hash=>{gate();if(nativeEnabled!==true)throw fail(503);if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw fail(401);};
 async function startNative(hash,input){
  nativeGate(hash);
  if(!input||Object.keys(input).length!==3||input.confirm!==true||input.recurringConsent!==true||input.termsVersion!==TERMS)throw fail(400);
  await plan();
  const p=checked(await query('SELECT teyza_registration.native_selling_claim($1,$2::uuid,$3,$4,$5,$6,$7) AS response',[hash,randomUUID(),environment,planCode,TERMS,true,true]));
  return startCheckout(p,'https://teyza.co.za/agent-native-owner.html?selling=return','https://teyza.co.za/agent-native-owner.html?selling=cancel');
 }
 async function readNative(hash,reference){
  nativeGate(hash);if(!ref(reference))throw fail(400);
  const p=checked(await query('SELECT teyza_registration.native_selling_read($1,$2,$3) AS response',[hash,reference,environment]));
  if(p.reference!==reference)throw fail(409);return p;
 }
 function verifyFirst(t,p){
  let m=t.metadata;if(typeof m==='string'){try{m=JSON.parse(m);}catch{throw fail(409);}}
  const paid=Date.parse(t.paid_at||''),tx=txn(t.id),customer=t.customer?.customer_code;
  if(t.reference!==p.reference||t.domain!==environment||t.status!=='success'||t.amount!==AMOUNT||t.currency!=='ZAR'||t.channel!=='card'||
   !email(t.customer?.email)||t.customer.email.toLowerCase()!==p.email.toLowerCase()||!code(customer,'CUS')||!tx||!m||
   Object.entries(metadata(p)).some(([k,v])=>m[k]!==v)||!Number.isFinite(paid)||paid<Math.floor(p.claimedAt/1000)*1000||paid>clock()+30000)throw fail(409);
  return {paid,tx,customer};
 }
 async function provision(p,t){
  if(p.renewalState!=='setup_required')return p;
  if(await query('SELECT teyza_registration.commerce_selling_reserve_setup($1,$2) AS response',[p.reference,environment])!==true)return byProvider(p.reference,null);
  try{
   const auth=t.authorization?.authorization_code,customer=t.customer?.customer_code,customerId=t.customer?.id;
   if(!code(auth,'AUTH')||t.authorization?.reusable!==true||customer!==p.customerCode||!Number.isSafeInteger(customerId)||customerId<1||
    !Number.isSafeInteger(p.paidUntil)||p.paidUntil<=clock()+300000)throw fail(409);
   const pl=await plan();
   // A provider-side subscription may exist outside the local ledger. Do not
   // create a second one; unresolved history is an operator reconciliation case.
   const existing=await provider('/subscription?customer='+customerId+'&plan='+pl.id+'&perPage=100&page=1');
   if(!Array.isArray(existing.data)||existing.meta?.pageCount>1||existing.meta?.total!==existing.data.length||
    existing.data.some(s=>!['cancelled','completed','complete'].includes(s.status)))throw fail(409);
   const created=(await provider('/subscription','POST',{customer,plan:planCode,authorization:auth,start_date:new Date(p.paidUntil).toISOString()})).data;
   if(!code(created?.subscription_code,'SUB')||created.domain!==environment||created.amount!==AMOUNT)throw fail(503);
   const sub=(await provider('/subscription/'+created.subscription_code)).data,next=Date.parse(sub?.next_payment_date||'');
   if(!validSubscription(sub,customer,created.subscription_code)||sub.status!=='active'||!sameDay(next,p.paidUntil)||next<=clock())throw fail(409);
   if(await query('SELECT teyza_registration.commerce_selling_finish_setup($1,$2,$3,$4::timestamptz) AS response',[p.reference,environment,created.subscription_code,new Date(next).toISOString()])!==true)throw fail(409);
  }catch{
   // A timeout may mean Paystack already created a subscription. Never retry
   // creation automatically; the reserved state becomes manual review.
   await query('SELECT teyza_registration.commerce_selling_finish_setup($1,$2,$3,$4::timestamptz) AS response',[p.reference,environment,null,null]);
  }
  return byProvider(p.reference,null);
 }
 async function verifyTrial(p){
  const trial=await readTrial(p.reference);
  if(!trial||!['awaiting_card','refund_pending','active'].includes(trial.state))return null;
  if(trial.state==='active')return publicPayment(p,trial);
  const t=(await provider('/transaction/verify/'+encodeURIComponent(trial.authReference))).data;
  if(t?.reference!==trial.authReference||t.domain!==environment)throw fail(409);
  if(t.status!=='success')return publicPayment({...p,state:'pending',authorizationUrl:trial.authorizationUrl},trial);
  const tx=txn(t.id),signature=t.authorization?.signature,paid=Date.parse(t.paid_at||'');
  if(t.amount!==AUTH_CENTS||t.currency!=='ZAR'||t.channel!=='card'||!tx||typeof signature!=='string'||t.authorization?.reusable!==true||!Number.isFinite(paid))throw fail(409);
  if(trial.state==='awaiting_card'&&await query('SELECT teyza_registration.commerce_selling_trial_mark_refund($1,$2,$3) AS response',[trial.authReference,environment,tx])!==true)throw fail(409);
  const refund=(await provider('/refund','POST',{transaction:tx,amount:AUTH_CENTS})).data;
  if(!refund||!['pending','processed','processing'].includes(refund.status))throw fail(503);
  const started=clock();
  const activated=await query('SELECT teyza_registration.commerce_selling_trial_activate($1,$2,$3,$4,$5::timestamptz) AS response',[trial.authReference,environment,tx,signature,new Date(started).toISOString()]);
  if(activated?.status!==200)throw fail(activated?.status===409?409:503);
  const auth=t.authorization?.authorization_code,customer=t.customer?.customer_code,customerId=t.customer?.id;
  if(code(auth,'AUTH')&&code(customer,'CUS')&&Number.isSafeInteger(customerId)){
   const ends=activated.result.endsAt;
   try{
    const created=(await provider('/subscription','POST',{customer,plan:planCode,authorization:auth,start_date:new Date(ends).toISOString()})).data;
    if(code(created?.subscription_code,'SUB'))await query('SELECT teyza_registration.commerce_selling_trial_save_subscription($1,$2,$3,$4::timestamptz) AS response',[p.reference,environment,created.subscription_code,new Date(ends).toISOString()]);
   }catch{/* The trial stays active. Subscription setup can be retried from status without charging today. */}
  }
  try{await sendMail({to:activated.result.email,...startMail({endsAt:activated.result.endsAt})});}catch{}
  return publicPayment({...p,state:'paid',authorizationUrl:null},{state:'active',endsAt:activated.result.endsAt,authorizationUrl:null});
 }
 async function verifyStored(p){
  const trialPayment=await verifyTrial(p);
  if(trialPayment)return trialPayment;
  if(!['initializing','pending','paid','test_paid'].includes(p.state)||(['paid','test_paid'].includes(p.state)&&p.renewalState!=='setup_required'))return p;
  const t=(await provider('/transaction/verify/'+encodeURIComponent(p.reference))).data;
  if(t?.reference!==p.reference||t.domain!==environment)throw fail(409);
  if(t.status!=='success')return p;
  const v=verifyFirst(t,p);
  if(['initializing','pending'].includes(p.state)){
   p=checked(await query('SELECT teyza_registration.commerce_selling_first_paid($1,$2,$3,$4::timestamptz,$5,$6,$7,$8::timestamptz) AS response',
    [p.reference,environment,v.tx,new Date(v.paid).toISOString(),v.customer,AMOUNT,'ZAR',new Date(nextDate(v.paid)).toISOString()]));
  }
  return provision(p,t);
 }
 async function verify(identity,reference){gate();const p=await verifyStored(await read(identity,reference));return p.trialState!==undefined?p:publicPayment(p,await readTrial(reference));}
 async function cancelTrial(identity,reference){
  gate();const p=await read(identity,reference);
  return cancelStored(p,reference);
 }
 async function cancelNative(hash,reference){
  nativeGate(hash);const p=await readNative(hash,reference);
  return cancelStored(p,reference);
 }
 async function cancelStored(p,reference){
  const trial=await readTrial(reference);
  if(!trial||trial.state!=='active'||!trial.endsAt||trial.endsAt<=clock())throw fail(409);
  if(code(p.subscriptionCode,'SUB')){
   const sub=(await provider('/subscription/'+p.subscriptionCode)).data;
   if(sub?.email_token)await provider('/subscription/disable','POST',{code:p.subscriptionCode,token:sub.email_token});
  }
  const cancelled=await query('SELECT teyza_registration.commerce_selling_trial_cancel($1,$2,$3) AS response',['',reference,environment]);
  if(cancelled?.status!==200)throw fail(cancelled?.status===409?409:503);
  return {cancelled:true,charged:false,trialEndsAt:trial.endsAt};
 }
 async function manage(identity,reference){
  gate();return manageStored(await read(identity,reference));
 }
 async function manageStored(p){
  if(!code(p.subscriptionCode,'SUB')||!code(p.customerCode,'CUS'))throw fail(409);
  const sub=(await provider('/subscription/'+p.subscriptionCode)).data;
  if(!validSubscription(sub,p.customerCode,p.subscriptionCode))throw fail(409);
  const value=(await provider('/subscription/'+p.subscriptionCode+'/manage/link')).data?.link;
  let uri;try{uri=new URL(value);}catch{throw fail(503);}
  if(uri.protocol!=='https:'||uri.hostname!=='paystack.com'||uri.username||uri.password||uri.port)throw fail(503);
  return {manageUrl:uri.toString()};
 }
 async function webhook(raw,signature){
  gate();
  if(!Buffer.isBuffer(raw)||raw.length<1||raw.length>128000||typeof signature!=='string'||!/^[a-f0-9]{128}$/i.test(signature)||
   !timingSafeEqual(createHmac('sha512',secret).update(raw).digest(),Buffer.from(signature,'hex')))throw fail(401);
  let event;try{event=JSON.parse(raw.toString('utf8'));}catch{throw fail(400);}
  const d=event?.data;if(!d||d.domain!==environment)return {accepted:true};
  if(event.event==='charge.success'&&trialRef(d.reference)){
   const found=await query('SELECT teyza_registration.commerce_selling_trial_by_auth($1,$2) AS response',[d.reference,environment]);
   if(found?.status!==200||!ref(found.result?.paymentReference))return {accepted:true};
   await verifyStored(await byProvider(found.result.paymentReference,null));
   return {accepted:true};
  }
  if(event.event==='charge.success'&&ref(d.reference)){
   let p;try{p=await byProvider(d.reference,null);}catch(e){if(e.status===404)return {accepted:true};throw e;}
   await verifyStored(p);return {accepted:true};
  }
  const subCode=d.subscription?.subscription_code||d.subscription_code;
  if(!code(subCode,'SUB')||!['invoice.update','invoice.payment_failed','subscription.not_renew','subscription.disable'].includes(event.event))return {accepted:true};
  let p;try{p=await byProvider(null,subCode);}catch(e){if(e.status===404)return {accepted:true};throw e;}
  const sub=(await provider('/subscription/'+subCode)).data;
  if(!validSubscription(sub,p.customerCode,subCode))throw fail(409);
  if(event.event!=='invoice.update'){
   const status=['cancelled','completed','complete'].includes(sub.status)?'cancelled':sub.status==='non-renewing'?'non_renewing':
    sub.status==='attention'&&event.event==='invoice.payment_failed'?'payment_failed':null;
   if(status)await query('SELECT teyza_registration.commerce_selling_status($1,$2,$3) AS response',[environment,subCode,status]);
   if(event.event==='invoice.payment_failed')await query('SELECT teyza_registration.commerce_selling_trial_grace($1,$2) AS response',[environment,subCode]);
   return {accepted:true};
  }
  if(d.status!=='success'||!(d.paid===true||d.paid===1))return {accepted:true};
  if(d.amount!==AMOUNT||d.transaction?.amount!==AMOUNT||d.transaction?.currency!=='ZAR'||d.transaction?.status!=='success'||
   !providerRef(d.transaction.reference)||!code(d.invoice_code,'INV')||d.customer?.customer_code!==p.customerCode)throw fail(409);
  const t=(await provider('/transaction/verify/'+encodeURIComponent(d.transaction.reference))).data,paid=Date.parse(t?.paid_at||''),next=Date.parse(sub.next_payment_date||''),tx=txn(t?.id);
  if(t?.reference!==d.transaction.reference||t.domain!==environment||t.status!=='success'||t.amount!==AMOUNT||t.currency!=='ZAR'||
   t.customer?.customer_code!==p.customerCode||!tx||!Number.isFinite(paid)||!Number.isFinite(next)||paid>clock()+30000)throw fail(409);
  checked(await query('SELECT teyza_registration.commerce_selling_renew($1,$2,$3,$4,$5,$6::timestamptz,$7::timestamptz,$8,$9) AS response',
   [environment,subCode,d.invoice_code,t.reference,tx,new Date(paid).toISOString(),new Date(next).toISOString(),AMOUNT,'ZAR']));
  return {accepted:true};
 }
 return {start,verify,manage,webhook,cancelTrial,cancelNative,startNative,verifyNative:async(hash,reference)=>{const p=await verifyStored(await readNative(hash,reference));return p.trialState!==undefined?p:publicPayment(p,await readTrial(reference));},
  manageNative:async(hash,reference)=>manageStored(await readNative(hash,reference)),statusNative:async(hash,reference)=>{const p=await readNative(hash,reference);return publicPayment(p,await readTrial(reference));},status:async(identity,reference)=>{gate();const p=await read(identity,reference);return publicPayment(p,await readTrial(reference));},checkPlan:async()=>{gate();await plan();return {amountCents:AMOUNT,currency:'ZAR',interval:'monthly',separateFromListing:true,trialDays:7,trialCountsForPromotion:true};}};
}
module.exports={createSellingCheckout,TERMS,nextDate};

