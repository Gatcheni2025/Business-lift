'use strict';
// Local, private reconciliation. No customer activation, provider calls,
// source writes, payment enrollment, or upload of the legacy snapshot.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {loadCheckpoint,FIELDS}=require('./export-legacy-business-history.cjs');
const PROJECT='business-lift-3c19c';
const KEYED=new Set(['teyzaSellerAccounts','teyzaSellerOnboarding','teyzaShopClaims','teyzaShopLocations','teyzaPublicShops','teyzaBilling','teyzaEnhancedListingBilling','teyzaAccountDeletionRequests','teyzaSellerMandates']);
const PAY=new Set(['teyzaBilling','teyzaEnhancedListingBilling','teyzaEnhancedListingReferences','teyzaPaystackPayments','teyzaSellerMandates']);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const field=(d,k)=>d.fields?.[k]?.stringValue;
const email=x=>typeof x==='string'?x.trim().toLowerCase():'';
function need(ok){if(!ok)throw Error('Historical snapshot integrity or record contract not accepted');}
function loadFinal(folder){
 const checkpoint=loadCheckpoint(folder);
 const read=(n,max)=>{const p=path.join(folder,n),s=fs.lstatSync(p);need(s.isFile()&&!s.isSymbolicLink()&&s.size>0&&s.size<=max);return fs.readFileSync(p);};
 const b=read('legacy-business-history.json',128*1024*1024);
 try{
  const x=JSON.parse(b.toString('utf8')),m=JSON.parse(read('manifest.json',65536).toString('utf8'));
  const digest=crypto.createHash('sha256').update(b).digest('hex');
  need(x?.schema===1&&m?.schema===1&&x.project===PROJECT&&m.project===PROJECT&&m.sha256===digest&&x.firestoreReadTime===checkpoint.firestoreReadTime&&m.firestoreReadTime===x.firestoreReadTime&&m.authLookupCompletedAt===x.authLookupCompletedAt&&Number.isFinite(Date.parse(x.authLookupCompletedAt))&&equal(x.collections,checkpoint.collections)&&equal(x.counts,checkpoint.counts)&&equal(m.counts,x.counts)&&x.ownerCount===checkpoint.ownerCount&&m.ownerCount===x.ownerCount);
  need(Array.isArray(x.users)&&Array.isArray(x.missingAuthIds)&&x.authMatchedCount===x.users.length&&m.authMatchedCount===x.authMatchedCount&&m.missingAuthCount===x.missingAuthIds.length);
  const ids=[...x.users.map(u=>u?.localId),...x.missingAuthIds];
  need(ids.every(id)&&new Set(ids).size===ids.length&&equal(ids.sort(),[...checkpoint.ownerIds].sort()));
  return {snapshot:x,digest};
 }finally{b.fill(0);}
}
function reconcile(x,digest){
 const rows=new Map(),orphans=[],byPlace=new Map(),byIdentity=new Map(),subs=new Set();
 const get=uid=>{need(id(uid));if(!rows.has(uid))rows.set(uid,{uid,sources:{},flags:new Set(),auth:null});return rows.get(uid);};
 const conflict=(index,key,uid)=>{if(!key)return;const old=index.get(key);if(old&&old!==uid){get(old).flags.add('duplicate_identity_or_claim');get(uid).flags.add('duplicate_identity_or_claim');}else index.set(key,uid);};
 for(const u of x.users){
  need(id(u.localId)&&typeof u.disabled==='boolean'&&typeof u.emailVerified==='boolean'&&Array.isArray(u.providerUserInfo));
  const r=get(u.localId);need(!r.auth);r.auth=u;
  if(u.disabled)r.flags.add('auth_disabled');
  if(!u.emailVerified||!email(u.email)||!u.providerUserInfo.some(p=>['google.com','apple.com','facebook.com'].includes(p.providerId)&&typeof p.rawId==='string'&&p.rawId.length>0))r.flags.add('identity_review_required');
  conflict(byIdentity,email(u.email)?'email:'+email(u.email):'',u.localId);
  for(const p of u.providerUserInfo)if(p.rawId)conflict(byIdentity,p.providerId+':'+p.rawId,u.localId);
 }
 for(const n of Object.keys(FIELDS)){
  const prefix='projects/'+PROJECT+'/databases/(default)/documents/'+n+'/';
  const seen=new Set();
  for(const d of x.collections[n]){
   need(typeof d.name==='string'&&d.name.startsWith(prefix)&&!seen.has(d.name));seen.add(d.name);
   const doc=d.name.slice(prefix.length);need(id(doc));
   const owners=[...new Set([field(d,'uid'),field(d,'ownerUid'),field(d,'sellerUid'),KEYED.has(n)?doc:null].filter(Boolean))];
   need(owners.every(id));
   if(!owners.length){orphans.push({collection:n,documentId:doc,reason:'owner_not_identified'});continue;}
   for(const uid of owners){
    const r=get(uid);r.sources[n]=(r.sources[n]||0)+1;
    if(owners.length>1)r.flags.add('owner_identifier_conflict');
    if(n==='teyzaAccountDeletionRequests')r.flags.add('deletion_request_hold');
    if(PAY.has(n))r.flags.add('legacy_payment_review');
    if(n==='teyzaSellerAccounts'){
     const old=email(field(d,'ownerEmail'));
     if(old&&r.auth&&old!==email(r.auth.email))r.flags.add('legacy_email_mismatch');
    }
    if(['teyzaShopClaims','teyzaClaimedPlaces'].includes(n))conflict(byPlace,field(d,'placeId'),uid);
   }
   if(n==='teyzaBilling'){const s=field(d,'paystackSubscriptionCode');if(s)subs.add(s);}
  }
 }
 // Explicitly distinguish unresolvable document identifiers from seller owners.
 const referenced=new Set(rows.keys());
 for(const uid of x.missingAuthIds){need(id(uid));if(!referenced.has(uid))get(uid).flags.add('no_owner_record_reference');}
 const result=[];
 for(const r of rows.values()){
  if(!r.auth)r.flags.add('auth_unresolved');
  const seller=!!r.sources.teyzaSellerAccounts;
  if(!seller)r.flags.add('no_seller_account');
  const flags=[...r.flags].sort();
  result.push({uid:r.uid,seller,authMatched:!!r.auth,sources:r.sources,flags,
   disposition:seller&&flags.length===0?'candidate_for_independent_review':'hold_for_reconciliation'});
 }
 result.sort((a,b)=>a.uid.localeCompare(b.uid));
 const count=fn=>result.filter(fn).length;
 const totals={sourceOwnerIdentifiers:x.ownerCount,sourceAuthMatched:x.authMatchedCount,sourceAuthUnresolved:x.missingAuthIds.length,
  sellerOwners:count(r=>r.seller),sellerAuthMatched:count(r=>r.seller&&r.authMatched),sellerAuthUnresolved:count(r=>r.seller&&!r.authMatched),
  deletionHoldOwners:count(r=>r.flags.includes('deletion_request_hold')),legacyPaymentReviewOwners:count(r=>r.flags.includes('legacy_payment_review')),
  legacySubscriptionCodes:subs.size,ownerOrClaimConflict:count(r=>r.flags.includes('owner_identifier_conflict')||r.flags.includes('duplicate_identity_or_claim')),
  manualReviewCandidates:count(r=>r.disposition==='candidate_for_independent_review'),heldIdentifiers:count(r=>r.disposition==='hold_for_reconciliation'),unattributedDocuments:orphans.length};
 return {schema:1,project:PROJECT,snapshotSha256:digest,sourceReadTime:x.firestoreReadTime,authLookupCompletedAt:x.authLookupCompletedAt,totals,owners:result,unattributed:orphans,activationAccepted:false,sourceFreezeAccepted:false,legacyPaymentsAccepted:false};
}
function main(){
 try{
  const folder=process.argv[2];need(folder&&path.isAbsolute(folder));
  const {snapshot,digest}=loadFinal(folder),report=reconcile(snapshot,digest);
  const target=path.join(folder,'reconciliation-'+digest+'.json'),b=Buffer.from(JSON.stringify(report,null,2));
  try{fs.writeFileSync(target,b,{flag:'wx',mode:0o600});}
  catch(e){if(e.code!=='EEXIST')throw e;const st=fs.lstatSync(target);need(st.isFile()&&!st.isSymbolicLink()&&st.size===b.length&&fs.readFileSync(target).equals(b));}
  console.log('HISTORICAL SNAPSHOT CHECKSUM AND CHECKPOINT MATCH: VERIFIED');
  console.log('HISTORICAL RECONCILIATION COUNTS: '+JSON.stringify(report.totals));
  console.log('PRIVATE RECONCILIATION REPORT: SAVED LOCALLY');
  console.log('LEGACY ACCOUNT ACTIVATION / DELETION / SUBSCRIPTION ACCEPTANCE: NOT AUTHORIZED BY REPORT');
 }catch{console.error('HISTORICAL RECONCILIATION STOPPED: snapshot, checksum, record contract or private report not accepted');process.exitCode=1;}
}
if(require.main===module)main();
module.exports={reconcile,loadFinal};
