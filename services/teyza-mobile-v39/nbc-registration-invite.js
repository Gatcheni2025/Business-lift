'use strict';
// Opaque, server-only, one-time referral codes. Not approval, access or marketing consent.
const crypto=require('node:crypto'),D=require('./domain'),G=require('./acquisition-geography'),Pilot=require('./nbc-pilot-access'),Credit=require('./listing-credit');
const CONTROL='teyzaNbcControl/registrationInvitations',ROOT='teyzaNbcRegistrationInvites',PROSPECT='teyzaBusinessProspects',TTL=14*86400000;
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
const identity=(name,address,province)=>hash(JSON.stringify([name,address,province].map(norm)));
const read=async(db,tx,path)=>{const s=await tx.get(db.doc(path));return s.exists?s.data():null;};
// The commercial gate remains independent of the narrow acceptance pilot.
// Commercial promotion is distinct from the legacy optional referral code.
// No ordinary referral implies a monetary offer. The real paid enhanced
// listing and approved artwork/terms must exist before this gate is enabled.
const OFFER=Object.freeze({campaign:'teyza-listing-12m-v1',planId:'enhanced_listing_monthly',monthlyCents:9900,months:12,valueCents:118800,currency:'ZAR',renewal:'explicit_opt_in_only'});
const MASTER_ARTWORK=Object.freeze({artworkId:'teyza-listing-offer-multibusiness.png',artworkSha256:'2cb3b0dc67e2a1f58129ea659ffe7df0de2a52e92d2b4e8e9886887890631260'});
const STORE=Object.freeze({android:'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye',ios:'https://apps.apple.com/za/app/teyza/id6827037733'});
function offerTerms(control){
 const p=control?.listingOffer;
 if(control?.enabled!==true||p?.enabled!==true||p.catalogPublished!==true||p.termsPublished!==true||p.artworkApproved!==true||p.paidListingAvailable!==true||p.claimLinkPublished!==true||p.claimClientAccepted!==true)return null;
 if(Object.keys(OFFER).some(k=>p[k]!==OFFER[k])||typeof p.termsVersion!=='string'||!/^[A-Za-z0-9._-]{1,80}$/.test(p.termsVersion)||p.artworkId!==MASTER_ARTWORK.artworkId||p.artworkSha256!==MASTER_ARTWORK.artworkSha256)return null;
 return {...OFFER,...MASTER_ARTWORK,termsVersion:p.termsVersion};
}
// A new artwork revision must not revoke a previously issued, valid claim.
const HISTORICAL_ARTWORK=Object.freeze({artworkId:'teyza-listing-offer-master.png',artworkSha256:'cad7aa79373e2c176bc4a48401bbdd226599f7b3c6df2ba03f0bf985c8eab753'});
function validOffer(p){
 return !!p&&Object.keys(OFFER).every(k=>p[k]===OFFER[k])&&typeof p.termsVersion==='string'&&/^[A-Za-z0-9._-]{1,80}$/.test(p.termsVersion)&&[MASTER_ARTWORK,HISTORICAL_ARTWORK].some(a=>p.artworkId===a.artworkId&&p.artworkSha256===a.artworkSha256);
}
const SHORT=Object.freeze({android:'https://teyza.co.za/a.html',ios:'https://teyza.co.za/i.html'});
const captionName=(v,fallback)=>String(v||fallback).replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120);
const INTRO_AREA_VERSION='area_v1',INTRO_LEGACY_VERSION='generic_v1';
function captionArea(v){
 const area=typeof v==='string'?v.replace(/[\u0000-\u001f\u007f*_~]/g,' ').replace(/\s+/g,' ').trim().slice(0,130):'';
 return /^(?:nearby|unknown|unspecified|your area|service area(?: — check coverage)?)$/i.test(area)?'':area;
}
function introductionCaption(businessName,shortLinks=true,area=''){
 const name=captionName(businessName,'your business'),stores=shortLinks?SHORT:STORE,locality=captionArea(area);
 const firstArea=locality||'your area',reach=locality?'in '+locality:'near you';
 return ['Hi '+name+',','We are reaching out because we help businesses connect with more clients in '+firstArea+'. By joining *Teyza*, you get the following benefits:','1. *Local Exposure:* List your business on the Teyza App and reach more customers '+reach+'.\n2. *Direct Sales & Contact:* Customers can buy directly from you through the app where selling is enabled, or contact you straight away.\n3. *Brand Showcase:* Highlight and promote your business brand.\n4. *Easy Growth:* Stay competitive, get discovered, and grow your business with ease.\n5. *Added Support:* Explore additional benefits such as future business finance opportunities where available.','We are currently giving away *R1,188 in free credit* to help you get started!','If you are interested, reply to this message to receive your exclusive voucher and enjoy 12 months of enhanced business listing after approval.','Download the Teyza App:','Android: '+stores.android,'iPhone: '+stores.ios,'Reply STOP to opt out of promotional messages.'].join('\n\n');
}
function offerCaption({terms,code,businessName,consultantName,shortLinks=false}){
 if(!validOffer(terms)||typeof code!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(code))D.fail(422,'A valid business listing offer is required.');
 const name=captionName(businessName,'your business'),consultant=captionName(consultantName,'Teyza Business Development Team'),stores=shortLinks?SHORT:STORE;
 return ['Hi '+name+',','Thank you for your interest in joining *Teyza*!','Here is your exclusive *R1,188 voucher*, giving your business 12 months of complimentary enhanced listing after successful verification and approval.','Your exclusive registration reference: Use ref *'+code+'* before your invitation expires.','Claim your free listing: '+Credit.LINK+code,'*Your benefits*','• Make your business easier for nearby customers to discover.\n• Display your business information, brand, products or services.\n• Help customers contact you directly and explore eligible Teyza business tools.\n• Receive onboarding support from your assigned Teyza consultant.','*How to claim your voucher*','1. Open your personalised claim link above and keep your exclusive reference.\n2. Download or update the Teyza App using the link below.\n3. Choose Business owner, sign in or sign up, and enter your exact business details.\n4. Complete the business verification steps, including shop photo, selfie and phone OTP. Use the business contact that received the invitation.\n5. Select the voucher option and enter your exclusive reference. Submit your business for approval.\n6. Once approved, your 12 months of complimentary enhanced listing begins.','Android: '+stores.android,'iPhone: '+stores.ios,'Your Teyza consultant: '+consultant,'No card payment or automatic renewal is required for this voucher. Terms and eligibility apply.','Welcome to Teyza!','Reply STOP to opt out of promotional messages.'].join('\n\n');
}
// Calendar-month calculation uses South African local dates, no 365-day
// assumption; leap-day starts end on the last valid day of the target month.
function offerEnd(at,months=OFFER.months){
 if(!Number.isSafeInteger(at)||at<=0||months!==12)D.fail(422,'Invalid listing offer start.');
 const local=new Date(at+7200000),year=local.getUTCFullYear()+1,month=local.getUTCMonth(),day=Math.min(local.getUTCDate(),new Date(Date.UTC(year,month+1,0)).getUTCDate());
 return Date.UTC(year,month,day,local.getUTCHours(),local.getUTCMinutes(),local.getUTCSeconds(),local.getUTCMilliseconds())-7200000;
}
const targetIdentity=p=>identity(p.name,p.address,G.projectedGeography(p).province);
const liveTarget=p=>!!p&&typeof p.name==='string'&&!!p.name.trim()&&typeof p.address==='string'&&!!p.address.trim()&&!p.sellerUid&&!p.optedOut&&!['not_interested','closed'].includes(p.stage)&&p.response!=='declined'&&Pilot.locationReviewed(p,G.projectedGeography(p).province);
function bad(){D.fail(422,'This invitation code is unavailable or does not match your business. Check it with your consultant, or remove the optional code and register normally.');}
async function prepareIssue({db,tx,auth,p,id,clock,getAuthUser,requireListingOffer=false}){
 if(!Pilot.adapted(auth)||p?.assignedTo!==auth.uid)D.fail(403,'Only the allocated approved NBC can prepare an invitation code.');
 const control=await read(db,tx,CONTROL);
 if(control?.enabled!==true)D.fail(503,'NBC registration invitation codes are not enabled.');
 const offer=offerTerms(control);
 if((requireListingOffer||control.listingOffer?.enabled===true)&&!offer)D.fail(503,'The enhanced listing offer is not commercially ready.');
 if(!liveTarget(p))D.fail(409,'Use a reviewed, unregistered business that has not opted out.');
 const user=await getAuthUser(auth.uid),profile=await read(db,tx,Pilot.ROOT+'/'+auth.uid);
 if(!await Pilot.staffEligible(db,user,profile,tx)||!profile.provinces.includes(p.province))D.fail(403,'Your operational province allocation is not active.');
 const at=clock(),code=crypto.randomBytes(16).toString('base64url'),key=hash(code),prior=p.registrationInviteId;
 if(typeof prior==='string'&&/^[a-f0-9]{64}$/.test(prior)){
  const old=await read(db,tx,ROOT+'/'+prior);
  if(old?.state==='claimed')D.fail(409,'The owner already used this invitation. Ask Admin to review the registration.');
  if(old?.whatsappHandoff)D.fail(409,'This offer was already prepared for WhatsApp. Preserve the original reference; ask Admin to review any uncertain send.');
 }
 const ref=db.doc(ROOT+'/'+key);
 if((await tx.get(ref)).exists)D.fail(409,'Generate a fresh invitation code.');
 return {code,key,ref,record:{state:'issued',prospectId:id,consultantUid:auth.uid,consultantName:String(profile.displayName||user.displayName||'Teyza Business Development Team').slice(0,120),identity:targetIdentity(p),issuedAt:at,expiresAt:at+TTL,...(offer?{listingOffer:offer}:{})},...(offer?{offerDraft:{terms:offer,caption:offerCaption({terms:offer,code,businessName:p.name,consultantName:profile.displayName||user.displayName}),artworkId:offer.artworkId}}:{})};
}
// Direct invitations do not create acquisition prospects or seller accounts.
const directLock=identityKey=>ROOT+'/direct_'+identityKey;
// The nationwide complimentary invitation programme is independent of paid
// enrollment. Neither this flag nor a voucher authorises billing. Legacy
// referrals and the original paid-commercial gate retain their old policy.
const COMPLIMENTARY_TERMS='listing-12m-complimentary-v1-20261204';
function complimentaryTerms(control,{issuing=true}={}){
 const p=control?.complimentaryListing;
 if(!p||(issuing?p.enabled!==true:typeof p.enabled!=='boolean')||p.termsVersion!==COMPLIMENTARY_TERMS||
  p.termsPublished!==true||p.artworkApproved!==true||p.claimLinkPublished!==true||p.shortLinksPublished!==true||
  !Number.isSafeInteger(p.startsAt)||p.startsAt<=0||!validOffer(p)||p.artworkId!==MASTER_ARTWORK.artworkId||p.artworkSha256!==MASTER_ARTWORK.artworkSha256)return null;
 return {...OFFER,...MASTER_ARTWORK,termsVersion:COMPLIMENTARY_TERMS};
}
const commercialDirectTerms=control=>control?.listingOffer?.directInvitationsEnabled===true&&control?.listingOffer?.shortLinksPublished===true?offerTerms(control):null;
const directTerms=control=>commercialDirectTerms(control)||complimentaryTerms(control);
const directReady=control=>Boolean(directTerms(control));
const directContact=(channel,value)=>hash(channel+':'+norm(value));
const PILOT_TERMS='listing-voucher-acceptance-pilot-v1-20261203',PILOT_MAX=48*3600000;
const pilotDigest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function acceptancePilot(control,at){
 const p=control?.acceptancePilot;
 // This is NOT evidence of a public paid plan or commercial acceptance.
 // The public gates stay closed throughout the separately authorised test.
 if(control?.enabled===true||control?.listingOffer?.enabled===true||p?.enabled!==true||p?.termsVersion!==PILOT_TERMS||
  !valid(p.id)||!valid(p.consultantUid)||!valid(p.ownerUid)||p.consultantUid===p.ownerUid||
  !G.provinces.includes(p.province)||!pilotDigest(p.identity)||!pilotDigest(p.recipientHash)||!['email','whatsapp'].includes(p.channel)||
  !Number.isSafeInteger(p.startsAt)||!Number.isSafeInteger(p.endsAt)||p.startsAt<=0||p.endsAt<=p.startsAt||p.endsAt-p.startsAt>PILOT_MAX||
  !Number.isSafeInteger(at)||at<p.startsAt||at>=p.endsAt||p.ownerConsented!==true||p.termsAccepted!==true)return null;
 return p;
}
// A distinct, bounded pre-registration acceptance exercise. Public campaign
// and payment flags remain closed. The original owner-bound pilot is unchanged.
// Only exact independently reviewed, consented recipients can be prepared.
// One WhatsApp business and one email business; no recipient Auth lookup at issue.
const OUTREACH_TERMS='listing-voucher-outreach-acceptance-v1-20261204';
function outreachPilots(control,at){
 const p=control?.outreachAcceptance;
 if(control?.enabled===true||['enabled','paidListingAvailable','claimClientAccepted','directInvitationsEnabled'].some(k=>control?.listingOffer?.[k]===true)||
  p?.enabled!==true||p.termsVersion!==OUTREACH_TERMS||!Number.isSafeInteger(at)||!Number.isSafeInteger(p.startsAt)||!Number.isSafeInteger(p.endsAt)||p.startsAt<=0||p.endsAt<=p.startsAt||p.endsAt-p.startsAt>PILOT_MAX||at<p.startsAt||at>=p.endsAt)return [];
 const entries=p.entries;
 if(!Array.isArray(entries)||entries.length<1||entries.length>2||entries.some(e=>!e||!valid(e.id)||!valid(e.consultantUid)||!G.provinces.includes(e.province)||!pilotDigest(e.identity)||!pilotDigest(e.recipientHash)||!['whatsapp','email'].includes(e.channel)||e.ownerConsented!==true||e.termsAccepted!==true||e.independentConfirmed!==true||Object.hasOwn(e,'ownerUid'))||
  new Set(entries.map(e=>e.id)).size!==entries.length||new Set(entries.map(e=>e.identity)).size!==entries.length||new Set(entries.map(e=>e.channel)).size!==entries.length)return [];
 // Never shadow or replace the original pilot's business, recipient or ID.
 const old=control?.acceptancePilot;
 if(old&&entries.some(e=>e.id===old.id||e.identity===old.identity||(e.channel===old.channel&&e.recipientHash===old.recipientHash)))return [];
 return entries.map(e=>({...e,ownerUid:null,termsVersion:OUTREACH_TERMS,startsAt:p.startsAt,endsAt:p.endsAt}));
}
function scopedPilot(p,scope){
 return !!p&&scope?.reviewedProvinceOnly===true&&scope.uid===p.consultantUid&&Array.isArray(scope.provinces)&&scope.provinces.includes(p.province);
}
function pilotReady(control,scope,at){
 return scopedPilot(acceptancePilot(control,at),scope)||outreachPilots(control,at).some(p=>scopedPilot(p,scope));
}
function matchingPilot(control,scope,at,channel,recipient,businessIdentity,province){
 const match=p=>scopedPilot(p,scope)&&p.identity===businessIdentity&&p.province===province&&p.channel===channel&&p.recipientHash===directContact(channel,recipient);
 return [acceptancePilot(control,at),...outreachPilots(control,at)].find(match)||null;
}
function pilotTerms(p){return {...OFFER,...MASTER_ARTWORK,termsVersion:p.termsVersion};}
function pilotClaimMatches(p,inv,auth,account,location){
 return !!p&&inv.acceptancePilotId===p.id&&inv.pilotOwnerUid===p.ownerUid&&auth.uid===p.ownerUid&&inv.consultantUid===p.consultantUid&&
  inv.identity===p.identity&&inv.province===p.province&&location.province===p.province&&identity(account.shopName,location.address,location.province)===p.identity&&
  inv.directChannels?.[p.channel]?.recipientHash===p.recipientHash&&inv.listingOffer?.termsVersion===PILOT_TERMS;
}
const reportText=(v,max)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
function reporting({name,province,area,category,areaSource},consultantName){
 return {businessName:reportText(name,120),province:G.provinces.includes(province)?province:'',area:reportText(area,130),category:reportText(category,50),areaSource:areaSource==='registered_location'?'registered_location':'staff_confirmed',consultantName:reportText(consultantName,120)};
}
function sentEvidence(inv,channel){
 const entry=inv?.directChannels?.[channel];
 return Number.isSafeInteger(entry?.sentAt)&&entry.sentAt>0&&entry.evidenceStatus==='staff_confirmed_unverified_delivery'?{sentAt:entry.sentAt,sentByName:reportText(entry.sentByName||inv.consultantName,120)}:null;
}
async function directContext({db,tx,auth,scope,channel,recipient,target,clock,getAuthUser}){
 if(!Pilot.adapted(auth)||!scope?.reviewedProvinceOnly||scope.uid!==auth.uid||!scope.provinces.includes(target.province))D.fail(403,'An approved NBC in this province is required.');
 const control=await read(db,tx,CONTROL);
 const at=clock(),businessIdentity=identity(target.name,target.address,target.province);
 const commercial=commercialDirectTerms(control);
 const complimentary=control?.complimentaryListing?.startsAt<=at?complimentaryTerms(control):null;
 // Existing restricted exercises keep their exact binding. Otherwise a
 // consented, unregistered business in any allocated province is eligible.
 const pilot=commercial?null:matchingPilot(control,scope,at,channel,recipient,businessIdentity,target.province);
 const terms=commercial||(pilot?pilotTerms(pilot):complimentary);
 if(!terms)D.fail(503,'Public invitations are not active. Only separately approved voucher acceptance businesses and recipients are eligible.');
 const user=await getAuthUser(auth.uid),profile=await read(db,tx,Pilot.ROOT+'/'+auth.uid);
 if(!await Pilot.staffEligible(db,user,profile,tx)||!profile.provinces.includes(target.province))D.fail(403,'Your operational province allocation is inactive.');
 return {at,businessIdentity,pilot,terms,user,profile};
}
const pilotNotice='RESTRICTED TEYZA VOUCHER ACCEPTANCE TEST — for the consenting participant only. Do not forward. No paid listing or automatic billing is activated.\n\n';
const introductionId=(businessIdentity,channel)=>'intro_'+hash(JSON.stringify([businessIdentity,channel]));
function introductionMatches(record,{auth,channel,recipient,sender,target}){
 return record?.source==='direct_listing_introduction'&&record.identity===identity(target.name,target.address,target.province)&&record.province===target.province&&record.consultantUid===auth.uid&&record.channel===channel&&record.recipientHash===directContact(channel,recipient)&&record.sender===sender;
}
function introductionConfirmation(r){
 return {recorded:true,alreadyRecorded:true,introductionId:introductionId(r.identity,r.channel),sentAt:r.sentAt,sentByName:r.sentByName,communicationPurpose:'listing_introduction'};
}
async function prepareIntroduction(args){
 const {at,businessIdentity,pilot,terms,user,profile}=await directContext(args);
 const {auth,channel,recipient,sender,target,note,db,tx}=args,id=introductionId(businessIdentity,channel),ref=db.doc(ROOT+'/'+id);
 const old=await read(db,tx,ref.path);
 if(old&&(!introductionMatches(old,args)||(old.acceptancePilotId||null)!==(pilot?.id||null)))D.fail(409,'An earlier introduction belongs to another NBC, contact or pilot. Ask Admin to review; do not send a duplicate.');
 if(old?.sentAt)return {ref,record:old,confirmation:introductionConfirmation(old),newPreparation:false};
 // Existing prepared messages must reproduce the original caption/hash.
 if(!old&&target.placeId&&!captionArea(target.area))D.fail(422,'Confirm the actual locality from the Google business address.');
 const version=old?(old.captionVersion||INTRO_LEGACY_VERSION):(captionArea(target.area)?INTRO_AREA_VERSION:INTRO_LEGACY_VERSION);
 if(![INTRO_AREA_VERSION,INTRO_LEGACY_VERSION].includes(version))D.fail(409,'Original introduction caption requires review.');
 const area=version===INTRO_AREA_VERSION?captionArea(old?old.reporting?.area:target.area):'';
 if(version===INTRO_AREA_VERSION&&!area)D.fail(409,'Confirm the actual business area.');
 const draft={purpose:'listing_introduction',introductionId:id,channel,recipient,sender,artworkId:terms.artworkId,artworkSha256:terms.artworkSha256,subject:'Teyza — R1,188 business listing offer',text:(pilot?pilotNotice:'')+introductionCaption(target.name,true,area)};
 const captionHash=hash(JSON.stringify([draft.subject,draft.text,draft.artworkId,draft.artworkSha256]));
 if(old&&(old.state!=='prepared'||old.expiresAt<=at||old.captionHash!==captionHash))D.fail(409,'The previous introduction expired or changed. Ask Admin to review before sending.');
 const consultantName=String(profile.displayName||user.displayName||'Teyza Business Development Team').slice(0,120);
 const record=old||{state:'prepared',source:'direct_listing_introduction',identity:businessIdentity,province:target.province,prospectId:'invite_'+businessIdentity,consultantUid:auth.uid,consultantName,channel,recipientHash:directContact(channel,recipient),sender,preparedAt:at,expiresAt:pilot?Math.min(at+TTL,pilot.endsAt):at+TTL,captionHash,captionVersion:version,artworkId:terms.artworkId,artworkSha256:terms.artworkSha256,acceptancePilotId:pilot?.id||null,reporting:reporting(target,consultantName),optIn:{granted:true,recordedAt:at,recordedBy:auth.uid,evidence:note}};
 return {ref,record,newPreparation:!old,draft:{...draft,captionHash,preparedAt:record.preparedAt,expiresAt:record.expiresAt}};
}
async function confirmIntroduction(args){
 const {db,tx,auth,scope,channel,target,data,clock}=args,at=clock(),id=introductionId(identity(target.name,target.address,target.province),channel);
 if(!Pilot.adapted(auth)||!scope?.reviewedProvinceOnly||scope.uid!==auth.uid||!scope.provinces.includes(target.province)||data.introductionId!==id)D.fail(403,'Use the original prepared introduction.');
 const ref=db.doc(ROOT+'/'+id),record=await read(db,tx,ref.path);
 if(!introductionMatches(record,args)||record.captionHash!==data.captionHash)D.fail(403,'Use your original prepared introduction, sender and confirmed recipient.');
 if(record.state==='sent'&&Number.isSafeInteger(record.sentAt))return {confirmation:introductionConfirmation(record),newSend:false};
 if(record.state!=='prepared'||data.sentConfirmed!==true||!Number.isSafeInteger(data.actualSentAt)||data.actualSentAt<record.preparedAt-60000||data.actualSentAt>at||data.actualSentAt>record.expiresAt||data.actualSentAt<at-7*86400000)D.fail(422,'Confirm the actual introduction send time.');
 if(channel==='whatsapp'&&(data.imageConfirmed!==true||data.artworkId!==record.artworkId))D.fail(422,'Confirm the approved introduction picture and caption were sent together.');
 if(channel==='email'&&(typeof data.sentReference!=='string'||!data.sentReference.trim()||data.sentReference.length>180))D.fail(422,'Enter the original Zoho Sent reference.');
 const person=await read(db,tx,Pilot.ROOT+'/'+auth.uid),sentByName=String(person?.displayName||record.consultantName||'Teyza consultant').slice(0,120);
 const next={...record,state:'sent',sentAt:data.actualSentAt,sentBy:auth.uid,sentByName,recordedAt:at,evidenceStatus:'staff_confirmed_unverified_delivery',...(channel==='email'?{sentReference:data.sentReference.trim()}:{imageConfirmed:true})};
 return {ref,record:next,newSend:true,confirmation:{...introductionConfirmation(next),alreadyRecorded:false}};
}
// A manually sent first introduction may have been sent before the NBC
// prepared a server draft. Record actual staff evidence, never fabricate
// provider delivery, pre-send preparation, consent timestamps or a voucher.
async function recordManualIntroduction(args){
 const {db,tx,auth,scope,channel,recipient,sender,target,note,data,clock,getAuthUser}=args,at=clock();
 if(channel!=='whatsapp'||!Pilot.adapted(auth)||scope?.reviewedProvinceOnly!==true||scope.uid!==auth.uid||!scope.provinces.includes(target.province))D.fail(403,'Use your allocated business and authorised WhatsApp account.');
 const businessIdentity=identity(target.name,target.address,target.province),id=introductionId(businessIdentity,channel),ref=db.doc(ROOT+'/'+id),old=await read(db,tx,ref.path);
 if(old&&!introductionMatches(old,args))D.fail(409,'Another contact or NBC already owns this introduction. Ask Admin to review.');
 if(old?.state==='sent'&&Number.isSafeInteger(old.sentAt))return {ref,record:old,confirmation:introductionConfirmation(old),newSend:false};
 const control=await read(db,tx,CONTROL),terms=complimentaryTerms(control);
 if(!terms||control.complimentaryListing.startsAt>at)D.fail(503,'Manual send recording requires the live complimentary campaign.');
 if(data.sentConfirmed!==true||data.imageConfirmed!==true||data.artworkId!==terms.artworkId||!Number.isSafeInteger(data.actualSentAt)||data.actualSentAt>at||data.actualSentAt<Math.max(control.complimentaryListing.startsAt,at-7*86400000))D.fail(422,'Confirm the actual send date/time and approved first introduction picture and caption.');
 if(old&&(old.state!=='prepared'||old.acceptancePilotId||old.expiresAt<=at||data.actualSentAt>old.expiresAt))D.fail(409,'Original introduction requires Admin review.');
 const user=await getAuthUser(auth.uid),profile=await read(db,tx,Pilot.ROOT+'/'+auth.uid);
 if(!await Pilot.staffEligible(db,user,profile,tx)||!profile.provinces.includes(target.province))D.fail(403,'Your operational province allocation is inactive.');
 const person=String(profile.displayName||user.displayName||'Teyza consultant').slice(0,120);
 // Recover the actual original caption, including legacy generic sends.
 const originalVersion=old?(old.captionVersion||INTRO_LEGACY_VERSION):null;
 const version=data.captionVersion??originalVersion??INTRO_LEGACY_VERSION;
 if(![INTRO_AREA_VERSION,INTRO_LEGACY_VERSION].includes(version)||originalVersion&&originalVersion!==version)D.fail(409,'Confirm the actual original caption version.');
 const area=version===INTRO_AREA_VERSION?captionArea(old?old.reporting?.area:target.area):'';
 if(version===INTRO_AREA_VERSION&&!area)D.fail(422,'Confirm the actual business area used in the original caption.');
 const captionHash=hash(JSON.stringify(['Teyza — R1,188 business listing offer',introductionCaption(target.name,true,area),terms.artworkId,terms.artworkSha256]));
 if(old&&old.captionHash!==captionHash)D.fail(409,'Original caption differs; ask Admin to review.');
 const record={...(old||{source:'direct_listing_introduction',identity:businessIdentity,province:target.province,prospectId:'invite_'+businessIdentity,consultantUid:auth.uid,consultantName:person,channel,recipientHash:directContact(channel,recipient),sender,expiresAt:data.actualSentAt+TTL,captionHash,captionVersion:version,artworkId:terms.artworkId,artworkSha256:terms.artworkSha256,acceptancePilotId:null,reporting:reporting(target,person),optIn:{granted:true,recordedAt:at,recordedBy:auth.uid,evidence:note}}),state:'sent',sentAt:data.actualSentAt,sentBy:auth.uid,sentByName:person,recordedAt:at,evidenceStatus:'staff_confirmed_unverified_delivery',imageConfirmed:true,manualRecovery:true,timestampBasis:'actual_send_time'};
 return {ref,record,newSend:true,confirmation:{...introductionConfirmation(record),alreadyRecorded:false}};
}
function ownerReplyEvidence(reply,at,uid){
 // Confirmation-only is constructed by the server for a selected sent
 // introduction. It records attestation time, not an invented reply time.
 if(reply?.confirmed===true&&reply.confirmationOnly===true)return {actualResponseAt:null,recordedAt:at,recordedBy:uid,note:'NBC confirmed a positive reply requesting the exclusive voucher.',evidenceStatus:'staff_confirmed_unverified_reply',timestampBasis:'confirmation_time'};
 if(reply?.confirmed!==true||!Number.isSafeInteger(reply.actualResponseAt)||reply.actualResponseAt<=0||reply.actualResponseAt>at||reply.actualResponseAt<at-14*86400000||typeof reply.note!=='string'||!reply.note.trim()||reply.note.length>300)D.fail(422,'Record the actual positive owner reply before preparing a voucher.');
 return {actualResponseAt:reply.actualResponseAt,recordedAt:at,recordedBy:uid,note:reply.note.trim(),evidenceStatus:'staff_confirmed_unverified_reply'};
}
async function prepareDirect({db,tx,auth,scope,channel,recipient,sender,target,note,ownerReply,code,clock,getAuthUser}){
 const {at,businessIdentity,pilot,terms,user,profile}=await directContext({db,tx,auth,scope,channel,recipient,target,clock,getAuthUser});
 const reply=ownerReplyEvidence(ownerReply,at,auth.uid);
 const lockRef=db.doc(directLock(businessIdentity));
 const lock=await read(db,tx,lockRef.path),prior=lock?.inviteId,old=prior?await read(db,tx,ROOT+'/'+prior):null;
 if(old?.state==='claimed')D.fail(409,'This business already claimed its listing offer.');
 if(old&&(old.acceptancePilotId||pilot)&&(!pilot||old.acceptancePilotId!==pilot.id||old.pilotOwnerUid!==pilot.ownerUid))D.fail(409,'The earlier voucher requires Admin review.');
 if(old&&old.expiresAt>at){
  if(old.consultantUid!==auth.uid||typeof code!=='string'||hash(code)!==prior)D.fail(409,'An invitation is already reserved. Use the original reference or ask Admin to review; do not send a duplicate.');
  if(old.identity!==businessIdentity||!validOffer(old.listingOffer)||Object.keys(terms).some(k=>terms[k]!==old.listingOffer[k]))D.fail(409,'The original invitation terms changed.');
 }else if(old&&Object.values(old.directChannels||{}).some(v=>v?.preparedAt))D.fail(409,'The earlier invitation expired. Ask Admin to review its delivery before issuing a replacement.');
 else if(code!==undefined&&code!=='')D.fail(409,'The original reference is no longer available.');
 const issuedCode=old&&old.expiresAt>at?code:crypto.randomBytes(16).toString('base64url'),key=hash(issuedCode),ref=db.doc(ROOT+'/'+key);
 const existing=old&&key===prior?old:null;
 if(!existing&&(await tx.get(ref)).exists)D.fail(409,'Retry invitation preparation.');
 const to=directContact(channel,recipient),previous=existing?.directChannels?.[channel];
 if(previous?.sentAt)D.fail(409,'This channel already has a recorded send.');
 if(previous&&(previous.recipientHash!==to||previous.sender!==sender))D.fail(409,'Contact or sender changed. Ask Admin to review the original invitation.');
 const intro=await read(db,tx,ROOT+'/'+introductionId(businessIdentity,channel));
 // A genuine owner request may have arrived independently of this workspace.
 // Never invent an introduction send for that case. If an introduction was
 // prepared here, it must be confirmed before the related voucher is issued.
 if(intro&&(!introductionMatches(intro,{auth,channel,recipient,sender,target})||(intro.acceptancePilotId||null)!==(pilot?.id||null)||intro.state!=='sent'||!Number.isSafeInteger(intro.sentAt)||(reply.actualResponseAt??reply.recordedAt)<intro.sentAt))D.fail(409,'Record the original introduction send and a subsequent positive owner reply before issuing this voucher.');
 const response={...reply,source:intro?'recorded_introduction':'independent_owner_request',...(intro?{introductionId:introductionId(businessIdentity,channel)}:{})};
 const consent=previous?{...previous,ownerReply:previous.ownerReply||response}:{recipientHash:to,sender,preparedAt:at,ownerReply:response,optIn:{granted:true,channel,recordedAt:at,recordedBy:auth.uid,evidence:note}};
 const consultantName=existing?.consultantName||String(profile.displayName||user.displayName||'Teyza Business Development Team').slice(0,120);
 const record=existing?{...existing,directChannels:{...existing.directChannels,[channel]:consent}}:{state:'issued',source:'direct_owner_invitation',prospectId:'invite_'+businessIdentity,consultantUid:auth.uid,consultantName,identity:businessIdentity,province:target.province,reporting:reporting(target,consultantName),issuedAt:at,expiresAt:pilot?Math.min(at+TTL,pilot.endsAt):at+TTL,listingOffer:terms,...(pilot?{acceptancePilotId:pilot.id,pilotOwnerUid:pilot.ownerUid}:{}),directChannels:{[channel]:consent}};
 return {ref,record,lockRef,key,newIssue:!existing,draft:{purpose:'listing_offer',channel,recipient,sender,code:issuedCode,expiresAt:record.expiresAt,artworkId:terms.artworkId,artworkSha256:terms.artworkSha256,subject:pilot?'Teyza — restricted voucher acceptance test':'Teyza — R1,188 complimentary business listing',...(pilot?{acceptancePilot:true}:{}),text:(pilot?pilotNotice:'')+offerCaption({terms,code:issuedCode,businessName:target.name,consultantName,shortLinks:true})}};
}
async function prepareClaim({db,tx,auth,data,account,location,clock,getAuthUser,verifiedSetup=null}){
 const supplied=data.nbcInviteCode;
 if(supplied===undefined||supplied==='')return null;
 const code=Credit.parseReference(supplied);
 if(!code||data.nbcReferralConfirmed!==true)bad();
 const control=await read(db,tx,CONTROL);
 const key=hash(code),ref=db.doc(ROOT+'/'+key),inv=await read(db,tx,ROOT+'/'+key),at=clock();
 if(!inv||inv.state!=='issued'||!valid(inv.prospectId)||!valid(inv.consultantUid)||inv.consultantUid===auth.uid||!Number.isSafeInteger(inv.issuedAt)||inv.issuedAt>at||!Number.isSafeInteger(inv.expiresAt)||inv.expiresAt<=at)bad();
 if(inv.listingOffer?.termsVersion===COMPLIMENTARY_TERMS){
  // Issuance can be paused without revoking previously issued references.
  // Claim only via normal verified setup; do not accept an existing approved
  // business, staff account, unconfirmed send or modified contact/identity.
  const free=complimentaryTerms(control,{issuing:false});
  if(!free||!verifiedSetup||inv.source!=='direct_owner_invitation'||inv.acceptancePilotId||inv.pilotOwnerUid||
   inv.issuedAt<control.complimentaryListing.startsAt||inv.expiresAt!==inv.issuedAt+TTL||Pilot.restricted(auth)||auth.teyzaAdmin===true||auth.teyzaSupportAgent===true||
   !Object.keys(free).every(k=>inv.listingOffer[k]===free[k]))bad();
 }else if(inv.listingOffer?.termsVersion===OUTREACH_TERMS){
  // The intended owner may create an account AFTER receiving the voucher.
  // The normal verified-setup caller checks SMS phone ownership, identity,
  // shop-front and location. The exact invitation identity/contact and single
  // business lock below still apply. Do not allow staff to claim test offers.
  const p=outreachPilots(control,at).find(v=>v.id===inv.acceptancePilotId);
  if(!verifiedSetup||!p||inv.source!=='direct_owner_invitation'||inv.pilotOwnerUid!==null||Pilot.restricted(auth)||auth.teyzaAdmin===true||auth.teyzaSupportAgent===true||
   inv.consultantUid!==p.consultantUid||inv.identity!==p.identity||inv.province!==p.province||location.province!==p.province||identity(account.shopName,location.address,location.province)!==p.identity||
   inv.directChannels?.[p.channel]?.recipientHash!==p.recipientHash||Object.keys(inv.directChannels||{}).length!==1||!sentEvidence(inv,p.channel))bad();
 }else if(inv.acceptancePilotId||inv.listingOffer?.termsVersion===PILOT_TERMS){
  if(!verifiedSetup||inv.source!=='direct_owner_invitation'||!pilotClaimMatches(acceptancePilot(control,at),inv,auth,account,location))bad();
 }else if(control?.enabled!==true)bad();
 let province;
 if(inv.source==='direct_owner_invitation'){
  const lock=await read(db,tx,directLock(inv.identity));
  if(lock?.inviteId!==key||inv.province!==location.province||inv.identity!==identity(account.shopName,location.address,location.province)||!validOffer(inv.listingOffer))bad();
  const channels=inv.directChannels||{},phone=String(account.phone||'').replace(/[\s().-]/g,'').replace(/^0(?=\d{9}$)/,'+27');
  const contactMatches=(channels.whatsapp?.optIn?.granted===true&&channels.whatsapp.recipientHash===directContact('whatsapp',phone))||(channels.email?.optIn?.granted===true&&auth.email_verified===true&&channels.email.recipientHash===directContact('email',account.ownerEmail));
  if(!contactMatches)bad();
  if(inv.listingOffer?.termsVersion===COMPLIMENTARY_TERMS){
   const sentMatch=(channels.whatsapp?.optIn?.granted===true&&channels.whatsapp.recipientHash===directContact('whatsapp',phone)&&!!sentEvidence(inv,'whatsapp'))||
    (channels.email?.optIn?.granted===true&&auth.email_verified===true&&channels.email.recipientHash===directContact('email',account.ownerEmail)&&!!sentEvidence(inv,'email'));
   if(!sentMatch)bad();
  }
  province=inv.province;
 }else{
  const p=await read(db,tx,PROSPECT+'/'+inv.prospectId);
  if(!liveTarget(p)||p.registrationInviteId!==key||inv.identity!==targetIdentity(p)||inv.identity!==identity(account.shopName,location.address,location.province))bad();province=p.province;
 }
 // A transfer does not overwrite the original invitation. Require an active
 // consultant at redemption; historical confirmed attribution survives transfers.
 let consultant;
 try{consultant=await getAuthUser(inv.consultantUid);}catch(e){if(e.code==='auth/user-not-found')bad();throw e;}
 const profile=await read(db,tx,Pilot.ROOT+'/'+inv.consultantUid);
 if(!await Pilot.staffEligible(db,consultant,profile,tx)||!profile.provinces.includes(province))bad();
 if(inv.listingOffer&&!validOffer(inv.listingOffer))bad();
 let signupAt=at,signupWhatsAppOptIn={granted:data.whatsappConsent===true,recordedAt:at,channel:'whatsapp',source:'seller_registration',consentVersion:'seller-approval-v1'};
 if(verifiedSetup){
  const stamp=account.createdAt instanceof Date?account.createdAt.getTime():typeof account.createdAt?.toMillis==='function'?account.createdAt.toMillis():account.createdAt;
  if(account.uid!==auth.uid||account.approvalStatus!=='pending'||account.nbcRegistrationInviteId||account.businessListingCredit||!Number.isSafeInteger(stamp)||stamp<inv.issuedAt||stamp>at||!validOffer(inv.listingOffer))bad();
  signupAt=stamp;const permission=verifiedSetup.signupWhatsAppOptIn;
  signupWhatsAppOptIn=permission?.channel==='whatsapp'&&permission?.source==='seller_registration'&&permission?.consentVersion==='seller-approval-v1'&&typeof permission.granted==='boolean'&&permission.recordedAt===stamp?permission:null;
 }
 const signupReporting=reporting({name:account.shopName,province,area:location.area||location.city,category:account.category,areaSource:'registered_location'},inv.consultantName);
 return {ref,key,consultantUid:inv.consultantUid,prospectId:inv.prospectId,signupReporting,...(inv.listingOffer?{credit:Credit.pending(auth.uid,key,at,{...account,address:location.address})}:{}),patch:{state:'claimed',sellerUid:auth.uid,claimedAt:at,ownerConfirmed:true,signupAt,signupWhatsAppOptIn,signupReporting,...(verifiedSetup?{claimStage:'verified_setup'}:{}),...(inv.listingOffer?{listingOfferClaim:{status:'pending_verification',claimedAt:at}}:{})}};
}
async function verifiedClaim({db,tx,account,location,uid}){
 const key=account?.nbcRegistrationInviteId;
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!location)return null;
 const inv=await read(db,tx,ROOT+'/'+key);
 if(inv?.state!=='claimed'||inv.ownerConfirmed!==true||inv.sellerUid!==uid||!valid(inv.prospectId)||!valid(inv.consultantUid)||!Number.isSafeInteger(inv.claimedAt)||!Number.isSafeInteger(inv.issuedAt)||!Number.isSafeInteger(inv.expiresAt)||inv.claimedAt<inv.issuedAt||inv.claimedAt>=inv.expiresAt||inv.identity!==identity(account.shopName,account.address,location.province))return null;
 const stamp=account.createdAt instanceof Date?account.createdAt.getTime():typeof account.createdAt?.toMillis==='function'?account.createdAt.toMillis():account.createdAt;
 if(!Number.isSafeInteger(stamp)||stamp<inv.issuedAt)return null;
 if(inv.claimStage==='verified_setup'){if(inv.signupAt!==stamp||stamp>inv.claimedAt)return null;}
 else if(Math.abs(stamp-inv.claimedAt)>60000)return null;
 const promotion=validOffer(inv.listingOffer)&&inv.listingOfferClaim?.claimedAt===inv.claimedAt?inv.listingOfferClaim:null;
 const active=promotion?.status==='approved'&&Number.isSafeInteger(promotion.startsAt)&&promotion.startsAt>=inv.claimedAt&&promotion.endsAt===offerEnd(promotion.startsAt);
 return {prospectId:inv.prospectId,consultantUid:inv.consultantUid,consultantName:reportText(inv.consultantName,120),issuedAt:inv.issuedAt,whatsappSend:sentEvidence(inv,'whatsapp'),emailSend:sentEvidence(inv,'email'),signupReporting:inv.signupReporting||null,confirmedAt:inv.claimedAt,signupAt:inv.signupAt??inv.claimedAt,signupWhatsAppOptIn:inv.signupWhatsAppOptIn??null,source:inv.source==='direct_owner_invitation'?'owner_contact_invitation':'owner_registration_code',...(promotion?{listingOffer:{campaign:inv.listingOffer.campaign,valueCents:inv.listingOffer.valueCents,months:12,status:active?'approved':'pending_verification',...(active?{startsAt:promotion.startsAt,endsAt:promotion.endsAt}:{})}}:{})};
}
// A verified claim's term starts only on actual approval. Re-review cannot
// extend a term. This private record is not a cash balance, subscription,
// marketing opt-in or paid-selling entitlement. Product fulfillment and
// paid enhanced listing availability are separate launch requirements.
async function prepareOfferApproval({db,tx,account,location,uid,at}){
 const key=account?.nbcRegistrationInviteId;
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!location||location.ownerUid!==uid||location.address!==account.address)return null;
 const c=await verifiedClaim({db,tx,account,location,uid});
 if(c?.listingOffer?.status!=='pending_verification'||!Number.isSafeInteger(at)||at<c.confirmedAt)return null;
 const inv=await read(db,tx,ROOT+'/'+key);
 if(inv?.listingOfferClaim?.status!=='pending_verification'||!validOffer(inv.listingOffer))return null;
 return {ref:db.doc(ROOT+'/'+key),credit:Credit.approved(uid,key,inv.claimedAt,at,account),patch:{listingOfferClaim:{...inv.listingOfferClaim,status:'approved',startsAt:at,endsAt:offerEnd(at)}}};
}
// Only the exact issuing NBC can hand off a current, consented, business-bound offer.
// Raw references and the personalised caption are never persisted in the handoff ledger.
async function prepareOfferHandoff({db,tx,auth,p,id,code,sender,at,confirm=false}){
 if(!Pilot.adapted(auth)||p.assignedTo!==auth.uid)D.fail(403,'Use the original NBC.');
 const validCode=typeof code==='string'&&/^[A-Za-z0-9_-]{22}$/.test(code);
 if(!validCode&&(!confirm||code!==undefined||typeof p.registrationInviteId!=='string'||!/^[a-f0-9]{64}$/.test(p.registrationInviteId)))D.fail(403,'Use the exact claim reference.');
 const key=validCode?hash(code):p.registrationInviteId,ref=db.doc(ROOT+'/'+key),inv=await read(db,tx,ROOT+'/'+key),current=offerTerms(await read(db,tx,CONTROL));
 if(!inv||p.registrationInviteId!==key||inv.prospectId!==id||inv.consultantUid!==auth.uid||inv.identity!==targetIdentity(p)||!validOffer(inv.listingOffer))D.fail(409,'The invitation no longer matches this business.');
 const old=inv.whatsappHandoff;
 if(old?.sentAt)D.fail(409,'This offer already has a recorded send.');
 if(!/^\+27\d{9}$/.test(sender)||!/^\+27\d{9}$/.test(p.phone||'')||sender===p.phone)D.fail(422,'Confirm the authorised company sender and business recipient.');
 if(confirm){
  if(!old||old.sender!==sender||old.recipientHash!==hash(p.phone)||old.artworkId!==inv.listingOffer.artworkId||old.artworkSha256!==inv.listingOffer.artworkSha256)D.fail(409,'Prepare the exact picture and caption before recording the actual send.');
 }else{
  if(inv.state!=='issued'||inv.expiresAt<=at||!liveTarget(p)||p.permissions?.whatsapp?.granted!==true||!current||Object.keys(current).some(k=>current[k]!==inv.listingOffer[k]))D.fail(409,'The current offer, business or owner WhatsApp opt-in is no longer eligible.');
  if(old&&(old.sender!==sender||old.recipientHash!==hash(p.phone)))D.fail(409,'The original handoff destination changed. Ask Admin to review.');
 }
 const caption=confirm?'':offerCaption({terms:inv.listingOffer,code,businessName:p.name,consultantName:inv.consultantName});
 const handoff=old||{preparedAt:at,preparedBy:auth.uid,sender,recipientHash:hash(p.phone),artworkId:inv.listingOffer.artworkId,artworkSha256:inv.listingOffer.artworkSha256,optIn:{granted:true,channel:'whatsapp',recordedAt:p.permissions.whatsapp.recordedAt??null,recordedBy:p.permissions.whatsapp.recordedBy??null}};
 return {ref,inv,handoff,draft:{purpose:'listing_offer',sender,recipient:p.phone,text:caption,artworkId:inv.listingOffer.artworkId}};
}
function tracking(inv){
 if(!inv||!validOffer(inv.listingOffer))return null;
 return {consultantUid:inv.consultantUid,consultantName:inv.consultantName??null,issuedAt:inv.issuedAt,expiresAt:inv.expiresAt,state:inv.state,signupAt:inv.signupAt??inv.claimedAt??null,signupWhatsAppOptIn:inv.signupWhatsAppOptIn??null,listingOfferClaim:inv.listingOfferClaim??null,whatsappHandoff:inv.whatsappHandoff?{preparedAt:inv.whatsappHandoff.preparedAt,sentAt:inv.whatsappHandoff.sentAt??null,sentBy:inv.whatsappHandoff.sentBy??null,sender:inv.whatsappHandoff.sender,artworkId:inv.whatsappHandoff.artworkId,optIn:inv.whatsappHandoff.optIn}:null};
}
module.exports={CONTROL,ROOT,TTL,OFFER,MASTER_ARTWORK,STORE,SHORT,PILOT_TERMS,PILOT_MAX,OUTREACH_TERMS,COMPLIMENTARY_TERMS,complimentaryTerms,acceptancePilot,outreachPilots,pilotReady,directReady,directContact,reporting,sentEvidence,prepareIntroduction,confirmIntroduction,recordManualIntroduction,introductionId,prepareDirect,introductionCaption,identity,offerTerms,offerCaption,offerEnd,prepareIssue,prepareClaim,verifiedClaim,prepareOfferApproval,prepareOfferHandoff,tracking};
