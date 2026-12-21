'use strict';
// Existing public OAuth audiences only. No Firebase sessions, account creation,
// Google Cloud API keys or Apple client secrets. Keep provider identity separate
// from the password-backed Teyza owner session.
const crypto=require('node:crypto');
const GOOGLE='983479810697-mc6646ht8ip8e82n3gt3fq6euu2n0meq.apps.googleusercontent.com';
const APPLE='za.co.teyza.shopper';
const providers={
 google:{url:'https://www.googleapis.com/oauth2/v3/certs',aud:GOOGLE,issuers:['https://accounts.google.com','accounts.google.com']},
 apple:{url:'https://appleid.apple.com/auth/keys',aud:APPLE,issuers:['https://appleid.apple.com']},
};
const denied=()=>Object.assign(Error('Billing identity not verified'),{status:403});
const unavailable=()=>Object.assign(Error('Billing identity unavailable'),{status:503});
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const emailShape=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
function decode(s){
 if(!/^[A-Za-z0-9_-]+$/.test(s))throw denied();
 const b=Buffer.from(s,'base64url');
 if(b.toString('base64url')!==s)throw denied();
 let x;try{x=JSON.parse(b.toString('utf8'));}catch{throw denied();}
 if(!x||typeof x!=='object'||Array.isArray(x))throw denied();return x;
}
async function keys(response){
 if(!response.ok||!response.body)throw unavailable();
 const reader=response.body.getReader();let total=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;
  if(total>128000){await reader.cancel();throw unavailable();}chunks.push(Buffer.from(value));}
  const {keys}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!Array.isArray(keys)||keys.length<1||keys.length>30)throw unavailable();return keys;
 }catch{throw unavailable();}finally{reader.releaseLock();}
}
function createSocialBillingVerifier({fetchImpl=globalThis.fetch,clock=Date.now}={}){
 const cache=new Map(),inflight=new Map(),last=new Map();
 async function keyFor(provider,kid){
  const now=clock(),config=providers[provider];let value=cache.get(provider);
  if(value&&value.until>now&&value.keys.has(kid))return value.keys.get(kid);
  if(inflight.has(provider)){await inflight.get(provider);}
  else if(now-(last.get(provider)??-Infinity)>=60000){
   last.set(provider,now);
   const work=(async()=>{
    let response;try{response=await fetchImpl(config.url,{redirect:'error',signal:AbortSignal.timeout(10000)});}catch{throw unavailable();}
    const mapped=new Map();
    for(const jwk of await keys(response)){
     if(jwk.kty!=='RSA'||typeof jwk.kid!=='string'||jwk.kid.length>128||jwk.use&&jwk.use!=='sig'||jwk.alg&&jwk.alg!=='RS256')continue;
     let key;try{key=crypto.createPublicKey({key:jwk,format:'jwk'});}catch{throw unavailable();}
     if(key.asymmetricKeyDetails.modulusLength<2048||mapped.has(jwk.kid))throw unavailable();
     mapped.set(jwk.kid,key);
    }
    if(!mapped.size)throw unavailable();
    const maxAge=/\bmax-age=(\d+)/i.exec(response.headers.get('cache-control')||'');
    const ttl=Math.min(3600,maxAge?Number(maxAge[1]):300);
    cache.set(provider,{keys:mapped,until:clock()+Math.max(0,ttl)*1000});
   })();
   inflight.set(provider,work);try{await work;}finally{inflight.delete(provider);}
  }
  value=cache.get(provider);
  if(!value||value.until<=clock())throw unavailable();
  if(!value.keys.has(kid))throw denied();return value.keys.get(kid);
 }
 return async({provider,idToken,nonce,issuedAt})=>{
  if(!Object.hasOwn(providers,provider)||typeof idToken!=='string'||idToken.length>12000||
     typeof nonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(nonce)||!Number.isSafeInteger(issuedAt))throw denied();
  const config=providers[provider],parts=idToken.split('.');
  if(parts.length!==3)throw denied();
  const h=decode(parts[0]),v=decode(parts[1]),now=Math.floor(clock()/1000);
  if(h.alg!=='RS256'||typeof h.kid!=='string'||!/^[A-Za-z0-9_.-]{1,128}$/.test(h.kid)||
     h.crit!==undefined||h.jku!==undefined||h.jwk!==undefined||h.x5u!==undefined||
     !config.issuers.includes(v.iss)||v.aud!==config.aud||typeof v.sub!=='string'||v.sub.length<1||v.sub.length>255||
     !Number.isSafeInteger(v.iat)||v.iat<issuedAt-60||v.iat>now+30||now-v.iat>300||
     !Number.isSafeInteger(v.exp)||v.exp<=now||v.exp<=v.iat||v.exp-v.iat>86400||
     (v.nbf!==undefined&&(!Number.isSafeInteger(v.nbf)||v.nbf>now+30))||
     typeof v.email!=='string'||v.email.length>254||!emailShape.test(v.email)||v.email!==v.email.trim())throw denied();
  const address=v.email.toLowerCase(),domain=address.split('@')[1];
  // For non-Gmail Google accounts, require an authoritative Workspace domain.
  // An externally hosted email can have changed owners since Google verified it.
  if(provider==='google'&&(v.email_verified!==true||!(domain==='gmail.com'||typeof v.hd==='string'&&v.hd.toLowerCase()===domain)))throw denied();
  // Paystack is an independent sender: don't assume Apple's private relay
  // will forward receipts. Explicitly offer manual verification instead.
  if(provider==='apple'&&(![true,'true'].includes(v.email_verified)||v.nonce!==digest(nonce)||
     [true,'true'].includes(v.is_private_email)||['privaterelay.appleid.com','private.icloud.com','private.appleid.com'].includes(domain)))throw denied();
  if(!/^[A-Za-z0-9_-]+$/.test(parts[2]))throw denied();
  const sig=Buffer.from(parts[2],'base64url');
  if(sig.toString('base64url')!==parts[2])throw denied();
  if(!crypto.verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),await keyFor(provider,h.kid),sig))throw denied();
  // The database enforces global one-time consumption of this signed proof.
  return {email:address,proofHash:digest('billing-social:'+idToken)};
 };
}
module.exports={createSocialBillingVerifier,GOOGLE,APPLE};
