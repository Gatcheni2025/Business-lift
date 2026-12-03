'use strict';
// Read-only business status projection for the direct invitation workspace.
// Return no private seller UID, contact, invite hash, raw claim or consultant.
const I=require('./nbc-registration-invite');
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
function invitationState(inv,now){
 if(!inv)return {state:'not_contacted',whatsappSent:false,emailSent:false};
 const sent=entry=>Number.isSafeInteger(entry?.sentAt)&&entry.sentAt>0&&entry.evidenceStatus==='staff_confirmed_unverified_delivery';
 const whatsappSent=sent(inv.directChannels?.whatsapp),emailSent=sent(inv.directChannels?.email);
 return {state:inv.state==='claimed'?'review':inv.expiresAt<=now?'review':'prepared',whatsappSent,emailSent};
}
async function lookup({db,tx,target,now}){
 const read=async path=>{const s=await tx.get(db.doc(path));return s.exists?s.data():null;};
 const id=I.identity(target.name,target.address,target.province);
 const lock=await read(I.ROOT+'/direct_'+id);
 const inv=typeof lock?.inviteId==='string'&&/^[a-f0-9]{64}$/.test(lock.inviteId)?await read(I.ROOT+'/'+lock.inviteId):null;
 if(lock&&(!inv||inv.source!=='direct_owner_invitation'||inv.identity!==id||inv.province!==target.province||!['issued','claimed'].includes(inv.state)))return {state:'review',whatsappSent:false,emailSent:false};
 const byName=await tx.get(db.collection('teyzaSellerAccounts').where('shopName','==',target.name).limit(11));
 const byPlace=target.placeId?await tx.get(db.collection('teyzaShopLocations').where('googleClaimPlaceId','==',target.placeId).limit(11)):null;
 const result=invitationState(inv,now);
 if(byName.docs.length>10||byPlace?.docs.length>10)return {...result,state:'review'};
 const ids=new Set([...byName.docs.map(x=>x.id),...(byPlace?.docs||[]).map(x=>x.id)]);
 if(inv?.state==='claimed'&&typeof inv.sellerUid==='string')ids.add(inv.sellerUid);
 const matched=[];
 for(const uid of ids){
  const [a,l,deleted]=await Promise.all([read('teyzaSellerAccounts/'+uid),read('teyzaShopLocations/'+uid),read('teyzaAccountDeletionRequests/'+uid)]);
  if(!a||a.uid!==uid||a.deletionPending===true||(deleted&&deleted.status!=='completed')||!l||l.ownerUid!==uid||l.address!==a.address||l.province!==target.province||typeof a.shopName!=='string'||!a.shopName.trim())continue;
  const exact=norm(a.shopName)===norm(target.name)&&norm(a.address)===norm(target.address);
  const approvedPlace=!!target.placeId&&l.googleClaimApproved===true&&l.googleClaimPlaceId===target.placeId;
  if(exact||approvedPlace)matched.push(a.shopName);
 }
 if(matched.length>1)return {...result,state:'review'};
 if(matched.length===1)return {...result,state:'onboarded',businessName:matched[0].slice(0,120)};
 return result;
}
module.exports={lookup,invitationState};
