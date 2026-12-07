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
 async function request(path,fields,{attempts=false,timeout=15000}={}){
  let response;
  try{
   response=await fetchImpl((attempts?'https://verify.twilio.com/v2/Attempts':root)+path,{method:fields?'POST':'GET',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(timeout),headers:{Authorization:auth,Accept:'application/json',...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},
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
  // Only recover an unacknowledged send from a uniquely matched, recent
  // provider attempt. No second send and no proof from delivery alone.
  async recover(phone,startedAt,expiresAt,now){
   if(!number(phone)||!Number.isSafeInteger(startedAt)||!Number.isSafeInteger(now)||
      !Number.isSafeInteger(expiresAt)||now>=expiresAt||startedAt>now)throw fail(409,'SMS-TWILIO-CHALLENGE-EXPIRED');
   const lower=Math.floor(startedAt/1000)*1000,upper=Math.min(expiresAt,startedAt+30000,now+1000);
   const format=t=>new Date(t).toISOString().replace(/\.\d{3}Z$/,'Z');
   const query=new URLSearchParams({VerifyServiceSid:serviceSid,'ChannelData.To':phone,Channel:'sms',
     DateCreatedAfter:format(lower-1000),DateCreatedBefore:format(upper+1000),PageSize:'20'});
   const a=await request('?'+query.toString(),null,{attempts:true,timeout:4000});
   if(!Array.isArray(a.attempts)||a.attempts.length>20||a.meta?.next_page_url!==null)
    throw fail(409,'SMS-TWILIO-AWAITING-ACK');
   const candidates=a.attempts.filter(x=>{
    const date=Date.parse(x?.date_created);
    return x?.account_sid===accountSid&&x.service_sid===serviceSid&&sid('VL',x.sid)&&
     sid('VE',x.verification_sid)&&x.channel==='sms'&&x.conversion_status==='unconverted'&&
     x.channel_data?.to===phone&&x.channel_data.verification_sid===x.verification_sid&&
     Number.isFinite(date)&&date>=lower&&date<=upper;
   });
   if(candidates.length!==1)throw fail(409,'SMS-TWILIO-AWAITING-ACK');
   const attempt=candidates[0];
   const v=await request('/Verifications/'+attempt.verification_sid,null,{timeout:4000});
   if(!matches(v,phone,attempt.verification_sid)||v.status!=='pending'||
     !Array.isArray(v.send_code_attempts)||!v.send_code_attempts.some(x=>x?.attempt_sid===attempt.sid&&String(x.channel).toLowerCase()==='sms'))
    throw fail(409,'SMS-TWILIO-AWAITING-ACK');
   return attempt.verification_sid;
  },
  async check(phone,verificationSid,code){
   if(!number(phone)||!sid('VE',verificationSid)||!/^\d{6}$/.test(code))throw fail(400);
   const r=await request('/VerificationCheck',{VerificationSid:verificationSid,Code:code},{timeout:10000});
   if(!matches(r,phone,verificationSid)||r.status!=='approved')throw fail(409,'SMS-TWILIO-NOT-APPROVED');
   return true;
  }
 };
}
function createTwilioPhone({db,verify,twilio,allowedUidHash,publicAdmission=false,clock=Date.now,whatsappReady=false,businessReady=false}={}){
 if(!db||typeof verify!=='function'||!twilio||typeof twilio.start!=='function'||typeof twilio.check!=='function'||
    (publicAdmission===true?(allowedUidHash!==undefined||businessReady!==false):publicAdmission!==false||!/^[a-f0-9]{64}$/.test(allowedUidHash||'')))throw Error('Twilio contact dependencies required');
 const sessions=new Map();
 function prune(){for(const [k,v] of sessions)if(v.expiresAt<=clock())sessions.delete(k);}
 async function identity(idToken){
  if(typeof idToken!=='string'||!idToken||idToken.length>12000)throw fail(400);
  const v=await verify(idToken);
  if(!v||!safe(v.firebaseUid)||!safe(v.providerSubject)||!Object.hasOwn(providers,v.providerId)||
     providers[v.providerId]!==v.provider||v.emailVerified!==true||typeof v.email!=='string'||v.email.length>254||
     !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))throw fail(401);
  if(publicAdmission===true){
   const admission=(await db.query('SELECT teyza_registration.public_contact_admitted($1,$2,$3,$4) AS admitted',[v.firebaseUid,v.providerId,v.providerSubject,v.email])).rows[0]?.admitted;
   if(admission!==true)throw fail(403);
  }else if(!crypto.timingSafeEqual(crypto.createHash('sha256').update(v.firebaseUid).digest(),Buffer.from(allowedUidHash,'hex')))throw fail(403);
  return v;
 }
 const args=(id,v,phone)=>[id,v.firebaseUid,v.providerId,v.providerSubject,v.email,phone];
 async function sql(action,params,purpose='primary'){
  const prefix=(publicAdmission===true?'public_':'twilio_')+(purpose==='whatsapp'?'whatsapp_':'phone_');
  const names={reserve:prefix+'reserve',claim:prefix+'claim',finish:prefix+'finish'};
  const x=(await db.query('SELECT teyza_registration.'+names[action]+'($1::uuid,$2,$3,$4,$5,$6'+(action==='finish'?',$7':'')+') AS response',params)).rows[0]?.response;
  if(x?.status!==200)throw fail([400,403,409,429].includes(x?.status)?x.status:503,x?.status===429?'SMS-TWILIO-LOCAL-QUOTA':undefined);
  return x;
 }
 const proof=tail=>({schema:1,status:'phone_verified',phone:'••••'+tail,registrationCreated:false,merchantAccess:false});
 async function send({idToken,phone,consent},purpose='primary'){
  if(purpose==='whatsapp'&&!whatsappReady)throw fail(404);
  prune();if(!number(phone)||consent!==true)throw fail(400);
  const v=await identity(idToken),id=crypto.randomUUID(),params=args(id,v,phone);
  // Existing durable per-identity/number and global quota remains intact.
  const r=await sql('reserve',params,purpose),expiresAt=Number(r.expiresAt);
  try{
   if(!Number.isSafeInteger(expiresAt)||expiresAt<=clock()||expiresAt>clock()+301000)throw fail(503);
   const startedAt=clock();
   let verificationSid=null,uncertain=false;
   try{
    verificationSid=await twilio.start(phone);
    if(!sid('VE',verificationSid))throw fail(503,'SMS-TWILIO-UNEXPECTED-START');
   }catch(e){
    // A dispatched request can deliver an SMS even when its response is
    // lost, truncated or unexpected. Preserve the reservation rather than
    // waste another send. Explicit provider rejections remain failures.
    if(!['SMS-TWILIO-NETWORK','SMS-TWILIO-RESPONSE','SMS-TWILIO-UNEXPECTED-START'].includes(e?.reference)||typeof twilio.recover!=='function')throw e;
    uncertain=true;verificationSid=null;
    console.warn('Teyza SMS start acknowledgement uncertain: '+e.reference);
   }
   if(clock()>=expiresAt)throw fail(409,'SMS-TWILIO-CHALLENGE-EXPIRED');
   sessions.set(id,{uid:v.firebaseUid,provider:v.providerId,subject:v.providerSubject,phone,expiresAt,startedAt,verificationSid,purpose});
   return {schema:1,status:uncertain?'sms_pending_confirmation':'sms_sent',challengeId:id,expiresAt,phone:'••••'+phone.slice(-4)};
  }catch(e){
   console.warn('Teyza SMS start failed: '+(typeof e?.reference==='string'&&/^SMS-TWILIO-[A-Z0-9_-]{3,48}$/.test(e.reference)?e.reference:'SMS-LOCAL-FAILURE'));
   try{await sql('finish',[...params,false],purpose);}catch{}throw e;
  }
 }
 async function confirm({idToken,phone,challengeId,code},purpose='primary'){
  if(purpose==='whatsapp'&&!whatsappReady)throw fail(404);
  prune();if(!number(phone)||!uuid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code))throw fail(400);
  const v=await identity(idToken),s=sessions.get(challengeId);
  if(!s||s.uid!==v.firebaseUid||s.provider!==v.providerId||s.subject!==v.providerSubject||s.phone!==phone||s.purpose!==purpose)throw fail(409);
  // An unacknowledged send is resolved through read-only Twilio calls
  // before consuming the one-use SQL confirmation. Never check an OTP
  // against a guessed or client-supplied provider SID.
  if(!s.verificationSid){
   if(s.recovering)throw fail(409,'SMS-TWILIO-AWAITING-ACK');
   s.recovering=true;
   try{s.verificationSid=await twilio.recover(phone,s.startedAt,s.expiresAt,clock());}
   catch{throw fail(409,'SMS-TWILIO-AWAITING-ACK');}
   finally{s.recovering=false;}
   if(!sid('VE',s.verificationSid)||clock()>=s.expiresAt)throw fail(409,'SMS-TWILIO-CHALLENGE-EXPIRED');
  }
  const params=args(challengeId,v,phone);
  await sql('claim',params,purpose);sessions.delete(challengeId);
  try{
   if(await twilio.check(phone,s.verificationSid,code)!==true||clock()>=s.expiresAt)throw fail(409);
   await sql('finish',[...params,true],purpose);return {...proof(phone.slice(-4)),...(purpose==='whatsapp'?{status:'whatsapp_number_verified'}:{})};
  }catch(e){try{await sql('finish',[...params,false],purpose);}catch{}throw e;}
 }
 async function status({idToken}){
  const v=await identity(idToken);
  const x=(await db.query('SELECT teyza_registration.'+(publicAdmission===true?'public_phone_status':'pilot_phone_status')+'($1,$2,$3,$4) AS response',
   [v.firebaseUid,v.providerId,v.providerSubject,v.email])).rows[0]?.response;
  if(x?.status!==200)throw fail(x?.status===403?403:503);
  if(x.verified===false&&x.last4===null)return {schema:1,status:'phone_required'};
  if(x.verified===true&&typeof x.last4==='string'&&/^\d{4}$/.test(x.last4))return proof(x.last4);
  throw fail(503);
 }
 async function whatsappPreference({idToken,choice,serviceContactConsent},save=false){
  if(!whatsappReady)throw fail(404);
  const v=await identity(idToken);
  if(save&&(!['same','different','none'].includes(choice)||typeof serviceContactConsent!=='boolean'||(choice==='none'&&serviceContactConsent)))throw fail(400);
  const params=[v.firebaseUid,v.providerId,v.providerSubject,v.email,...(save?[choice,serviceContactConsent]:[])];
  const query='SELECT teyza_registration.'+(publicAdmission===true?'public_':'pilot_')+(save?'whatsapp_save($1,$2,$3,$4,$5,$6) AS response':'whatsapp_status($1,$2,$3,$4) AS response');
  const x=(await db.query(query,params)).rows[0]?.response;
  if(x?.status!==200)throw fail([400,403,409].includes(x?.status)?x.status:503);
  const tail=t=>typeof t==='string'&&/^\d{4}$/.test(t);
  if(!tail(x.primaryLast4)||(x.secondaryLast4!==null&&!tail(x.secondaryLast4))||
     ![null,'same','different','none'].includes(x.choice)||typeof x.serviceContactConsent!=='boolean'||
     (x.choice==='different'&&!tail(x.secondaryLast4))||((x.choice===null||x.choice==='none')&&x.serviceContactConsent)||
     (save&&(x.choice!==choice||x.serviceContactConsent!==serviceContactConsent)))throw fail(503);
  return {schema:1,status:'whatsapp_preference',primaryPhone:'••••'+x.primaryLast4,secondaryPhone:x.secondaryLast4===null?null:'••••'+x.secondaryLast4,
    choice:x.choice,serviceContactConsent:x.serviceContactConsent,registrationCreated:false,merchantAccess:false};
 }
 async function businessDetails({idToken,details,consent},save=false){
  if(!whatsappReady||!businessReady)throw fail(404);
  const v=await identity(idToken);
  const keys=['name','category','businessType','province','legalType','companyName','registrationNumber'];
  if(save&&(consent!==true||!details||typeof details!=='object'||Array.isArray(details)||
    Object.keys(details).length!==7||!keys.every(k=>typeof details[k]==='string')))throw fail(400);
  const params=[v.firebaseUid,v.providerId,v.providerSubject,v.email,...(save?[JSON.stringify(details),true]:[])];
  const q=save?'SELECT teyza_registration.pilot_business_save($1,$2,$3,$4,$5::jsonb,$6) AS response':'SELECT teyza_registration.pilot_business_status($1,$2,$3,$4) AS response';
  const x=(await db.query(q,params)).rows[0]?.response;
  if(x?.status!==200)throw fail([400,403,409].includes(x?.status)?x.status:503);
  if((x.details!==null&&(!x.details||Object.keys(x.details).length!==7||!keys.every(k=>typeof x.details[k]==='string')))||
    (save&&(!x.details||!keys.every(k=>x.details[k]===details[k]))))throw fail(503);
  return {schema:1,status:'business_details',details:x.details,registrationCreated:false,merchantAccess:false};
 }
 return {send,confirm,status,provider:'twilio',...(businessReady&&whatsappReady?{businessEnabled:true,businessStatus:x=>businessDetails(x),businessSave:x=>businessDetails(x,true)}:{}),...(whatsappReady?{whatsappEnabled:true,
 whatsappStatus:x=>whatsappPreference(x),whatsappSave:x=>whatsappPreference(x,true),
 whatsappSend:x=>send(x,'whatsapp'),whatsappConfirm:x=>confirm(x,'whatsapp')}:{})};
}
module.exports={createTwilioVerify,createTwilioPhone};
