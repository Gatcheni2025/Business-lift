'use strict';
// Compare the exact imported historical snapshot against current masked source
// metadata. No customer record, voucher, provider or acceptance flag changes.
const path=require('node:path');
const {loadFinal}=require('./reconcile-legacy-history.cjs');
const {prepare}=require('./prepare-history-registry.cjs');
const {FIELDS}=require('./export-legacy-business-history.cjs');
const PROJECT='business-lift-3c19c';
const ROOT='https://firestore.googleapis.com/v1/projects/'+PROJECT+'/databases/(default)/documents/';
const PREFIX='projects/'+PROJECT+'/databases/(default)/documents/';
const CORE=Object.keys(FIELDS);
const EXTRA=Object.freeze({
 teyzaNbcRegistrationInvites:'state,sellerUid,pilotOwnerUid,expiresAt,listingOfferClaim.status',
 teyzaSellerIdentity:'uid,ownerUid,sellerUid',
 teyzaMobileVerification:'uid,ownerUid,sellerUid',
 teyzaPaystackCheckoutLocks:'ownerUid,status',
 teyzaPaystackRenewal:'status',
 teyzaPaystackCancellations:'ownerUid,status',
 teyzaBusinessProspectSellerLinks:'prospectId',
 teyzaBusinessProspectIdentityKeys:'prospectId',
 teyzaBusinessProspectPlaceLinks:'prospectId',
 teyzaSellerReviewAudit:'sellerUid,status',
 teyzaShopSettings:'ownerUid',
 teyzaShopFrontPhotos:'ownerUid',
 teyzaBusinessProspects:'sellerUid,googlePlaceId'
});
const KEYED=new Set(['teyzaSellerIdentity','teyzaMobileVerification','teyzaPaystackRenewal','teyzaPaystackCancellations','teyzaBusinessProspectSellerLinks','teyzaShopSettings','teyzaShopFrontPhotos']);
const LINKS=new Set(['teyzaBusinessProspectSellerLinks','teyzaBusinessProspectIdentityKeys','teyzaBusinessProspectPlaceLinks']);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const field=(d,k)=>d.fields?.[k]?.stringValue;
const docId=(d,n)=>d.name.slice((PREFIX+n+'/').length);
const fail=m=>Object.assign(Error(m),{safe:true});
function need(ok,m){if(!ok)throw fail(m);}
async function readCurrent({token,readTime,fetchImpl=globalThis.fetch}){
 need(typeof token==='string'&&token.length>=20&&!/\s/.test(token),'Google OAuth unavailable');
 const result={};
 for(const [n,mask] of [...CORE.map(n=>[n,'uid']),...Object.entries(EXTRA)]){
  const docs=[],seen=new Set(),tokens=new Set();let page='';
  do{
   const url=new URL(ROOT+n);url.searchParams.set('pageSize','100');url.searchParams.set('readTime',readTime);
   for(const f of mask.split(','))url.searchParams.append('mask.fieldPaths',f);
   if(page)url.searchParams.set('pageToken',page);
   let res;try{res=await fetchImpl(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+token,Accept:'application/json'}});}catch{throw fail(n+' SOURCE NETWORK UNAVAILABLE');}
   need(res.ok,n+' SOURCE HTTP '+res.status+'; no coverage inferred');
   let x;try{x=await res.json();}catch{throw fail(n+' INVALID SOURCE RESPONSE');}
   need(x&&typeof x==='object'&&!Array.isArray(x)&&(x.documents===undefined||Array.isArray(x.documents)),n+' INVALID SOURCE RESPONSE');
   for(const d of x.documents||[]){
    need(typeof d?.name==='string'&&d.name.startsWith(PREFIX+n+'/')&&id(docId(d,n))&&typeof d.updateTime==='string'&&Number.isFinite(Date.parse(d.updateTime))&&!seen.has(d.name),n+' INVALID OR DUPLICATE RECORD');
    seen.add(d.name);docs.push(d);need(docs.length<=25000,n+' CONTROLLED AUDIT LIMIT EXCEEDED');
   }
   page=x.nextPageToken||'';
   if(page){need(typeof page==='string'&&page.length<=8000&&!tokens.has(page),n+' INVALID PAGINATION');tokens.add(page);}
  }while(page);
  result[n]=docs;
 }
 return result;
}
function compare({snapshot,registry,current,readTime}){
 const core={},extra={},unknown=new Set(),known=new Set(),ownerIds=new Set(registry.ownerIds),places=new Set(registry.places);
 const vouchers={issuedUnexpired:0,issuedExpired:0,claimed:0,claimedApproved:0,claimedPending:0,introductionOnly:0,otherOrUnresolved:0};
 const prospects=new Map(current.teyzaBusinessProspects.map(d=>[docId(d,'teyzaBusinessProspects'),d]));
 let additions=0,changes=0,removals=0,unresolved=0,conflicts=0,unindexedRegisteredPlaces=0;
 for(const n of CORE){
  const old=new Map(snapshot.collections[n].map(d=>[d.name,d.updateTime]));
  const fresh=new Map(current[n].map(d=>[d.name,d.updateTime]));
  let added=0,changed=0,removed=0;
  for(const [k,v] of fresh){if(!old.has(k))added++;else if(old.get(k)!==v)changed++;}
  for(const k of old.keys())if(!fresh.has(k))removed++;
  core[n]={previous:old.size,current:fresh.size,added,changed,removed};additions+=added;changes+=changed;removals+=removed;
 }
 for(const n of Object.keys(EXTRA)){
  const s={records:current[n].length,coveredOwnerRows:0,unindexedOwnerRows:0,nonOwnerRows:0,unresolvedRows:0,conflictRows:0};
  for(const d of current[n]){
   const key=docId(d,n),owners=new Set(),raw=[field(d,'uid'),field(d,'ownerUid'),field(d,'sellerUid')].filter(Boolean);
   if(KEYED.has(n))raw.push(key);
   let bad=false,conflict=false,nonOwnerAllowed=false;
   if(n==='teyzaPaystackCheckoutLocks'&&(!field(d,'ownerUid')||![field(d,'ownerUid')+'_membership',field(d,'ownerUid')+'_promotion'].includes(key)))bad=true;
   if(LINKS.has(n)){
    const p=prospects.get(field(d,'prospectId'));
    if(!p)bad=true;
    else{
     const u=field(p,'sellerUid');
     if(u)raw.push(u);else if(n==='teyzaBusinessProspectSellerLinks')bad=true;else nonOwnerAllowed=true;
    }
   }
   if(n==='teyzaBusinessProspects'){
    const u=field(d,'sellerUid');nonOwnerAllowed=!u;
    const p=field(d,'googlePlaceId');if(u&&p&&!places.has(p))unindexedRegisteredPlaces++;
   }
   if(n==='teyzaNbcRegistrationInvites'){
    const state=field(d,'state'),seller=field(d,'sellerUid'),expiry=Number(d.fields?.expiresAt?.integerValue??d.fields?.expiresAt?.doubleValue);
    const claim=d.fields?.listingOfferClaim?.mapValue?.fields?.status?.stringValue;
    if(state==='claimed'){
     vouchers.claimed++;if(!seller)bad=true;
     if(claim==='approved')vouchers.claimedApproved++;else if(claim==='pending_verification')vouchers.claimedPending++;else vouchers.otherOrUnresolved++;
    }else if(state==='issued'&&Number.isSafeInteger(expiry)&&expiry>0&&!seller){
     nonOwnerAllowed=true;if(expiry>Date.parse(readTime))vouchers.issuedUnexpired++;else vouchers.issuedExpired++;
    }else if(['prepared','sent'].includes(state)&&!seller){nonOwnerAllowed=true;vouchers.introductionOnly++;}
    else{bad=true;vouchers.otherOrUnresolved++;}
   }
   for(const v of raw){if(!id(v))bad=true;else owners.add(v);}
   if(owners.size>1)conflict=true;
   if(!owners.size&&!nonOwnerAllowed)bad=true;
   for(const u of owners)(ownerIds.has(u)?known:unknown).add(u);
   if([...owners].some(u=>!ownerIds.has(u)))s.unindexedOwnerRows++;else if(owners.size)s.coveredOwnerRows++;else if(nonOwnerAllowed)s.nonOwnerRows++;
   if(bad){s.unresolvedRows++;unresolved++;}
   if(conflict){s.conflictRows++;conflicts++;}
  }
  extra[n]=s;
 }
 return {schema:1,sourceSha256:registry.sourceSha256,previousReadTime:snapshot.firestoreReadTime,currentReadTime:readTime,core,extra,vouchers,
  totals:{coreAdded:additions,coreChanged:changes,coreRemoved:removals,coveredOwnerIdentifiers:known.size,unindexedOwnerIdentifiers:unknown.size,unresolvedRows:unresolved,conflictRows:conflicts,unindexedRegisteredPlaces},
  coverageAccepted:false,sourceFreezeAccepted:false,activationAuthorized:false};
}
async function main(){
 const token=process.env.TEYZA_HISTORY_OAUTH;delete process.env.TEYZA_HISTORY_OAUTH;
 try{
  need(process.env.TEYZA_HISTORY_BILLING_DISABLED==='verified','Billing-disabled guard required');
  const folder=process.argv[2],expected=process.argv[3];need(typeof folder==='string'&&path.isAbsolute(folder)&&/^[a-f0-9]{64}$/.test(expected||''),'Verified private snapshot required');
  const {snapshot,digest}=loadFinal(folder);need(digest===expected,'Local snapshot is not the imported VPS registry');
  const registry=prepare(snapshot,digest),readTime=new Date(Date.now()-120000).toISOString();
  need(Date.parse(readTime)>=Date.parse(snapshot.firestoreReadTime),'Current snapshot clock not accepted');
  console.log('ORIGINAL IMPORTED SNAPSHOT: VERIFIED');
  const current=await readCurrent({token,readTime});
  const report=compare({snapshot,registry,current,readTime});
  console.log('HISTORICAL RECONCILIATION COUNTS ONLY: '+JSON.stringify(report));
  console.log('NO RAW OWNER IDS, VOUCHER REFERENCES OR PAYMENT CREDENTIALS EXPORTED');
  console.log('NO SOURCE OR VPS CUSTOMER RECORDS CHANGED; ACCEPTANCE REMAINS LOCKED');
 }catch(e){console.error('HISTORICAL COVERAGE AUDIT STOPPED: '+(e?.safe===true?e.message:'private source or reconciliation could not be verified'));process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={readCurrent,compare,CORE,EXTRA};
