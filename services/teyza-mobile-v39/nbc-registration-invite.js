'use strict';
// Opaque, server-only, one-time referral codes. Not approval, access or marketing consent.
const crypto=require('node:crypto'),D=require('./domain'),G=require('./acquisition-geography'),Pilot=require('./nbc-pilot-access');
const CONTROL='teyzaNbcControl/registrationInvitations',ROOT='teyzaNbcRegistrationInvites',PROSPECT='teyzaBusinessProspects',TTL=14*86400000;
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
const identity=(name,address,province)=>hash(JSON.stringify([name,address,province].map(norm)));
const read=async(db,tx,path)=>{const s=await tx.get(db.doc(path));return s.exists?s.data():null;};
const enabled=async(db,tx)=>(await read(db,tx,CONTROL))?.enabled===true;
// Commercial promotion is distinct from the legacy optional referral code.
// No ordinary referral implies a monetary offer. The real paid enhanced
// listing and approved artwork/terms must exist before this gate is enabled.
const OFFER=Object.freeze({campaign:'teyza-listing-12m-v1',planId:'enhanced_listing_monthly',monthlyCents:9900,months:12,valueCents:118800,currency:'ZAR',renewal:'explicit_opt_in_only'});
const STORE=Object.freeze({android:'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye',ios:'https://apps.apple.com/za/app/teyza/id6827037733'});
function offerTerms(control){
 const p=control?.listingOffer;
 if(control?.enabled!==true||p?.enabled!==true||p.catalogPublished!==true||p.termsPublished!==true||p.artworkApproved!==true||p.paidListingAvailable!==true)return null;
 if(Object.keys(OFFER).some(k=>p[k]!==OFFER[k])||typeof p.termsVersion!=='string'||!/^[A-Za-z0-9._-]{1,80}$/.test(p.termsVersion)||typeof p.artworkId!=='string'||!/^teyza-listing-offer-[a-z0-9-]{1,60}\.png$/.test(p.artworkId))return null;
 return {...OFFER,termsVersion:p.termsVersion,artworkId:p.artworkId};
}
function validOffer(p){
 return !!p&&Object.keys(OFFER).every(k=>p[k]===OFFER[k])&&typeof p.termsVersion==='string'&&/^[A-Za-z0-9._-]{1,80}$/.test(p.termsVersion)&&typeof p.artworkId==='string'&&/^teyza-listing-offer-[a-z0-9-]{1,60}\.png$/.test(p.artworkId);
}
function offerCaption({terms,code,businessName,consultantName}){
 if(!validOffer(terms)||typeof code!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(code))D.fail(422,'A valid business listing offer is required.');
 const name=String(businessName||'your business').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120);
 const consultant=String(consultantName||'Teyza Business Development Team').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120);
 return ['🎁 *R1,188 TEYZA BUSINESS LISTING OFFER*','Good day '+name+' team! Claim 12 months of enhanced business listing at no cost. Help customers in your community discover and contact your business.','*Your exclusive claim reference:* '+code,'Open Teyza, register or complete your new business registration, and enter your claim reference. The 12-month offer starts after business verification and approval. No payment or automatic renewal is required. Terms and eligibility apply.','If you have not installed Teyza yet, download it directly:','Android: '+STORE.android,'iPhone: '+STORE.ios,'Your Teyza consultant: '+consultant,'Reply STOP to opt out of promotional messages.'].join('\n\n');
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
async function prepareIssue({db,tx,auth,p,id,clock,getAuthUser}){
 if(!Pilot.adapted(auth)||p?.assignedTo!==auth.uid)D.fail(403,'Only the allocated approved NBC can prepare an invitation code.');
 const control=await read(db,tx,CONTROL);
 if(control?.enabled!==true)D.fail(503,'NBC registration invitation codes are not enabled.');
 const offer=offerTerms(control);
 if(control.listingOffer?.enabled===true&&!offer)D.fail(503,'The enhanced listing offer is not commercially ready.');
 if(!liveTarget(p))D.fail(409,'Use a reviewed, unregistered business that has not opted out.');
 const user=await getAuthUser(auth.uid),profile=await read(db,tx,Pilot.ROOT+'/'+auth.uid);
 if(!await Pilot.staffEligible(db,user,profile,tx)||!profile.provinces.includes(p.province))D.fail(403,'Your operational province allocation is not active.');
 const at=clock(),code=crypto.randomBytes(16).toString('base64url'),key=hash(code),prior=p.registrationInviteId;
 if(typeof prior==='string'&&/^[a-f0-9]{64}$/.test(prior)){
  const old=await read(db,tx,ROOT+'/'+prior);
  if(old?.state==='claimed')D.fail(409,'The owner already used this invitation. Ask Admin to review the registration.');
 }
 const ref=db.doc(ROOT+'/'+key);
 if((await tx.get(ref)).exists)D.fail(409,'Generate a fresh invitation code.');
 return {code,key,ref,record:{state:'issued',prospectId:id,consultantUid:auth.uid,identity:targetIdentity(p),issuedAt:at,expiresAt:at+TTL,...(offer?{listingOffer:offer}:{})},...(offer?{offerDraft:{terms:offer,caption:offerCaption({terms:offer,code,businessName:p.name,consultantName:profile.displayName||user.displayName}),artworkId:offer.artworkId}}:{})};
}
async function prepareClaim({db,tx,auth,data,account,location,clock,getAuthUser}){
 const code=data.nbcInviteCode;
 if(code===undefined||code==='')return null;
 if(typeof code!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(code.trim())||data.nbcReferralConfirmed!==true)bad();
 if(!await enabled(db,tx))bad();
 const key=hash(code.trim()),ref=db.doc(ROOT+'/'+key),inv=await read(db,tx,ROOT+'/'+key),at=clock();
 if(!inv||inv.state!=='issued'||!valid(inv.prospectId)||!valid(inv.consultantUid)||inv.consultantUid===auth.uid||!Number.isSafeInteger(inv.issuedAt)||inv.issuedAt>at||!Number.isSafeInteger(inv.expiresAt)||inv.expiresAt<=at)bad();
 const p=await read(db,tx,PROSPECT+'/'+inv.prospectId);
 if(!liveTarget(p)||p.registrationInviteId!==key||inv.identity!==targetIdentity(p)||inv.identity!==identity(account.shopName,location.address,location.province))bad();
 // A transfer does not overwrite the original invitation. Require an active
 // consultant at redemption; historical confirmed attribution survives transfers.
 let consultant;
 try{consultant=await getAuthUser(inv.consultantUid);}catch(e){if(e.code==='auth/user-not-found')bad();throw e;}
 const profile=await read(db,tx,Pilot.ROOT+'/'+inv.consultantUid);
 if(!await Pilot.staffEligible(db,consultant,profile,tx)||!profile.provinces.includes(p.province))bad();
 if(inv.listingOffer&&!validOffer(inv.listingOffer))bad();
 return {ref,key,patch:{state:'claimed',sellerUid:auth.uid,claimedAt:at,ownerConfirmed:true,...(inv.listingOffer?{listingOfferClaim:{status:'pending_verification',claimedAt:at}}:{})}};
}
async function verifiedClaim({db,tx,account,location,uid}){
 const key=account?.nbcRegistrationInviteId;
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!location)return null;
 const inv=await read(db,tx,ROOT+'/'+key);
 if(inv?.state!=='claimed'||inv.ownerConfirmed!==true||inv.sellerUid!==uid||!valid(inv.prospectId)||!valid(inv.consultantUid)||!Number.isSafeInteger(inv.claimedAt)||!Number.isSafeInteger(inv.issuedAt)||!Number.isSafeInteger(inv.expiresAt)||inv.claimedAt<inv.issuedAt||inv.claimedAt>=inv.expiresAt||inv.identity!==identity(account.shopName,account.address,location.province))return null;
 const stamp=account.createdAt instanceof Date?account.createdAt.getTime():typeof account.createdAt?.toMillis==='function'?account.createdAt.toMillis():account.createdAt;
 if(!Number.isSafeInteger(stamp)||stamp<inv.issuedAt||Math.abs(stamp-inv.claimedAt)>60000)return null;
 const promotion=validOffer(inv.listingOffer)&&inv.listingOfferClaim?.claimedAt===inv.claimedAt?inv.listingOfferClaim:null;
 const active=promotion?.status==='approved'&&Number.isSafeInteger(promotion.startsAt)&&promotion.startsAt>=inv.claimedAt&&promotion.endsAt===offerEnd(promotion.startsAt);
 return {prospectId:inv.prospectId,consultantUid:inv.consultantUid,confirmedAt:inv.claimedAt,source:'owner_registration_code',...(promotion?{listingOffer:{campaign:inv.listingOffer.campaign,valueCents:inv.listingOffer.valueCents,months:12,status:active?'approved':'pending_verification',...(active?{startsAt:promotion.startsAt,endsAt:promotion.endsAt}:{})}}:{})};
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
 return {ref:db.doc(ROOT+'/'+key),patch:{listingOfferClaim:{...inv.listingOfferClaim,status:'approved',startsAt:at,endsAt:offerEnd(at)}}};
}
module.exports={CONTROL,ROOT,TTL,OFFER,STORE,identity,offerTerms,offerCaption,offerEnd,prepareIssue,prepareClaim,verifiedClaim,prepareOfferApproval};
