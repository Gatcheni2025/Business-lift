'use strict';
// Read-only business status projection for the direct invitation workspace.
// No private seller UID, contact, invite hash or raw claim. Scoped staff names and timestamps are operational evidence.
const I=require('./nbc-registration-invite');
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
const stamp=v=>{const n=v instanceof Date?v.getTime():typeof v?.toMillis==='function'?v.toMillis():v;return Number.isSafeInteger(n)&&n>0?n:null;};
function invitationState(inv,now,viewer){
 if(!inv)return {state:'not_contacted',whatsappSent:false,emailSent:false};
 const wa=I.sentEvidence(inv,'whatsapp'),em=I.sentEvidence(inv,'email'),entry=inv.directChannels?.whatsapp;
 return {state:inv.state==='claimed'?'review':inv.expiresAt<=now?'review':'prepared',whatsappSent:!!wa,emailSent:!!em,whatsappSend:wa,emailSend:em,invitedAt:stamp(inv.issuedAt),invitedByName:typeof inv.consultantName==='string'?inv.consultantName.slice(0,120):'',canConfirmWhatsApp:!!viewer&&viewer.uid===inv.consultantUid&&viewer.manualSenderEnabled===true&&entry?.sender===viewer.manualSender&&!!entry?.preparedAt&&!entry.sentAt,reporting:inv.reporting||null};
}
async function lookup({db,tx,target,now,viewer=null}){
 const read=async path=>{const s=await tx.get(db.doc(path));return s.exists?s.data():null;};
 const id=I.identity(target.name,target.address,target.province);
 const lock=await read(I.ROOT+'/direct_'+id);
 const inv=typeof lock?.inviteId==='string'&&/^[a-f0-9]{64}$/.test(lock.inviteId)?await read(I.ROOT+'/'+lock.inviteId):null;
 if(lock&&(!inv||inv.source!=='direct_owner_invitation'||inv.identity!==id||inv.province!==target.province||!['issued','claimed'].includes(inv.state)))return {state:'review',whatsappSent:false,emailSent:false};
 const byName=await tx.get(db.collection('teyzaSellerAccounts').where('shopName','==',target.name).limit(11));
 const byPlace=target.placeId?await tx.get(db.collection('teyzaShopLocations').where('googleClaimPlaceId','==',target.placeId).limit(11)):null;
 const result=invitationState(inv,now,viewer);
 if(byName.docs.length>10||byPlace?.docs.length>10)return {...result,state:'review'};
 const ids=new Set([...byName.docs.map(x=>x.id),...(byPlace?.docs||[]).map(x=>x.id)]);
 if(inv?.state==='claimed'&&typeof inv.sellerUid==='string')ids.add(inv.sellerUid);
 const matched=[];
 for(const uid of ids){
  const [a,l,deleted]=await Promise.all([read('teyzaSellerAccounts/'+uid),read('teyzaShopLocations/'+uid),read('teyzaAccountDeletionRequests/'+uid)]);
  if(!a||a.uid!==uid||a.deletionPending===true||(deleted&&deleted.status!=='completed')||!l||l.ownerUid!==uid||l.address!==a.address||l.province!==target.province||typeof a.shopName!=='string'||!a.shopName.trim())continue;
  const exact=norm(a.shopName)===norm(target.name)&&norm(a.address)===norm(target.address);
  const approvedPlace=!!target.placeId&&l.googleClaimApproved===true&&l.googleClaimPlaceId===target.placeId;
  if(exact||approvedPlace)matched.push({businessName:a.shopName.slice(0,120),signupAt:stamp(a.createdAt),approvalStatus:typeof a.approvalStatus==='string'?a.approvalStatus.slice(0,40):'pending',claimAt:inv?.state==='claimed'&&inv.sellerUid===uid&&a.nbcRegistrationInviteId===lock?.inviteId?stamp(inv.claimedAt):null,registeredReporting:I.reporting({name:a.shopName,province:l.province,area:l.area||l.city,category:a.category,areaSource:'registered_location'},'')});
 }
 if(matched.length>1)return {...result,state:'review'};
 if(matched.length===1)return {...result,state:'onboarded',...matched[0]};
 return result;
}
module.exports={lookup,invitationState};
