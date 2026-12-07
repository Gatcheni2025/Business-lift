'use strict';
const crypto=require('node:crypto');
const {createRealAdmin}=require('./real-evidence-admin.cjs');
const NOTICE='real-evidence-pilot-v1';
const fail=status=>Object.assign(Error('Private verification unavailable'),{status});
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const text=(v,n)=>typeof v==='string'&&v.length<=n&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v);
const hash=v=>crypto.createHash('sha256').update(v).digest();
function createAttestation({db,verify,allowedUidHash,enabled=false,publicAdmission=false}){
 if(!db||typeof verify!=='function'||(publicAdmission===true?allowedUidHash!==undefined:publicAdmission!==false||!/^[a-f0-9]{64}$/.test(allowedUidHash||'')))throw Error('Private declaration dependencies required');
 return async(action,idToken,input)=>{
  if(!enabled)throw fail(404);
  const v=await verify(idToken);
  if(typeof v?.firebaseUid!=='string'||v.emailVerified!==true||!['google.com','apple.com','facebook.com'].includes(v.providerId)||!text(v.providerSubject,128)||!text(v.email,254)||(publicAdmission!==true&&!crypto.timingSafeEqual(hash(v.firebaseUid),Buffer.from(allowedUidHash,'hex'))))throw fail(403);
  const ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email];
  let query,args;
  if(action==='status'&&exact(input,[])){
   query='SELECT teyza_registration.real_attestation_status($1,$2,$3,$4) AS response';args=ids;
  }else if(action==='save'&&exact(input,['details','noticeVersion','genuine','consent'])){
   const d=input.details,keys=['name','category','businessType','province','legalType','companyName','registrationNumber'];
   if(input.noticeVersion!==NOTICE||input.genuine!==true||input.consent!==true||!exact(d,keys)||
    keys.some((k,i)=>!text(d[k],[120,20,80,60,20,160,50][i]))||d.name.length<2)throw fail(400);
   query='SELECT teyza_registration.real_attestation_save($1,$2,$3,$4,$5::uuid,$6::jsonb,$7,$8,$9) AS response';args=[...ids,crypto.randomUUID(),JSON.stringify(d),NOTICE,true,true];
  }else if(action==='withdraw'&&exact(input,['confirm'])&&input.confirm===true){
   query='SELECT teyza_registration.real_capture_withdraw($1,$2,$3,$4,$5) AS response';args=[...ids,true];
  }else throw fail(400);
  if(publicAdmission===true)query=query.replace('teyza_registration.real_','teyza_registration.public_real_');
  const r=(await db.query(query,args)).rows[0]?.response;
  if(r?.status!==200||r.result?.businessApproved!==false)throw fail([400,403,409].includes(r?.status)?r.status:503);
  return r.result;
 };
}
function createAdminBridge({db,keyForVersion,enabled=false,membershipReady=false,finalReview=null}){
 const admin=createRealAdmin({db,keyForVersion});
 return async(id,token,action,input)=>{
  if(!enabled)throw fail(404);
  if(id?.role!=='admin'||id.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403);
  const digest=hash(token);
  if(['final-list','final-decide'].includes(action)){if(typeof finalReview!=='function')throw fail(404);return finalReview(id,token,action==='final-list'?'list':'decide',input);}
  if(action==='membership-status'){
   if(membershipReady!==true)throw fail(404);
   if(!exact(input,['id'])||typeof input.id!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(input.id))throw fail(400);
   const r=(await db.query('SELECT teyza_registration.public_membership_admin_status($1,$2::uuid) AS response',[digest,input.id])).rows[0]?.response;
   if(r?.status!==200||r.result?.businessApproved!==false||r.result?.membershipActive!==false||r.result?.paymentsEnabled!==false)throw fail([403,409].includes(r?.status)?r.status:503);
   return r.result;
  }
  if(action==='attestations'){
   if(!exact(input,[]))throw fail(400);
   const r=(await db.query('SELECT teyza_registration.real_attestation_queue($1) AS response',[digest])).rows[0]?.response;
   if(r?.status!==200||r.result?.businessApprovalEnabled!==false||!Array.isArray(r.result.items)||r.result.items.length>50)throw fail(r?.status===403?403:503);
   return r.result;
  }
  return admin(digest,action,input);
 };
}
module.exports={NOTICE,createAttestation,createAdminBridge};
