'use strict';
// Read-only historical match policy. Never changes a legacy Paystack plan,
// subscription, entitlement, identity or source document. A negative match
// is not authoritative until both source and live payment inventory are
// independently accepted. Use only a verified private snapshot (loadFinal).
const {FIELDS}=require('./export-legacy-business-history.cjs');
const PROJECT='business-lift-3c19c';
const PROVIDERS=new Set(['google.com','apple.com','facebook.com']);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())?v.trim().toLowerCase():null;
const sub=v=>typeof v==='string'&&/^SUB_[A-Za-z0-9_-]{4,128}$/.test(v);
const field=(d,k)=>d.fields?.[k]?.stringValue;
function need(ok){if(!ok)throw Error('Historical registration coverage not accepted');}
function createLegacyHistoryChecker({snapshot,legacySubscribers=[],sourceCoverageAccepted=false,sourceFreezeAccepted=false,paymentInventoryAccepted=false}={}){
 need(snapshot?.schema===1&&snapshot.project===PROJECT&&snapshot.collections&&snapshot.counts&&Array.isArray(snapshot.users)&&Array.isArray(snapshot.missingAuthIds)&&Array.isArray(legacySubscribers));
 const owners=new Set(),emails=new Set(),subjects=new Set(),places=new Set(),expectedSubscriptions=new Set(),actualSubscriptions=new Set();
 const addEmail=v=>{const e=email(v);if(e)emails.add(e);};
 for(const uid of snapshot.missingAuthIds){need(id(uid));owners.add(uid);}
 for(const u of snapshot.users){
  need(id(u?.localId)&&Array.isArray(u.providerUserInfo));owners.add(u.localId);addEmail(u.email);
  for(const p of u.providerUserInfo){if(PROVIDERS.has(p?.providerId)&&id(p.rawId))subjects.add(p.providerId+':'+p.rawId);}
 }
 need(owners.size===snapshot.ownerCount&&snapshot.users.length===snapshot.authMatchedCount&&owners.size===snapshot.users.length+snapshot.missingAuthIds.length);
 const keyed=new Set(['teyzaSellerAccounts','teyzaSellerOnboarding','teyzaShopClaims','teyzaShopLocations','teyzaPublicShops','teyzaBilling','teyzaEnhancedListingBilling','teyzaAccountDeletionRequests','teyzaSellerMandates']);
 for(const name of Object.keys(FIELDS)){
  const list=snapshot.collections[name],prefix='projects/'+PROJECT+'/databases/(default)/documents/'+name+'/';
  need(Array.isArray(list)&&list.length===snapshot.counts[name]&&list.length<=25000);
  for(const d of list){
   need(typeof d?.name==='string'&&d.name.startsWith(prefix)&&id(d.name.slice(prefix.length)));
   for(const v of [field(d,'uid'),field(d,'ownerUid'),field(d,'sellerUid'),keyed.has(name)?d.name.slice(prefix.length):null])if(v){need(id(v));owners.add(v);}
   addEmail(field(d,'ownerEmail'));addEmail(field(d,'email'));
   for(const v of [field(d,'placeId'),field(d,'googlePlaceId')])if(typeof v==='string'&&v.length>0&&v.length<=512)places.add(v);
   if(name==='teyzaBilling'){const code=field(d,'paystackSubscriptionCode');if(code){need(sub(code));expectedSubscriptions.add(code);}}
  }
 }
 for(const row of legacySubscribers){
  // Inventory is private, merchant-verified and plan-scoped; even a
  // cancelled legacy subscription is routed to independent account review.
  need(sub(row?.subscriptionCode)&&email(row.email)&&!actualSubscriptions.has(row.subscriptionCode));
  actualSubscriptions.add(row.subscriptionCode);addEmail(row.email);
 }
 const complete=sourceCoverageAccepted===true&&sourceFreezeAccepted===true&&paymentInventoryAccepted===true&&[...expectedSubscriptions].every(c=>actualSubscriptions.has(c));
 return async function checkHistoricalRegistration(v){
  if(!id(v?.firebaseUid)||!PROVIDERS.has(v.providerId)||!id(v.providerSubject)||!email(v.email))return {complete:false,hasRegistration:false,identityConflict:true};
  const ownerMatch=owners.has(v.firebaseUid);
  const otherMatch=emails.has(email(v.email))||subjects.has(v.providerId+':'+v.providerSubject)||(typeof v.placeId==='string'&&places.has(v.placeId));
  return {complete,hasRegistration:ownerMatch||otherMatch,identityConflict:!ownerMatch&&otherMatch};
 };
}
module.exports={createLegacyHistoryChecker};
