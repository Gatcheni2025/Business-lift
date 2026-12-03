'use strict';
// Server-only, consultant-scoped handoff queue. Existing verification secret is
// domain-separated; no new secret binding, plaintext voucher or client DB access.
const crypto=require('node:crypto'),D=require('./domain'),I=require('./nbc-registration-invite');
const ID=/^intro_[a-f0-9]{64}$/,HASH=/^[a-f0-9]{64}$/;
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
function key(secret){
 const b=Buffer.from(secret||'','base64');
 if(b.length!==32)D.fail(503,'Secure voucher recovery is unavailable. Ask Admin to review configuration.');
 return crypto.createHmac('sha256',b).update('teyza-nbc-voucher-queue-v1').digest();
}
const aad=(uid,id,kind)=>Buffer.from(JSON.stringify(['teyza-nbc-voucher-queue-v1',uid,id,kind]));
function seal(secret,uid,id,kind,value){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(secret),iv);
 cipher.setAAD(aad(uid,id,kind));
 const bytes=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64url');
}
function open(secret,uid,id,kind,value){
 try{
  const b=Buffer.from(value||'','base64url');if(b.length<29||b.length>16384)throw Error('Invalid envelope');
  const d=crypto.createDecipheriv('aes-256-gcm',key(secret),b.subarray(0,12));
  d.setAAD(aad(uid,id,kind));d.setAuthTag(b.subarray(12,28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]).toString('utf8'));
 }catch(e){if(e.status===503)throw e;D.fail(409,'The original secure contact or voucher cannot be recovered. Ask Admin to review; do not issue a duplicate.');}
}
const path=(uid,id)=>'teyzaNbcConsultants/'+uid+'/listingIntroductionQueue/'+id;
const collection=uid=>'teyzaNbcConsultants/'+uid+'/listingIntroductionQueue';
const read=async(db,tx,path)=>{const s=await tx.get(db.doc(path));return s.exists?s.data():null;};
function eligible(record,scope,id){
 return ID.test(id||'')&&scope?.reviewedProvinceOnly===true&&record?.source==='direct_listing_introduction'&&record.consultantUid===scope.uid&&scope.provinces.includes(record.province)&&record.channel==='whatsapp'&&record.state==='sent'&&Number.isSafeInteger(record.sentAt)&&record.sentAt>0&&record.evidenceStatus==='staff_confirmed_unverified_delivery'&&record.optIn?.granted===true&&typeof record.optIn.evidence==='string'&&Number.isSafeInteger(record.recordedAt)&&I.introductionId(record.identity,record.channel)===id;
}
function contact(secret,record,uid,id){
 if(!record?.contactCipher)D.fail(409,'This introduction predates automatic contact recovery. Review the original confirmed contact before continuing.');
 const v=open(secret,uid,id,'contact',record.contactCipher),t=v?.target;
 if(!t||typeof t.name!=='string'||typeof t.address!=='string'||typeof t.area!=='string'||typeof t.category!=='string'||t.province!==record.province||I.identity(t.name,t.address,t.province)!==record.identity||typeof v.recipient!=='string'||!/^\+27\d{9}$/.test(v.recipient)||I.directContact('whatsapp',v.recipient)!==record.recipientHash)D.fail(409,'The saved introduction identity does not match its original recipient.');
 return v;
}
function attach(secret,record,uid,id,target,recipient){
 if(!ID.test(id)||record.consultantUid!==uid||record.channel!=='whatsapp'||I.identity(target.name,target.address,target.province)!==record.identity||I.directContact('whatsapp',recipient)!==record.recipientHash)D.fail(403,'Use the original independently confirmed introduction.');
 if(record.contactCipher){contact(secret,record,uid,id);return record;}
 const original={...target,name:record.reporting?.businessName||target.name,area:record.reporting?.area||target.area,category:record.reporting?.category||target.category};
 if(I.identity(original.name,original.address,original.province)!==record.identity)D.fail(409,'Original introduction identity requires review.');
 return {...record,contactCipher:seal(secret,uid,id,'contact',{target:original,recipient})};
}
function index(record,id){
 return {introductionId:id,province:record.province,recordedAt:record.recordedAt,sentAt:record.sentAt};
}
async function load({db,tx,scope,id,secret}){
 const record=await read(db,tx,I.ROOT+'/'+id),entry=await read(db,tx,path(scope.uid,id));
 if(!entry||entry.introductionId!==id||!eligible(record,scope,id)||entry.sentAt!==record.sentAt||entry.province!==record.province)D.fail(403,'Choose one of your own recorded WhatsApp introductions.');
 const saved=contact(secret,record,scope.uid,id);
 const lock=await read(db,tx,I.ROOT+'/direct_'+record.identity);
 const inv=HASH.test(lock?.inviteId||'')?await read(db,tx,I.ROOT+'/'+lock.inviteId):null;
 if(lock&&(!inv||inv.identity!==record.identity||inv.province!==record.province||inv.source!=='direct_owner_invitation'||inv.consultantUid!==scope.uid||!['issued','claimed'].includes(inv.state)))D.fail(409,'Existing voucher requires Admin review.');
 return {record,saved,inv,inviteKey:lock?.inviteId||null,ref:db.doc(I.ROOT+'/'+id)};
}
function state(x,now){
 const {record,inv}=x;
 if(inv?.state==='claimed')return inv.listingOfferClaim?.status==='approved'?'approved':'redeemed';
 if(inv?.state==='issued'){
  if(inv.expiresAt<=now)return 'expired';
  if(inv.directChannels?.whatsapp?.sentAt)return 'voucher_sent';
  return record.voucherCipher&&record.voucherKey===x.inviteKey?'voucher_issued':'review';
 }
 return record.expiresAt<=now?'expired':'awaiting_reply';
}
function project(x,id,now){
 const {record,saved,inv}=x,t=saved.target;
 return {id,businessName:t.name,address:t.address,province:t.province,area:t.area,category:t.category,recipient:saved.recipient,consultantName:record.sentByName||record.consultantName,sentAt:record.sentAt,recordedAt:record.recordedAt,state:state(x,now),issuedAt:inv?.issuedAt||null,expiresAt:inv?.expiresAt||record.expiresAt,claimedAt:inv?.claimedAt||null,voucherSentAt:inv?.directChannels?.whatsapp?.sentAt||null,creditStartsAt:inv?.listingOfferClaim?.startsAt||null,creditEndsAt:inv?.listingOfferClaim?.endsAt||null};
}
function retainVoucher(secret,record,uid,id,code,inviteKey){
 if(!/^[A-Za-z0-9_-]{22}$/.test(code)||digest(code)!==inviteKey)D.fail(409,'Invalid issued voucher identity.');
 return {...record,voucherKey:inviteKey,voucherCipher:seal(secret,uid,id,'voucher',{code,inviteKey})};
}
function recoverVoucher(secret,x,uid,id){
 if(state(x,0)!=='voucher_issued'||x.record.voucherKey!==x.inviteKey)D.fail(409,'This voucher is not available for copying.');
 const v=open(secret,uid,id,'voucher',x.record.voucherCipher);
 if(!/^[A-Za-z0-9_-]{22}$/.test(v?.code||'')||v.inviteKey!==x.inviteKey||digest(v.code)!==x.inviteKey)D.fail(409,'The original voucher cannot be recovered. Ask Admin to review.');
 return v.code;
}
module.exports={ID,path,collection,eligible,contact,attach,index,load,state,project,retainVoucher,recoverVoucher};
