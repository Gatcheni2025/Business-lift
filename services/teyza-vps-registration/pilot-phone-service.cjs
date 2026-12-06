'use strict';
// Existing Firebase Auth SMS only. All challenge records and phone proofs
// live on the VPS. A server-side send consumes a durable SQL reservation.
// No provider session, OTP, CAPTCHA token or Firebase ID/refresh token is
// returned to the browser, stored in PostgreSQL or logged.
const crypto=require('node:crypto');
const fail=(status,message)=>Object.assign(Error(message),{status});
const number=v=>typeof v==='string'&&/^\+27[1-9]\d{8}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const providers=Object.freeze({'google.com':'google','apple.com':'apple','facebook.com':'facebook'});
const safe=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(v);
function createPilotPhone({db,verify,apiKey,fetchImpl=globalThis.fetch,clock=Date.now,allowedUidHash=null}={}){
 if(!db||typeof verify!=='function'||!/^AIza[A-Za-z0-9_-]{30,80}$/.test(apiKey||''))throw Error('Existing Auth and VPS dependencies required');
 if(allowedUidHash!==null&&!/^[a-f0-9]{64}$/.test(allowedUidHash))throw Error('Invalid private pilot identity restriction');
 const sessions=new Map();
 function prune(){for(const [k,v] of sessions)if(v.expiresAt<=clock())sessions.delete(k);}
 async function identity(idToken,phone){
  if((phone!==undefined&&!number(phone))||typeof idToken!=='string'||idToken.length>12000)throw fail(400,'Invalid phone request');
  const v=await verify(idToken);
  if(!v||!safe(v.firebaseUid)||!safe(v.providerSubject)||!Object.hasOwn(providers,v.providerId)||
     providers[v.providerId]!==v.provider||v.emailVerified!==true||typeof v.email!=='string'||
     !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)||v.email.length>254)
   throw fail(401,'Use the original verified social identity');
  if(allowedUidHash!==null&&!crypto.timingSafeEqual(crypto.createHash('sha256').update(v.firebaseUid).digest(),Buffer.from(allowedUidHash,'hex')))throw fail(403,'This identity is not authorised for the private SMS pilot');
  if(phone!==undefined&&v.linkedPhone!==null&&v.linkedPhone!==phone)throw fail(409,'A different linked phone requires assisted recovery');
  return v;
 }
 const args=(id,v,phone)=>[id,v.firebaseUid,v.providerId,v.providerSubject,v.email,phone];
 async function sql(action,params){
  const names={reserve:'pilot_phone_reserve',claim:'pilot_phone_claim',finish:'pilot_phone_finish'};
  const result=await db.query('SELECT teyza_registration.'+names[action]+'($1::uuid,$2,$3,$4,$5,$6'+(action==='finish'?',$7':'')+') AS response',params);
  const x=result.rows[0]?.response;
  if(x?.status!==200)throw fail([400,401,403,409,429].includes(x?.status)?x.status:503,'Phone verification could not be accepted');
  return x;
 }
 async function provider(method,body){
  const url=new URL('https://identitytoolkit.googleapis.com/v1/accounts:'+method);
  url.searchParams.set('key',apiKey);
  let response;
  try{response=await fetchImpl(url.toString(),{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
   headers:{'Content-Type':'application/json','X-Firebase-Locale':'en'},body:JSON.stringify(body)});}
  catch{throw fail(503,'SMS provider unavailable');}
  // Parse bounded error responses too; expose only known symbolic provider codes.
  const responseStatus=response.status;
  const reader=response.body?.getReader();if(!reader)throw fail(503,'SMS provider response unavailable');
  let n=0;const chunks=[];
  try{
   while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;
    if(n>65536){await reader.cancel();throw Error();}chunks.push(Buffer.from(value));}
   const x=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(!x||typeof x!=='object'||Array.isArray(x))throw Error();
   if(!response.ok){
    const known=new Set(['BILLING_NOT_ENABLED','OPERATION_NOT_ALLOWED','CAPTCHA_CHECK_FAILED','INVALID_APP_CREDENTIAL','MISSING_APP_CREDENTIAL','INVALID_RECAPTCHA_TOKEN','MISSING_RECAPTCHA_TOKEN','MISSING_RECAPTCHA_VERSION','MISSING_CLIENT_TYPE','INVALID_PHONE_NUMBER','QUOTA_EXCEEDED','TOO_MANY_ATTEMPTS_TRY_LATER','SMS_REGION_NOT_ALLOWED','INVALID_CODE','SESSION_EXPIRED','CREDENTIAL_TOO_OLD_LOGIN_AGAIN','PHONE_NUMBER_EXISTS','INVALID_ID_TOKEN','INVALID_API_KEY']);
    const candidate=typeof x.error?.message==='string'?x.error.message.split(' : ')[0].split(':')[0].trim():'';
    throw Object.assign(fail(responseStatus===429?429:[400,401,403].includes(responseStatus)?400:503,'SMS provider rejected request'),{reference:known.has(candidate)?'SMS-PROVIDER-'+candidate:undefined});
   }
   return x;
  }catch(e){if(Number.isInteger(e?.status))throw e;throw fail(503,'Unexpected SMS provider response');}finally{reader.releaseLock();}
 }
 async function send({idToken,phone,captcha,consent}){
  prune();
  if(!number(phone)||consent!==true||typeof captcha!=='string'||captcha.length<20||captcha.length>16000)throw fail(400,'Phone verification consent and CAPTCHA required');
  const v=await identity(idToken,phone),id=crypto.randomUUID(),parameters=args(id,v,phone);
  const reservation=await sql('reserve',parameters);
  const expiresAt=Number(reservation.expiresAt);
  try{
   if(!Number.isSafeInteger(expiresAt)||expiresAt<=clock()||expiresAt>clock()+301000)throw fail(503,'Invalid challenge expiration');
   const result=await provider('sendVerificationCode',{phoneNumber:phone,recaptchaToken:captcha});
   if(typeof result.sessionInfo!=='string'||result.sessionInfo.length<10||result.sessionInfo.length>16000||expiresAt<=clock())throw fail(503,'SMS challenge unavailable');
   sessions.set(id,{uid:v.firebaseUid,provider:v.providerId,subject:v.providerSubject,phone,expiresAt,sessionInfo:result.sessionInfo});
   return {schema:1,status:'sms_sent',challengeId:id,expiresAt,phone:'••••'+phone.slice(-4)};
  }catch(e){try{await sql('finish',[...parameters,false]);}catch{}throw e;}
 }
 async function confirm({idToken,challengeId,phone,code}){
  prune();
  if(!number(phone)||!uuid(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code))throw fail(400,'Invalid SMS code');
  const v=await identity(idToken,phone),s=sessions.get(challengeId);
  if(!s||s.uid!==v.firebaseUid||s.provider!==v.providerId||s.subject!==v.providerSubject||s.phone!==phone)throw fail(409,'Request a fresh challenge');
  const parameters=args(challengeId,v,phone);
  // Atomically claim once in PostgreSQL before any provider confirmation.
  await sql('claim',parameters);sessions.delete(challengeId);
  try{
   const r=await provider('signInWithPhoneNumber',{idToken,sessionInfo:s.sessionInfo,code});
   if(r.localId!==v.firebaseUid||r.phoneNumber!==phone||r.isNewUser!==false||r.temporaryProof||
      typeof r.idToken!=='string'||!r.idToken||clock()>=s.expiresAt)
    throw fail(409,'Phone could not be linked to the original identity');
   await sql('finish',[...parameters,true]);
   return {schema:1,status:'phone_verified',phone:'••••'+phone.slice(-4),registrationCreated:false,merchantAccess:false};
  }catch(e){try{await sql('finish',[...parameters,false]);}catch{}throw e;}
 }
 async function status({idToken}){
  const v=await identity(idToken);
  const x=(await db.query('SELECT teyza_registration.pilot_phone_status($1,$2,$3,$4) AS response',
    [v.firebaseUid,v.providerId,v.providerSubject,v.email])).rows[0]?.response;
  if(x?.status!==200)throw fail(x?.status===403?403:503,'Phone status unavailable');
  if(x.verified===false&&x.last4===null)return {schema:1,status:'phone_required'};
  if(x.verified===true&&typeof x.last4==='string'&&/^\d{4}$/.test(x.last4))
   return {schema:1,status:'phone_verified',phone:'••••'+x.last4,registrationCreated:false,merchantAccess:false};
  throw fail(503,'Phone status unavailable');
 }
 return {send,confirm,status};
}
module.exports={createPilotPhone};
