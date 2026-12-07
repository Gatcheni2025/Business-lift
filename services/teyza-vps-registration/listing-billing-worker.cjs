'use strict';
// Separate recurring charge contract. No checkout, no new card token, no
// provider call unless the operator accepted live billing and a durable
// approved due-period claim exists. Never redispatch an uncertain charge.
const crypto=require('node:crypto');
const PURPOSE='teyza-vps-listing-renewal-v1';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const validRef=x=>typeof x==='string'&&/^TZL-[a-f0-9]{32}$/.test(x);
const validEmail=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
const validUrl=x=>typeof x==='string'&&x.length<=300&&/^https:\/\/checkout\.paystack\.com\/resume\/[A-Za-z0-9_-]+$/.test(x);
const fail=()=>Error('Listing charge requires reconciliation');
function createListingBilling({db,secret,authorizationKey,keyVersion=1,enabled=false,liveAccepted=false,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(!db||typeof secret!=='string'||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret)||!Buffer.isBuffer(authorizationKey)||authorizationKey.length!==32||!Number.isSafeInteger(keyVersion)||keyVersion<1)throw fail();
 function checked(p){
  if(!p||!uuid(p.registrationId)||!validRef(p.reference)||!validEmail(p.email)||!Number.isSafeInteger(p.claimedAt)||p.claimedAt>clock()+30000)throw fail();
  return p;
 }
 async function call(sql,args=[]){return (await db.query(sql,args)).rows[0]?.response;}
 async function provider(route,method='GET',body){
  const url=new URL(route,'https://api.paystack.co');
  if(url.origin!=='https://api.paystack.co'||url.username||url.password)throw fail();
  const r=await fetchImpl(url,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+secret,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!r.ok)throw fail();
  const reader=r.body?.getReader();if(!reader)throw fail();
  const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>512000){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}
   const x=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(x?.status!==true)throw fail();return x.data;
  }finally{reader.releaseLock();for(const c of chunks)c.fill(0);}
 }
 function authorization(p){
  if(!uuid(p.paymentId)||p.verificationReference!=='TZV-'+p.paymentId.replaceAll('-','')||p.keyVersion!==keyVersion||typeof p.sealed!=='string'||!/^(?:[a-f0-9]{2}){30,4096}$/.test(p.sealed))throw fail();
  const sealed=Buffer.from(p.sealed,'hex');
  let bytes,first,last;
  try{
   const d=crypto.createDecipheriv('aes-256-gcm',authorizationKey,sealed.subarray(0,12));
   d.setAAD(Buffer.from(['teyza-vps-listing-card-verification',p.paymentId,p.verificationReference,'live',keyVersion].join('|')));
   d.setAuthTag(sealed.subarray(-16));first=d.update(sealed.subarray(12,-16));last=d.final();bytes=Buffer.concat([first,last]);
   const code=bytes.toString('utf8');if(!/^AUTH_[A-Za-z0-9_-]{4,200}$/.test(code))throw fail();return code;
  }finally{sealed.fill(0);first?.fill(0);last?.fill(0);bytes?.fill(0);}
 }
 async function verify(raw){
  const p=checked(raw),t=await provider('/transaction/verify/'+encodeURIComponent(p.reference));
  if(t?.status!=='success')return false;
  const tx=typeof t.id==='number'&&Number.isSafeInteger(t.id)&&t.id>0?String(t.id):typeof t.id==='string'&&/^[0-9]{1,20}$/.test(t.id)?t.id:null;
  let metadata=t.metadata;if(typeof metadata==='string')metadata=JSON.parse(metadata);
  const paid=Date.parse(t.paid_at||t.paidAt);
  if(!tx||t.reference!==p.reference||t.domain!=='live'||t.channel!=='card'||t.amount!==9900||t.currency!=='ZAR'||t.customer?.email!==p.email||
   metadata?.purpose!==PURPOSE||metadata.registrationId!==p.registrationId||!Number.isSafeInteger(paid)||paid<Math.floor(p.claimedAt/1000)*1000||paid>clock()+30000)throw fail();
  if(await call('SELECT teyza_registration.listing_billing_paid($1,$2,$3::timestamptz,$4,$5,$6) AS response',[p.reference,tx,new Date(paid).toISOString(),9900,'ZAR','live'])!==true)throw fail();
  return true;
 }
 async function dispatch(raw){
  const p=checked(raw),code=authorization(p);
  const r=await provider('/transaction/charge_authorization','POST',{email:p.email,authorization_code:code,amount:'9900',currency:'ZAR',channels:['card'],reference:p.reference,callback_url:'https://teyza.co.za/business-registration-public.html',metadata:JSON.stringify({purpose:PURPOSE,registrationId:p.registrationId})});
  if(r?.reference!==p.reference)throw fail();
  if(r.paused===true){
   if(!validUrl(r.authorization_url)||await call('SELECT teyza_registration.listing_billing_pause($1,$2) AS response',[p.reference,r.authorization_url])!==true)throw fail();
   return false;
  }
  return verify(p);
 }
 let running=false;
 async function sweep(){
  if(!enabled||!liveAccepted||running)return {enabled:false,examined:0,dispatched:0,paid:0,needsReview:0};
  running=true;
  try{
   const role=(await db.query("SELECT current_user AS role,NOT has_table_privilege(current_user,'teyza_registration.public_listing_charges','SELECT,INSERT,UPDATE,DELETE') AS isolated")).rows[0];
   if(role?.role!=='teyza_registration_payment'||role.isolated!==true)throw fail();
   let examined=0,dispatched=0,paid=0,needsReview=0;
   const pending=(await db.query('SELECT teyza_registration.listing_billing_reconcile() AS response')).rows;
   if(!Array.isArray(pending)||pending.length>5)throw fail();
   for(const row of pending){examined++;try{if(await verify(row.response))paid++;}catch{needsReview++;}}
   const due=(await db.query('SELECT teyza_registration.listing_billing_candidates() AS response')).rows;
   if(!Array.isArray(due)||due.length>5)throw fail();
   for(const row of due){
    if(!uuid(row.response))throw fail();
    const p=await call('SELECT teyza_registration.listing_billing_claim($1,$2::uuid) AS response',[row.response,crypto.randomUUID()]);
    if(!p)continue;
    examined++;dispatched++;
    try{if(await dispatch(p))paid++;}catch{needsReview++;}
   }
   return {enabled:true,examined,dispatched,paid,needsReview};
  }finally{running=false;}
 }
 return {sweep};
}
module.exports={createListingBilling,PURPOSE};
