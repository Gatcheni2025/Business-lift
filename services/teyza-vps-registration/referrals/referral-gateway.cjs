'use strict';
const {createHmac,createHash,randomBytes,createCipheriv,createDecipheriv}=require('node:crypto');
const ROUTE='/api/referrals/v1', MAX_IMAGE=3*1024*1024, MAX_BODY=4*1024*1024+4096;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const code=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const bounded=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const deny=status=>({status,body:{ok:false,error:status===409?'This referral or purchase is not eligible, or has already been recorded.':status===401?'Sign in again to continue.':status===429?'Please try again later.':'Referral service unavailable or request invalid.'}});
const hash=b=>createHash('sha256').update(b).digest('hex');
const derive=(key,label)=>createHmac('sha256',key).update('teyza-referrals-v1:'+label).digest();
function seal(key,uid,digest,jpeg){
 const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',derive(key,'evidence'),nonce);
 cipher.setAAD(Buffer.from(JSON.stringify([uid,digest])));
 const encrypted=Buffer.concat([cipher.update(jpeg),cipher.final()]);
 return Buffer.concat([nonce,cipher.getAuthTag(),encrypted]);
}
function unseal(key,uid,digest,bytes){
 const decipher=createDecipheriv('aes-256-gcm',derive(key,'evidence'),bytes.subarray(0,12));
 decipher.setAAD(Buffer.from(JSON.stringify([uid,digest])));
 decipher.setAuthTag(bytes.subarray(12,28));
 const jpeg=Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]);
 if(hash(jpeg)!==digest){jpeg.fill(0);throw Error('Evidence integrity failed');}return jpeg;
}
function createReferralGateway({db,verify,processImage,key,enabled=false,legacyAcquisitionEnabled=false,clock=Date.now}={}){
 if(typeof db?.query!=='function'||typeof verify!=='function'||typeof processImage!=='function'||!Buffer.isBuffer(key)||key.length!==32)throw Error('Referral prerequisites missing');
 let start=-Infinity,requests=0,inflight=0;const owners=new Map();
 async function query(identity,action,data,blob=null,digest=null){
  const fn=action.startsWith('challenge_')?'challenge_request':'request';
  const r=(await db.query('SELECT teyza_referrals.'+fn+'($1,$2,$3::timestamptz,$4,$5::jsonb,$6::bytea,$7) AS response',[...identity,action,JSON.stringify(data),blob,digest])).rows[0]?.response;
  if(r?.status!==200||!r.result)return deny([400,403,409,429].includes(r?.status)?r.status:503);
  return {status:200,body:{ok:true,...r.result}};
 }
 return async req=>{
  let admitted=false,raw=null,jpeg=null,bytes=null,sealed=null;
  try{
   if(req.method==='GET'&&req.url===ROUTE+'/health')return {status:200,body:{ok:true,schema:3,referralsEnabled:enabled===true,share10:enabled===true,continuingRewards:enabled===true,automaticPayouts:false}};
   if(req.method!=='POST'||req.url!==ROUTE)return deny(404);
   if(!enabled)return deny(503);
   const h=req.headers||{};
   if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||''))return deny(400);
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   const len=Number(h['content-length']);if(!Number.isSafeInteger(len)||len<1||len>MAX_BODY)return deny(400);
   const now=clock();if(now-start>=60000){start=now;requests=0;owners.clear();}
   if(++requests>120||inflight>=4)return deny(429);
   inflight++;admitted=true;
   const v=await verify(h.authorization.slice(7));
   if(!v||v.emailVerified!==true||!bounded(v.firebaseUid,1,128)||!bounded(v.email,3,254)||
      !['google.com','apple.com','facebook.com'].includes(v.providerId)||
      !Number.isSafeInteger(v.accountCreatedAt)||v.accountCreatedAt<1262304000000||v.accountCreatedAt>now+60000)return deny(401);
   const count=(owners.get(v.firebaseUid)||0)+1;owners.set(v.firebaseUid,count);if(count>20)return deny(429);
   const identity=[v.firebaseUid,createHmac('sha256',derive(key,'identity')).update(v.email.trim().toLowerCase()).digest('hex'),new Date(v.accountCreatedAt).toISOString()];
   raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let b;try{b=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!exact(b,['action','data']))return deny(400);
   const {action,data}=b;
   // Preserve historical claims, but do not enrol new R50 campaign participants.
   if(!legacyAcquisitionEnabled&&['share','join'].includes(action))return deny(409);
   if(action==='dashboard'&&exact(data,[]))return await query(identity,action,{});
   if(action==='share'&&exact(data,['eventId'])&&code(data.eventId))return await query(identity,action,data);
   if(action==='join'&&exact(data,['code'])&&code(data.code))return await query(identity,action,data);
   if(action==='reward_request'&&exact(data,['id','choice'])&&typeof data.id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(data.id)&&['cash','voucher'].includes(data.choice))return await query(identity,action,data);
   if(action==='challenge_dashboard'&&exact(data,[]))return await query(identity,action,{});
   if(action==='challenge_confirm'&&exact(data,['eventId','confirmed'])&&code(data.eventId)&&data.confirmed===true)return await query(identity,action,data);
   if(action==='challenge_join'&&exact(data,['code'])&&code(data.code))return await query(identity,action,data);
   if(action==='challenge_reward_request'&&exact(data,['choice'])&&['voucher','data','airtime','cash','wicode'].includes(data.choice))return await query(identity,action,data);
   if(action==='challenge_continuing_request'&&exact(data,['choice','eventId'])&&['data','airtime','cash','wicode'].includes(data.choice)&&code(data.eventId))return await query(identity,action,data);
   if(!['claim','challenge_claim'].includes(action)||!exact(data,['merchant','address','purchaseDate','kind','mime','image','consent'])||
    data.consent!==true||!bounded(data.merchant,2,180)||!bounded(data.address,3,300)||
    typeof data.purchaseDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(data.purchaseDate)||
    !['receipt','purchase_photo'].includes(data.kind)||!['image/jpeg','image/png'].includes(data.mime)||
    typeof data.image!=='string'||data.image.length>4*Math.ceil(MAX_IMAGE/3)||data.image.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(data.image))return deny(400);
   // Check eligibility before scanning and storing a private image.
   const ready=await query(identity,action+'_ready',{});if(ready.status!==200)return ready;
   bytes=Buffer.from(data.image,'base64');if(!bytes.length||bytes.length>MAX_IMAGE||bytes.toString('base64')!==data.image)return deny(400);
   jpeg=await processImage(bytes,data.mime);
   if(!Buffer.isBuffer(jpeg)||jpeg.length<5||jpeg.length>4*1024*1024||jpeg[0]!==255||jpeg[1]!==216||jpeg[2]!==255||jpeg.at(-2)!==255||jpeg.at(-1)!==217)return deny(503);
   const digest=hash(jpeg);sealed=seal(key,v.firebaseUid,digest,jpeg);
   return await query(identity,action,{merchant:data.merchant,address:data.address,purchaseDate:data.purchaseDate,kind:data.kind},sealed,digest);
  }catch(e){return deny([400,401,403,409,429,503].includes(e?.status)?e.status:503);}
  finally{raw?.fill(0);bytes?.fill(0);jpeg?.fill(0);sealed?.fill(0);if(admitted)inflight--;}
 };
}
module.exports={createReferralGateway,seal,unseal,MAX_BODY,ROUTE};
