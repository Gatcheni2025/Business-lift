'use strict';
// Banking data is sealed before database storage. Never return or log it.
// Provider writes and paid account validation require a separate accepted review service.
const {randomBytes,createCipheriv,createHmac}=require('node:crypto');
const fail=status=>Object.assign(Error('Secure seller banking unavailable'),{status});
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const bankCode=x=>typeof x==='string'&&/^[0-9]{3,12}$/.test(x);
function createSellerBankIntake({db,secret,key,enabled=false,fetchImpl=globalThis.fetch,scan,clock=Date.now}={}){
 if(!db||typeof db.query!=='function'||!Buffer.isBuffer(key)||key.length!==32||typeof scan!=='function'||typeof secret!=='string'||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw fail(503);
 async function query(name,args){return (await db.query('SELECT teyza_registration.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS response',args)).rows[0]?.response;}
 function ids(v){
  if(enabled!==true)throw fail(503);
  if(v?.emailVerified!==true||!['google.com','apple.com','facebook.com'].includes(v.providerId)||typeof v.firebaseUid!=='string'||!v.firebaseUid||typeof v.providerSubject!=='string'||!v.providerSubject||typeof v.email!=='string')throw fail(401);
  return [v.firebaseUid,v.providerId,v.providerSubject,v.email];
 }
 function result(r){
  if(r?.status!==200)throw fail([400,403,409].includes(r?.status)?r.status:503);
  if(!uuid(r.result?.registrationId))throw fail(503);
  return r.result;
 }
 async function status(v){const auth=ids(v);const r=result(await query('shopper_card_bank_status',auth));const policy=result(await query('seller_bank_policy',auth));if(policy.registrationId!==r.registrationId)throw fail(403);return {...r,policy:policy.policy,proofOfAccountRequired:true};}
 async function banks(v){
  ids(v);await status(v);
  const response=await fetchImpl('https://api.paystack.co/bank?currency=ZAR&enabled_for_verification=true',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+secret,Accept:'application/json'}});
  if(!response.ok)throw fail(503);
  const r=await response.json();if(r?.status!==true||!Array.isArray(r.data)||r.data.length>500)throw fail(503);
  return {banks:r.data.filter(b=>b.active===true&&b.currency==='ZAR'&&bankCode(b.code)&&typeof b.name==='string'&&b.name.length<=200).map(b=>({code:b.code,name:b.name}))};
 }
 const uploads=new Map(),MAX=245760,CHUNK=2700,TTL=300000;
 function clean(now){for(const [k,u] of uploads)if(!u.busy&&u.expires<=now){for(const b of u.parts)b.fill(0);uploads.delete(k);}}
 async function proofBegin(v,d){
  const auth=ids(v),now=clock();clean(now);
  if(!exact(d,['registrationId','requestId','size'])||!uuid(d.registrationId)||!uuid(d.requestId)||!Number.isInteger(d.size)||d.size<128||d.size>MAX)throw fail(400);
  const owner=await status(v);if(owner.registrationId!==d.registrationId||!['not_submitted','rejected','expired'].includes(owner.bankStatus))throw fail(409);
  const k=auth[0],old=uploads.get(k);
  if(old?.busy||(!old&&uploads.size>=8))throw fail(429);
  if(old)for(const b of old.parts)b.fill(0);
  uploads.set(k,{registrationId:d.registrationId,requestId:d.requestId,size:d.size,parts:[],received:0,expires:now+TTL,busy:false});
  return {state:'uploading'};
 }
 async function proofChunk(v,d){
  const auth=ids(v);clean(clock());const u=uploads.get(auth[0]);
  if(!exact(d,['requestId','index','base64'])||!u||u.busy||d.requestId!==u.requestId||
     !Number.isInteger(d.index)||d.index<0||typeof d.base64!=='string'||d.base64.length>3600||!/^[A-Za-z0-9+/]+={0,2}$/.test(d.base64))throw fail(400);
  const b=Buffer.from(d.base64,'base64');
  if(b.toString('base64')!==d.base64||b.length<1||b.length>CHUNK){b.fill(0);throw fail(400);}
  if(d.index<u.parts.length){const same=b.equals(u.parts[d.index]);b.fill(0);if(!same)throw fail(409);return {received:u.received};}
  if(d.index!==u.parts.length||b.length!==Math.min(CHUNK,u.size-u.received)){b.fill(0);throw fail(409);}
  u.parts.push(b);u.received+=b.length;return {received:u.received};
 }
 async function submit(v,d){
  const auth=ids(v);
  if(!exact(d,['registrationId','requestId','bankCode','accountNumber','accountHolder','accountType','consent','policyId','termsAccepted'])||
   !uuid(d.registrationId)||!uuid(d.requestId)||!uuid(d.policyId)||d.termsAccepted!==true||!bankCode(d.bankCode)||typeof d.accountNumber!=='string'||!/^[0-9]{5,20}$/.test(d.accountNumber)||
   typeof d.accountHolder!=='string'||d.accountHolder.trim().length<2||d.accountHolder.length>200||/\p{C}/u.test(d.accountHolder)||
   !['personal','business'].includes(d.accountType)||d.consent!==true)throw fail(400);
  const owner=await status(v);if(owner.registrationId!==d.registrationId)throw fail(403);if(owner.policy?.id!==d.policyId)throw fail(409);
  clean(clock());const u=uploads.get(auth[0]);
  if(!u||u.busy||u.registrationId!==d.registrationId||u.requestId!==d.requestId||u.received!==u.size)throw fail(409);
  const allowed=await banks(v);if(!allowed.banks.some(b=>b.code===d.bankCode))throw fail(400);
  if(uploads.get(auth[0])!==u||u.busy||u.expires<=clock())throw fail(409);
  const aad=Buffer.from('teyza-seller-bank-v1\0'+d.registrationId+'\0'+d.requestId);
  const plain=Buffer.from(JSON.stringify({bankCode:d.bankCode,accountNumber:d.accountNumber,accountHolder:d.accountHolder.trim(),accountType:d.accountType,consentVersion:'teyza-bank-intake-v2',policyId:d.policyId,termsAccepted:true}));
  u.busy=true;let proof,scanned,sealedProof;
  try{
   proof=Buffer.concat(u.parts,u.size);
   const mime=proof[0]===255&&proof[1]===216&&proof[2]===255?'image/jpeg':proof.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'image/png':null;
   if(!mime)throw fail(400);
   scanned=await scan(proof,mime);
   if(!Buffer.isBuffer(scanned)||scanned.length<128||scanned.length>MAX||scanned[0]!==255||scanned[1]!==216||scanned.at(-2)!==255||scanned.at(-1)!==217)throw fail(400);
   const proofAad=Buffer.from('teyza-bank-proof-v1\0'+d.registrationId+'\0'+d.requestId);
   const pn=randomBytes(12),pc=createCipheriv('aes-256-gcm',key,pn);pc.setAAD(proofAad);
   const proofBody=Buffer.concat([pc.update(scanned),pc.final()]);
   sealedProof=Buffer.concat([Buffer.from([1]),pn,pc.getAuthTag(),proofBody]);
   const proofHash=createHmac('sha256',key).update('proof-v1\0').update(proofAad).update(scanned).digest('hex');
   const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(aad);
   const body=Buffer.concat([cipher.update(plain),cipher.final()]);
   const sealed=Buffer.concat([Buffer.from([1]),nonce,cipher.getAuthTag(),body]);
   const fingerprint=createHmac('sha256',key).update('request-v1\0').update(aad).update(plain).digest('hex');
   return result(await query('seller_bank_submit_with_proof',[...auth,d.registrationId,d.requestId,d.bankCode,d.accountNumber.slice(-4),sealed,fingerprint,d.policyId,sealedProof,proofHash]));
  }finally{plain.fill(0);proof?.fill(0);scanned?.fill(0);sealedProof?.fill(0);for(const b of u.parts)b.fill(0);uploads.delete(auth[0]);}
 }
 return {status,banks,submit,proofBegin,proofChunk};
}
module.exports={createSellerBankIntake};
