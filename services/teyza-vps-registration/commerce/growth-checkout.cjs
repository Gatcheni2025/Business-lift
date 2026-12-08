'use strict';
// Isolated commerce checkout adapter. Not mounted by any production gateway.
// Only call with identity from the existing verified-provider authentication boundary.
const {randomUUID}=require('node:crypto');
const PURPOSE='teyza-vps-growth-v1';
const fail=(status)=>Object.assign(new Error('Commerce checkout unavailable'),{status});
const reference=x=>typeof x==='string'&&/^TZG-[a-f0-9]{32}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
const url=x=>typeof x==='string'&&x.length<=300&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9/_-]+$/.test(x);
const states=['initializing','pending','test_paid','paid','refund_review'];
function createGrowthCheckout({db,secret,environment='test',enabled=false,liveAccepted=false,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(!db||typeof db.query!=='function'||!['test','live'].includes(environment)||typeof secret!=='string'||
  !new RegExp('^sk_'+environment+'_[A-Za-z0-9]{20,128}$').test(secret)||typeof fetchImpl!=='function')throw fail(503);
 function gate(){if(enabled!==true||(environment==='live'&&liveAccepted!==true))throw fail(503);}
 function ids(v){
  if(v?.emailVerified!==true||!email(v.email)||!['google.com','apple.com','facebook.com'].includes(v.providerId)||
   typeof v.firebaseUid!=='string'||v.firebaseUid.length<1||v.firebaseUid.length>128||
   typeof v.providerSubject!=='string'||v.providerSubject.length<1||v.providerSubject.length>255)throw fail(401);
  return [v.firebaseUid,v.providerId,v.providerSubject,v.email];
 }
 async function query(sql,args){return (await db.query(sql,args)).rows[0]?.response;}
 function checked(r){
  if(r?.status!==200)throw fail([400,403,404,409,503].includes(r?.status)?r.status:503);
  const p=r.result;
  if(!p||!uuid(p.paymentId)||!uuid(p.registrationId)||!reference(p.reference)||p.reference!=='TZG-'+p.paymentId.replaceAll('-','')||
   p.environment!==environment||!email(p.email)||!['sell','advertise'].includes(p.service)||!states.includes(p.state)||
   !Number.isSafeInteger(p.claimedAt)||p.claimedAt>clock()+30000||!Number.isInteger(p.draftRevision)||p.draftRevision<1||
   !Number.isInteger(p.blocks)||p.blocks<1||p.blocks>52||p.amountCents!==(p.service==='sell'?9900:2900*p.blocks)||
   (p.service==='sell'&&p.blocks!==1)||typeof p.created!=='boolean'||
   (p.state==='pending'?!url(p.authorizationUrl):p.authorizationUrl!==null))throw fail(503);
  return p;
 }
 function publicPayment(p){return {reference:p.reference,registrationId:p.registrationId,service:p.service,amountCents:p.amountCents,currency:'ZAR',
  blocks:p.blocks,state:p.state,authorizationUrl:p.authorizationUrl,automaticRenewal:false};}
 function metadata(p){return {purpose:PURPOSE,paymentId:p.paymentId,registrationId:p.registrationId,service:p.service,draftRevision:p.draftRevision,blocks:p.blocks};}
 async function provider(path,method='GET',body){
  const response=await fetchImpl('https://api.paystack.co'+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
   headers:{Authorization:'Bearer '+secret,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw fail(503);
  const value=await response.json();
  if(value?.status!==true||!value.data)throw fail(503);return value.data;
 }
 async function start(identity,{service,revision,confirm}={}){
  gate();const id=ids(identity);
  if(!['sell','advertise'].includes(service)||!Number.isSafeInteger(revision)||revision<1||revision>1000000000||confirm!==true)throw fail(400);
  // Live selling is not a one-off product. Do not open it until recurring consent,
  // renewal and cancellation are wired and independently accepted.
  if(environment==='live'&&service==='sell')throw fail(503);
  const p=checked(await query('SELECT teyza_registration.commerce_growth_claim($1,$2,$3,$4,$5,$6,$7::uuid,$8) AS response',
   [...id,service,revision,randomUUID(),environment]));
  if(p.service!==service||p.draftRevision!==revision||p.email.toLowerCase()!==identity.email.toLowerCase())throw fail(409);
  // Claim committed before calling provider; never initialize again after an ambiguous timeout.
  if(!p.created)return publicPayment(p);
  if(p.state!=='initializing')throw fail(503);
  const data=await provider('/transaction/initialize','POST',{email:p.email,amount:String(p.amountCents),currency:'ZAR',
   channels:['card'],reference:p.reference,callback_url:'https://teyza.co.za/business-growth.html?business='+p.registrationId+'&service='+p.service,
   metadata:JSON.stringify(metadata(p))});
  if(data.reference!==p.reference||!url(data.authorization_url))throw fail(503);
  if(await query('SELECT teyza_registration.commerce_growth_save_checkout($1,$2,$3) AS response',[p.reference,environment,data.authorization_url])!==true)throw fail(409);
  return publicPayment({...p,state:'pending',authorizationUrl:data.authorization_url});
 }
 async function verify(identity,ref){
  gate();const id=ids(identity);if(!reference(ref))throw fail(400);
  const p=checked(await query('SELECT teyza_registration.commerce_growth_lookup($1,$2,$3,$4,$5,$6) AS response',[...id,ref,environment]));
  if(p.reference!==ref||p.email.toLowerCase()!==identity.email.toLowerCase())throw fail(409);
  return verifyStored(p);
 }
 async function verifyStored(p){
  if(['test_paid','paid','refund_review'].includes(p.state))return publicPayment(p);
  const t=await provider('/transaction/verify/'+encodeURIComponent(p.reference));
  if(t.reference!==p.reference||t.domain!==environment)throw fail(409);
  if(t.status!=='success')return publicPayment(p);
  let m=t.metadata;
  if(typeof m==='string'){try{m=JSON.parse(m);}catch{throw fail(409);}}
  const expected=metadata(p),paid=Date.parse(t.paid_at||'');
  const tx=typeof t.id==='number'&&Number.isSafeInteger(t.id)&&t.id>0?String(t.id):typeof t.id==='string'?t.id:'';
  if(t.amount!==p.amountCents||t.currency!=='ZAR'||t.channel!=='card'||!email(t.customer?.email)||
   t.customer.email.toLowerCase()!==p.email.toLowerCase()||!/^[0-9]{1,20}$/.test(tx)||!m||
   Object.entries(expected).some(([k,v])=>m[k]!==v)||!Number.isFinite(paid)||paid<Math.floor(p.claimedAt/1000)*1000||paid>clock()+30000)throw fail(409);
  const out=checked(await query('SELECT teyza_registration.commerce_growth_record_paid($1,$2,$3,$4::timestamptz,$5,$6) AS response',
   [p.reference,environment,tx,new Date(paid).toISOString(),p.amountCents,'ZAR']));
  if(out.reference!==p.reference||out.service!==p.service||!['test_paid','paid','refund_review'].includes(out.state))throw fail(503);
  return publicPayment(out);
 }
 async function status(identity,ref){
  gate();if(!reference(ref))throw fail(400);
  const p=checked(await query('SELECT teyza_registration.commerce_growth_lookup($1,$2,$3,$4,$5,$6) AS response',[...ids(identity),ref,environment]));
  if(p.email.toLowerCase()!==identity.email.toLowerCase())throw fail(409);
  return publicPayment(p);
 }
 async function verifyProviderReference(ref){
  gate();if(!reference(ref))throw fail(400);
  const r=await query('SELECT teyza_registration.commerce_advertising_by_reference($1,$2) AS response',[ref,environment]);
  if(r?.status===404)return null;
  const p=checked(r);if(p.service!=='advertise')throw fail(409);return verifyStored(p);
 }
 return {start,verify,status,verifyProviderReference};
}
module.exports={createGrowthCheckout,PURPOSE};
