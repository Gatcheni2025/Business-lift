'use strict';
const D=require('./domain'),catalogue=require('./catalogue'),Credit=require('./listing-credit');
const offers=require('./shop-services');
const normalizedPhone=value=>String(value||'').replace(/[\s()-]/g,'').replace(/^0(?=\d{9}$)/,'+27');
const held=shop=>Boolean(shop&&!['active','pending_review','pending_setup','awaiting_subscription'].includes(shop.status)&&
 !(shop.status==='suspended'&&['onboarding','owner_review','approval'].includes(shop.moderationSource)));
// Verified, approved shops can appear for free with no catalogue.
// New direct-channel R99 mandates provide a non-paid 7-day processing window.
// A separately evidenced provider acceptance can extend access for 30 days.
// Neither state means a bank debit was collected, and neither auto-renews.
function period(now) { return new Date(now+2*3600000).toISOString().slice(0,7); }
const TRIAL_MS=7*24*60*60*1000; // historical compatibility only
const trialActive=()=>false;
function entitled(uid,account,billing,now=Date.now()) {
 if(account?.listingPlan!=='basic'||billing?.ownerUid!==uid||billing.status!=='paid')return false;
 // An unlabelled, manual or sandbox record is not evidence of a live charge.
 // Legacy paid records need reconciliation before they can unlock sales.
 if(billing.paymentProvider!=='paystack'||billing.paymentEnvironment!=='live')return false;
 // Paystack membership is valid for one paid calendar month from charge.
 if(Number.isFinite(billing.paidUntil))return now<billing.paidUntil;
 // Historical manual invoices and mandates do not prove membership.
 // Only gateway-verified payments carry a server-computed paidUntil.
 return false;
}
function complimentary(uid,account,billing,now=Date.now()){
 return account?.uid===uid&&account.approvalStatus==='approved'&&
  billing?.ownerUid===uid&&billing.adminComplimentaryStatus==='active'&&
  typeof billing.adminComplimentaryReason==='string'&&billing.adminComplimentaryReason.length>=15&&
  typeof billing.adminComplimentaryBy==='string'&&billing.adminComplimentaryBy!==uid&&
  Number.isFinite(billing.adminComplimentaryUntil)&&now<billing.adminComplimentaryUntil;
}
function mandateAccess(uid,account,billing,now=Date.now()){
 return account?.uid===uid&&account.approvalStatus==='approved'&&
  billing?.ownerUid===uid&&billing.mandateAccessStatus==='active'&&
  ['processing_7d','provider_confirmed_30d'].includes(billing.mandateAccessKind)&&
  typeof billing.mandateAccessMandateId==='string'&&billing.mandateAccessMandateId.length>0&&
  Number.isFinite(billing.mandateAccessUntil)&&billing.mandateAccessUntil>now;
}
function eligible(uid,account,billing,now=Date.now()){
 return entitled(uid,account,billing,now)||complimentary(uid,account,billing,now)||
  mandateAccess(uid,account,billing,now);
}
function state(uid,account,setup={},verification,shop,billing=null,now=Date.now()){
 const registered=account?.uid===uid&&['spaza','retail','wholesale'].includes(account.category);
 const modern=setup.requiredVersion===2;
 const ready=registered&&(modern?Boolean(setup.completedAt)&&!setup.moderationBlocked&&
   ['active','pending_approval'].includes(setup.sellingStatus)&&
   Boolean(setup.verifiedPhone)&&setup.verifiedPhone===normalizedPhone(account.phone)&&
   setup.selfieSubmissionId===verification?.submissionId:shop?.sellerUid===uid);
 const reviewed=(!modern&&!verification)||(verification?.ownerUid===uid&&verification.status==='approved');
 const approved=registered&&account.approvalStatus==='approved'&&reviewed;
 const blocked=held(shop)||setup.moderationBlocked===true||account?.approvalStatus==='rejected';
 const hasListing=eligible(uid,account,billing,now);
 // Verified business discovery is free. Catalogue checkout is a separate entitlement.
 const live=Boolean(ready&&approved&&!blocked),canSell=Boolean(live&&hasListing);
 return {registered,ready,approved,hasListing,live,canSell,
   status:blocked?'suspended':!ready?'pending_setup':!approved?'pending_review':'active'};
}
function assertLive(uid,account,setup,verification,shop,billing=null,now=Date.now()){
 D.published(shop,uid);
 if(!state(uid,account,setup,verification,shop,billing,now).canSell)
   D.fail(409,'This shop needs verified approval and active R99 mandate-processing, provider-confirmed or verified membership access before accepting orders.');
 return shop;
}
const coordinates=(lat,lng)=>typeof lat==='number'&&Number.isFinite(lat)&&lat>=-90&&lat<=90&&
 typeof lng==='number'&&Number.isFinite(lng)&&lng>=-180&&lng<=180&&!(lat===0&&lng===0);
const sameAddress=(a,b)=>String(a||'').trim().toLowerCase()===String(b||'').trim().toLowerCase();
const locationMatches=(uid,account,location)=>location?.ownerUid===uid&&Boolean(location.consentAt)&&sameAddress(location.address,account?.address);
const freshCoordinates=(value,now)=>(value?.source!=='google_places'&&value?.coordinateSource!=='google_places')||
 (Number.isFinite(value.coordinatesExpireAt)&&value.coordinatesExpireAt>now);
function locationFor(uid,account,location,shop,now=Date.now()){
 if(locationMatches(uid,account,location)&&freshCoordinates(location,now)&&coordinates(location.latitude,location.longitude))
  return {latitude:location.latitude,longitude:location.longitude,area:location.area,city:location.city||'',address:account.address,
   ...(location.source==='google_places'?{coordinateSource:'google_places',coordinatesExpireAt:location.coordinatesExpireAt}:{})};
 if(!location&&freshCoordinates(shop,now)&&(!shop?.address||sameAddress(shop.address,account.address))&&coordinates(shop?.latitude,shop?.longitude))
  return {latitude:shop.latitude,longitude:shop.longitude,area:shop.area||account.address,city:shop.city||'',address:account.address,
   ...(shop.coordinateSource==='google_places'?{coordinateSource:'google_places',coordinatesExpireAt:shop.coordinatesExpireAt}:{})};
 return null;
}
function publicLocationFor(uid,account,location,shop,now=Date.now()){
 if(location?.source==='owner_submitted_gps'&&location.locationVerified!==true)return null;
 return locationFor(uid,account,location,shop,now);
}
function project(uid,{account,setup={},verification,shop,settings={},front,location,billing=null,drafts=[],photos=[],removedProductId=null,now=Date.now()}){
 if(shop&&shop.sellerUid!==uid)D.fail(409,'This shop listing needs Teyza support to restore it.');
 const result=state(uid,account,setup,verification,shop,billing,now);
 if(!result.registered||(!shop&&!setup.completedAt))return null;
 const next={...(shop||{}),sellerUid:uid,name:account.shopName,address:account.address||'',
  area:shop?.address&&sameAddress(shop.address,account.address)?shop.area||account.address:account.address||'',
  shopCategory:account.category,businessType:account.businessType||'',status:result.status,approvalStatus:result.approved?'approved':'pending',
  sponsored:false, // Only independently purchased R29 promotions are sponsored.
  sellingEnabled:result.canSell&&(setup.requiredVersion===2||shop?.sellingEnabled===true),
  identityVerified:result.approved,verificationStatus:result.approved?'approved':'pending_review',
  catalogueEnabled:shop?.catalogueEnabled===true,
  pickupEnabled:settings.pickupEnabled??shop?.pickupEnabled??true,
  deliveryEnabled:settings.deliveryEnabled??shop?.deliveryEnabled??false,
  deliveryFeeCents:settings.deliveryFeeCents??shop?.deliveryFeeCents??0,
  deliveryRadiusKm:settings.deliveryRadiusKm??shop?.deliveryRadiusKm??0,
  deliveryNotes:settings.deliveryNotes??shop?.deliveryNotes??'',
  services:{cashback:settings.cashback??shop?.services?.cashback??false,
   cardPayments:settings.cardPayments??shop?.services?.cardPayments??false,
   payAndCollect:settings.pickupEnabled??shop?.pickupEnabled??true,
   liveChat:settings.liveChatEnabled??shop?.services?.liveChat??true},
  ...(settings.hours?{hours:settings.hours}:{})};
 const credit=Credit.state(uid,account,now),paid=require('./enhanced-listing-paystack').paidState(uid,account,now),enhanced=credit?.active?credit:paid;
 delete next.enhancedListingUntil;delete next.businessListingIntroduction;
 if(result.live&&enhanced?.active){next.enhancedListingUntil=enhanced.endsAt;next.businessListingIntroduction=typeof account.businessListingIntroduction==='string'?account.businessListingIntroduction.slice(0,300):'';}
 Object.assign(next,offers.exposed(offers.effective(settings,shop)));
 const reviewed={...(shop?.reviewedProductPhotos||{})};
 for(const p of [...(shop?.products||[]),...(shop?.productHighlights||[])])
  if(p.customPhotoApproved===true&&typeof p.imageUrl==='string')reviewed[p.id]=p.imageUrl;
 if(Object.keys(reviewed).length)next.reviewedProductPhotos=reviewed;
 if(!shop||['onboarding','owner_review','approval'].includes(shop.moderationSource))next.moderationSource='approval';
 const pin=publicLocationFor(uid,account,location,shop,now);
 delete next.googlePlaceId;delete next.directoryPlaceId;
 if(result.approved&&locationMatches(uid,account,location)&&location.directoryClaimApproved===true&&/^ovt_[a-f0-9]{64}$/.test(location.directoryClaimPlaceId||''))next.directoryPlaceId=location.directoryClaimPlaceId;
 if(result.approved&&locationMatches(uid,account,location)&&location.googleClaimApproved===true&&typeof location.googleClaimPlaceId==='string')
  next.googlePlaceId=location.googleClaimPlaceId;
 delete next.latitude;delete next.longitude;delete next.city;delete next.coordinateSource;delete next.coordinatesExpireAt;
 if(locationMatches(uid,account,location)){next.area=location.area||next.area;next.city=location.city||'';}
 if(pin)Object.assign(next,pin);
 else if(!location&&(!shop?.address||sameAddress(shop.address,account.address))&&typeof shop?.city==='string')next.city=shop.city;
 if(front?.ownerUid===uid&&front.photoId)next.photoUrl=require('./shop-front').publicUrl(uid,front.photoId);
 Object.assign(next,catalogue.range(uid,next,drafts,{enabled:result.canSell,removedProductId,photos}));
 return next;
}
function publicRow(uid,shop,now=Date.now()){
 return {id:uid,sellerUid:uid,name:shop.name,area:shop.area||'',city:shop.city||'',address:shop.address||'',
  status:'active',approvalStatus:'approved',identityVerified:true,shopCategory:shop.shopCategory,businessType:shop.businessType||'',sponsored:shop.sponsored===true,googlePlaceId:shop.googlePlaceId||'',directoryPlaceId:shop.directoryPlaceId||'',
  ...(Number.isSafeInteger(shop.enhancedListingUntil)&&shop.enhancedListingUntil>now&&shop.approvalStatus==='approved'&&shop.status==='active'?{enhancedListingUntil:shop.enhancedListingUntil,businessListingIntroduction:typeof shop.businessListingIntroduction==='string'?shop.businessListingIntroduction.slice(0,300):''}:{}),
  photoUrl:shop.photoUrl||'',latitude:coordinates(shop.latitude,shop.longitude)?shop.latitude:null,
  longitude:coordinates(shop.latitude,shop.longitude)?shop.longitude:null,
  pickupEnabled:shop.pickupEnabled===true,deliveryEnabled:shop.deliveryEnabled===true,
  services:shop.services||{},...(shop.commerce?{commerce:shop.commerce}:{}),products:shop.shopCategory==='spaza'?shop.products||[]:[],
  productHighlights:shop.shopCategory==='spaza'?shop.productHighlights||[]:[],
  serviceHighlights:shop.shopCategory==='retail'?shop.serviceHighlights||[]:[],hours:shop.hours||[],
  deliveryFeeCents:shop.deliveryFeeCents||0,
  rating:shop.ratingSource==='teyza_completed_orders'?shop.rating:null,
  ratingCount:shop.ratingSource==='teyza_completed_orders'?shop.ratingCount:0,ratingSource:shop.ratingSource||''};
}
module.exports={state,assertLive,coordinates,locationFor,publicLocationFor,locationMatches,freshCoordinates,project,publicRow,held,period,entitled,eligible,complimentary,mandateAccess,trialActive,TRIAL_MS};
