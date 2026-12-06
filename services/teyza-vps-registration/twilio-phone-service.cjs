'use strict';
// Twilio Verify only. Social authentication still verifies the original
// Firebase social token; no Firebase phone send, link, or sign-in request.
// No OTP, credential, or provider verification SID is stored in PostgreSQL.
const crypto=require('node:crypto');
const sid=(kind,v)=>typeof v==='string'&&new RegExp('^'+kind+'[a-fA-F0-9]{32}$').test(v);
const safe=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const number=v=>typeof v==='string'&&/^\+27[1-9]\d{8}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const providers=Object.freeze({'google.com':'google','apple.com':'apple','facebook.com':'facebook'});
const fail=(status,reference)=>Object.assign(Error('Phone verification unavailable'),{status,reference});
function createTwilioVerify({accountSid,serviceSid,apiKey,apiSecret,fetchImpl=globalThis.fetch}={}){
 if(!sid('AC',accountSid)||!sid('VA',serviceSid)||!sid('SK',apiKey)||
    typeof apiSecret!=='string'||! /^[A-Za-z0-9_-]{20,128}$/.test(apiSecret))throw Error('Twilio Verify configuration required');
 const root='https://verify.twilio.com/v2/Services/'+serviceSid;
 const auth='Basic '+Buffer.from(apiKey+':'+apiSecret).toString('base64');
 async function request(path,fields){
  let response;
  try{
   response=await fetchImpl(root+path,{method:fields?'POST':'GET',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(15000),headers:{Authorization:auth,Accept:'application/json',...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},
    ...(fields?{body:new URLSearchParams(fields).toString()}:{})});
  }catch{throw fail(503,'SMS-TWILIO-NETWORK');}
  const reader=response.body?.getReader();if(!reader)throw fail(503,'SMS-TWILIO-RESPONSE');
  let size=0;const chunks=[];let result;
  try{
   while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;
    if(size>65536){await reader.cancel();throw Error();}chunks.push(Buffer.from(value));}
   result=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(!result||typeof result!=='object'||Array.isArray(result))throw Error();
  }catch{throw fail(503,'SMS-TWILIO-RESPONSE');}finally{reader.releaseLock();}
  if(!response.ok){
   const code=Number.isInteger(result.code)&&result.code>=10000&&result.code<=99999?String(result.code):'HTTP-'+response.status;
   throw fail(response.status===429?429:response.status===404?409:[400,403].includes(response.status)?400:503,'SMS-TWILIO-'+code);
  }
  return result;
 }
 function matches(r,phone,verificationSid){
  return r.account_sid===accountSid&&r.service_sid===serviceSid&&sid('VE',r.sid)&&
   (!verificationSid||r.sid===verificationSid)&&r.to===phone&&r.channel==='sms';
 }
 return {
  async preflight(){
   const r=await request('',null);
   if(r.sid!==serviceSid||r.account_sid!==accountSid||r.code_length!==6||r.psd2_enabled===true||r.custom_code_enabled===true)
    throw fail(503,'SMS-TWILIO-SERVICE-CONFIG');
   return true;
  },
  async start(phone){
   if(!number(phone))throw fail(400);
   const r=await request('/Verifications',{To:phone,Channel:'sms'});
   if(!matches(r,phone)||r.status!=='pending')throw fail(503,'SMS-TWILIO-UNEXPECTED-START');
   return r.sid;
  },
  async check(phone,verificationSid,code){
   if(!number(phone)||!sid('VE',verificationSid)||!/^\d{6}$/.test(code))throw fail(400);
   const r=await request('/VerificationCheck',{VerificationSid:verificationSid,Code:code});
   if(!matches(r,phone,verificationSid)||r.status!=='approved')throw fail(409,'SMS-TWILIO-NOT-APPROVED');
   return true;
  }
 };
}
function createTwilioPhone({db,verify,twilio,allowedUidHash,clock=Date.now}={}){
 if(!db||typeof verify!=='function'||!twilio||typeof twilio.start!=='function'||typeof twilio.check!=='function'||
    !/^[a-f0-9]{64}$/.test(allowedUidHash||''))throw Error('Private Twilio pilot dependencies required');
 const sessions=new Map();
 function prune(){for(const [k,v] of sessions)if(v.expiresAt<=clock())sessions.delete(k);}
 async function identity(idToken){
  if(typeof idToken!=='string'||!idToken||idToken.length>12000)throw fail(400);
  const v=await verify(idToken);
  if(!v||!safe(v.firebaseUid)||!safe(v.providerSubject)||!Object.hasOwn(providers,v.providerId)||
     providers[v.providerId]!==v.provider||v.emailVerified!==true||typeof v.email!=='string'||v.email.length>254||
     !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))throw fail(401);
  if(!crypto.timingSafeEqual(crypto.createHash('sha256').update(v.firebaseUid).digest(),Buffer.from(allowedUidHash,'hex')))throw fail(403);
  return v;
 }
 const args=(id,v,phone)=>[id,v.firebaseUid,v.providerId,v.providerSubject,v.email,phone];
 async function sql(action,params){
  const names={reserve:'twilio_phone_reserve',claim:'twilio_phone_claim',finish:'twilio_phone_finish'};
  const x=(await db.query('SELECT teyza_registration.'+names[action]+'($1::uuid,$2,$3,$4,$5,$6'+(action==='finish'?',$7':'')+') AS response',params)).rows[0]?.response;
  if(x?.status!==200)throw fail([400,403,409,429].includes(x?.status)?x.status:503);
  return x;
 }
 const proof=tail=>({schema:1,status:'phone_verified',phone:'••••'+tail,registrationCreated:false,merchantAccess:false});
 async function send({idToken,phone,consent}){
  prune();if(!number(phone)||consent!==true)throw fail(400);
  const v=await identity(idToken),id=crypto.randomUUID(),params=args(id,v,phone);
  // Existing durable per-identity/number and global quota remains intact.
  const r=await sql('reserve',params),expiresAt=Number(r.expiresAt);
  try{
   if(!Number.isSafeInteger(expiresAt)||expiresAt<=clock()||expiresAt>clock()+301000)throw fail(503);
   const verificationSid=await twilio.start(phone);
   if(!sid('VE',verificationSid)||clock()>=expiresAt)throw fail(503);
   sessions.set(id,{uid:v.firebaseUid,provider:v.providerId,subject:v.providerSubject,phone,expiresAt,verificationSid});
   return {schema:1,status:'sms_sent',challengeId:id,expiresAt,phone:'••••'+phone.slice(-4)};
  }catch(e){try{await sql('finish',[...params,false]);}catch{}throw e;}
 }
 async function confirm({idToken,phone,challengeId,code}){
  prune();if(!number(phone)||!uuid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code))throw fail(400);
  const v=await identity(idToken),s=sessions.get(challengeId);
  if(!s||s.uid!==v.firebaseUid||s.provider!==v.providerId||s.subject!==v.providerSubject||s.phone!==phone)throw fail(409);
  const params=args(challengeId,v,phone);
  await sql('claim',params);sessions.delete(challengeId);
  try{
   if(await twilio.check(phone,s.verificationSid,code)!==true||clock()>=s.expiresAt)throw fail(409);
   await sql('finish',[...params,true]);return proof(phone.slice(-4));
  }catch(e){try{await sql('finish',[...params,false]);}catch{}throw e;}
 }
 async function status({idToken}){
  const v=await identity(idToken);
  const x=(await db.query('SELECT teyza_registration.pilot_phone_status($1,$2,$3,$4) AS response',
   [v.firebaseUid,v.providerId,v.providerSubject,v.email])).rows[0]?.response;
  if(x?.status!==200)throw fail(x?.status===403?403:503);
  if(x.verified===false&&x.last4===null)return {schema:1,status:'phone_required'};
  if(x.verified===true&&typeof x.last4==='string'&&/^\d{4}$/.test(x.last4))return proof(x.last4);
  throw fail(503);
 }
 return {send,confirm,status,provider:'twilio'};
}
module.exports={createTwilioVerify,createTwilioPhone};
