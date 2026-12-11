'use strict';
// Compatibility verifier for the existing mobile/web Firebase social sign-in.
// No Functions, Firestore, Google Places, OTP sending or billing calls.
// Only the fixed project is accepted. Browser claims and email alone cannot
// create/link an owner, and verification grants no staff or business roles.
const crypto=require('node:crypto');
const PROJECT='business-lift-3c19c';
const ISSUER='https://securetoken.google.com/'+PROJECT;
const CERT_URL='https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const providers=Object.freeze({'google.com':'google','apple.com':'apple','facebook.com':'facebook'});
const fail=(status,message)=>Object.assign(new Error(message),{status});
const deny=()=>fail(401,'Sign in again with your original verified account.');
const unavailable=()=>fail(503,'The sign-in service could not be verified. Please retry.');
const safeId=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
function decode(part){
 if(!/^[A-Za-z0-9_-]+$/.test(part))throw deny();
 const buf=Buffer.from(part,'base64url');
 if(buf.toString('base64url')!==part)throw deny();
 try{const x=JSON.parse(buf.toString('utf8'));if(!x||typeof x!=='object'||Array.isArray(x))throw Error();return x;}catch(_){throw deny();}
}
async function boundedJson(response,limit){
 if(!response.body)throw unavailable();
 const reader=response.body.getReader();let n=0;const chunks=[];
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   n+=value.length;if(n>limit){await reader.cancel();throw unavailable();}chunks.push(Buffer.from(value));}
  const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!result||typeof result!=='object'||Array.isArray(result))throw unavailable();
  return result;
 }catch(_){throw unavailable();}finally{reader.releaseLock();}
}
function createVerifier({apiKey,fetchImpl=globalThis.fetch,clock=Date.now,includeAccountCreatedAt=false}={}){
 if(typeof apiKey!=='string'||!/^AIza[A-Za-z0-9_-]{30,80}$/.test(apiKey))throw Error('Existing Teyza web authentication key required.');
 let cache=null,lastRefresh=-Infinity,inflight=null;
 async function request(url,init={}){
  try{return await fetchImpl(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});}
  catch(_){throw unavailable();}
 }
 async function refresh(){
  if(inflight)return inflight;
  if(clock()-lastRefresh<60000)throw unavailable();
  lastRefresh=clock();
  inflight=(async()=>{
   const response=await request(CERT_URL);
   if(!response.ok)throw unavailable();
   const keys=await boundedJson(response,128000);
   const maxAge=/\bmax-age=(\d+)/i.exec(response.headers.get('cache-control')||'');
   const seconds=maxAge?Math.min(3600,Number(maxAge[1])):0;
   if(seconds<=0||Object.keys(keys).length<1||Object.keys(keys).length>30)throw unavailable();
   const mapped=Object.create(null);
   for(const [kid,pem] of Object.entries(keys)){
    if(!safeId(kid)||typeof pem!=='string'||pem.length>16000)throw unavailable();
    try{
     const key=crypto.createPublicKey(pem);
     if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<2048)throw Error();
     mapped[kid]=key;
    }catch(_){throw unavailable();}
   }
   cache={keys:mapped,expires:clock()+seconds*1000};
  })();
  try{await inflight;}finally{inflight=null;}
 }
 async function keyFor(kid){
  if(!cache||cache.expires<=clock())await refresh();
  if(!Object.hasOwn(cache.keys,kid)){
   // Unknown-kid requests must not trigger unlimited provider fetches.
   if(clock()-lastRefresh>=60000)await refresh();
   if(!Object.hasOwn(cache.keys,kid))throw deny();
  }
  return cache.keys[kid];
 }
 return async function verify(token){
  if(typeof token!=='string'||token.length>12000)throw deny();
  const parts=token.split('.');if(parts.length!==3)throw deny();
  const header=decode(parts[0]),claims=decode(parts[1]);
  const now=Math.floor(clock()/1000);
  if(header.alg!=='RS256'||!safeId(header.kid)||header.crit!==undefined||header.jku!==undefined||header.jwk!==undefined||header.x5u!==undefined)throw deny();
  if(claims.iss!==ISSUER||claims.aud!==PROJECT||!safeId(claims.sub)||
     (claims.user_id!==undefined&&claims.user_id!==claims.sub)||
     !Number.isSafeInteger(claims.exp)||claims.exp<=now||
     !Number.isSafeInteger(claims.iat)||claims.iat>now+30||claims.exp<=claims.iat||claims.exp-claims.iat>3660||
     !Number.isSafeInteger(claims.auth_time)||claims.auth_time>now+30||claims.auth_time>claims.iat+30||claims.auth_time<=0||
     claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now+30)||
     claims.email_verified!==true||!email(claims.email)||claims.firebase?.tenant!==undefined)throw deny();
  const providerId=claims.firebase?.sign_in_provider;
  if(!Object.hasOwn(providers,providerId))throw deny();
  const identities=claims.firebase?.identities?.[providerId];
  if(!Array.isArray(identities)||identities.length!==1||!safeId(identities[0]))throw deny();
  if(!/^[A-Za-z0-9_-]+$/.test(parts[2]))throw deny();
  const signature=Buffer.from(parts[2],'base64url');
  if(signature.toString('base64url')!==parts[2])throw deny();
  const key=await keyFor(header.kid);
  if(!crypto.verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),key,signature))throw deny();
  // A current, authenticated account lookup additionally checks account
  // disabled/deleted state, linked identity, email and revocation boundary.
  // Never log the token, provider payload, API key, or account fields.
  const lookup=new URL('https://identitytoolkit.googleapis.com/v1/accounts:lookup');
  lookup.searchParams.set('key',apiKey);
  const response=await request(lookup.toString(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})});
  if(!response.ok){
   if(response.status===400||response.status===401||response.status===403)throw deny();
   throw unavailable();
  }
  const data=await boundedJson(response,256000);
  const u=Array.isArray(data.users)&&data.users.length===1?data.users[0]:null;
  if(!u||u.localId!==claims.sub||u.disabled===true||
     u.emailVerified!==true||!email(u.email)||u.email.toLowerCase()!==claims.email.toLowerCase()||
     u.tenantId!==undefined||typeof u.validSince!=='string'||!/^\d{1,12}$/.test(u.validSince)||
     Number(u.validSince)>claims.auth_time||
     !Array.isArray(u.providerUserInfo)||
     u.providerUserInfo.filter(p=>p?.providerId===providerId&&p.federatedId===identities[0]).length!==1)throw deny();
  return Object.freeze({firebaseUid:claims.sub,provider:providers[providerId],providerId,
   providerSubject:identities[0],email:u.email,emailVerified:true,authTime:claims.auth_time,
   // This is current linked-account metadata, NOT evidence of a newly entered OTP.
   linkedPhone:typeof u.phoneNumber==='string'?u.phoneNumber:null,
   ...(includeAccountCreatedAt?{accountCreatedAt:typeof u.createdAt==='string'&&/^\d{10,15}$/.test(u.createdAt)&&Number.isSafeInteger(Number(u.createdAt))?Number(u.createdAt):null}:{})});
 };
}
// Explicit, project-scoped provider namespace for the future identity import.
// Only a previously reconciled provider identity can resolve an owner here.
// Never link by email, create a duplicate on a failed lookup, or use staff
// credentials/role claims as an owner-registration grant.
async function resolveLinkedOwner(db,verified){
 if(!verified||!safeId(verified.firebaseUid)||!safeId(verified.providerSubject)||
    !Object.hasOwn(providers,verified.providerId)||providers[verified.providerId]!==verified.provider||
    verified.emailVerified!==true||!email(verified.email))throw deny();
 const issuer='firebase:'+PROJECT+':'+verified.providerId;
 const result=await db.query(
  "SELECT a.id::text AS id,a.email FROM teyza.identity_links l JOIN teyza.accounts a ON a.id=l.account_id WHERE l.issuer=$1 AND l.subject=$2 AND a.status='active' AND a.email_verified AND lower(btrim(a.email))=lower(btrim($3))",
  [issuer,verified.providerSubject,verified.email]);
 if(result.rows.length!==1)throw fail(409,'Your account needs to be matched to the Teyza registration database before continuing.');
 return Object.freeze({kind:'owner',ownerId:result.rows[0].id,provider:verified.provider,
  providerSubject:verified.providerSubject,identityIssuer:issuer,sessionVerified:true,disabled:false});
}
module.exports={PROJECT,ISSUER,CERT_URL,createVerifier,resolveLinkedOwner};
