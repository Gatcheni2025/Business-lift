'use strict';
// Read-only legacy recovery. No Firestore writes, Auth mutation, billing
// changes, password hashes, verification files or payment credentials.
// The caller must verify Google billing is disabled before invoking this.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const PROJECT='business-lift-3c19c';
const FIRE='https://firestore.googleapis.com/v1/projects/'+PROJECT+'/databases/(default)/documents/';
const AUTH='https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT+'/accounts:lookup';
const FIELDS=Object.freeze({
 teyzaSellerAccounts:'uid,ownerEmail,shopName,address,category,businessType,companyName,registrationNumber,approvalStatus,listingStatus,listingPlan,createdAt,updatedAt,nbcRegistrationInviteId,businessListingCredit.startsAt,businessListingCredit.endsAt,businessListingCredit.status,enhancedListingPaidEntitlement.startsAt,enhancedListingPaidEntitlement.endsAt,enhancedListingPaidEntitlement.active',
 teyzaSellerOnboarding:'legalType,sellingStatus,createdAt,updatedAt,listingStatus',
 teyzaShopClaims:'ownerUid,placeId,provider,status,listingName,listingAddress,createdAt,reviewedAt',
 teyzaClaimedPlaces:'sellerUid,placeId,approvedAt',
 teyzaShopLocations:'ownerUid,address,area,city,province,latitude,longitude,placeId,source,locationVerified',
 teyzaPublicShops:'sellerUid,name,address,area,city,province,latitude,longitude,shopCategory,businessType,status,approvalStatus,googlePlaceId',
 teyzaBilling:'ownerUid,status,paidUntil,nextBillingAt,paymentEnvironment,paystackSubscriptionCode,lastReference,monthlyCents,updatedAt',
 teyzaEnhancedListingBilling:'uid,email,environment,status,reference,refundReference,refundStatus,refundProcessedAt,monthlyReference,monthlyDueAt,monthlyRequestedAt,lastPaidReference,lastPaidAt,paidThrough,cancelledAt,consentAt,termsVersion,reviewRequired',
 teyzaEnhancedListingReferences:'uid,kind,environment',
 teyzaPaystackPayments:'ownerUid,reference,kind,status,amountCents,currency,paymentEnvironment,createdAt,verifiedAt,transactionId',
 teyzaAccountDeletionRequests:'uid,status,requestedAt,completedAt,seller',
 teyzaSellerMandates:'ownerUid,status,createdAt,updatedAt,revokedAt'
});
const OWNER_COLLECTIONS=new Set(['teyzaSellerAccounts','teyzaSellerOnboarding','teyzaShopClaims','teyzaShopLocations','teyzaPublicShops','teyzaBilling','teyzaEnhancedListingBilling','teyzaSellerMandates']);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const field=(d,k)=>d.fields?.[k]?.stringValue;
const safeMessage=message=>Object.assign(Error(message),{safe:true});
const IAM='https://cloudresourcemanager.googleapis.com/v1/projects/'+PROJECT+':testIamPermissions';
const AUTH_PERMISSION='firebaseauth.users.get';
const KNOWN_REASONS=new Set(['BILLING_DISABLED','SERVICE_DISABLED','ACCESS_TOKEN_SCOPE_INSUFFICIENT','USER_PROJECT_DENIED','IAM_PERMISSION_DENIED','CONSUMER_INVALID','PERMISSION_DENIED','ACCESS_DENIED','API_KEY_SERVICE_BLOCKED']);
function errorReason(x){
 const error=x?.error;
 const reasons=Array.isArray(error?.details)?error.details.map(d=>d?.reason):[];
 if(Array.isArray(error?.errors))reasons.push(...error.errors.map(d=>d?.reason));
 const known=reasons.find(r=>KNOWN_REASONS.has(r));
 if(known)return known;
 const msg=typeof error?.message==='string'?error.message.toLowerCase():'';
 if(/insufficient authentication scopes|insufficient oauth scope/.test(msg))return 'ACCESS_TOKEN_SCOPE_INSUFFICIENT';
 if(/billing (?:is |has been )?disabled|billing.*not enabled/.test(msg))return 'BILLING_DISABLED';
 if(/has not been used.*before or it is disabled|api.*is disabled/.test(msg))return 'SERVICE_DISABLED';
 if(/firebaseauth\.users\.get/.test(msg))return 'IAM_PERMISSION_DENIED';
 return KNOWN_REASONS.has(error?.status)?error.status:'UNCLASSIFIED';
}
async function exportHistory({token,fetchImpl=globalThis.fetch,clock=Date.now,log=()=>{},checkpoint=()=>{},resume=null}={}){
 if(typeof token!=='string'||token.length<20||token.length>10000||/\s/.test(token))throw safeMessage('Google OAuth credential unavailable');
 const readTime=resume?resume.firestoreReadTime:new Date(clock()-120000).toISOString(),collections=resume?resume.collections:{},counts=resume?resume.counts:{},uids=new Set(resume?resume.ownerIds:[]);
 async function read(url,method='GET',body,scope){
  let r;
  try{r=await fetchImpl(url,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000),
    headers:{Authorization:'Bearer '+token,Accept:'application/json',...(scope==='FIREBASE_AUTH_LOOKUP'?{'x-goog-user-project':PROJECT}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}
  catch{throw safeMessage(scope+' NETWORK_OR_TLS_FAILURE');}
  const reader=r.body?.getReader();if(!reader)throw safeMessage(scope+' RESPONSE_UNAVAILABLE');
  const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8*1024*1024){await reader.cancel();throw safeMessage(scope+' RESPONSE_LIMIT');}chunks.push(Buffer.from(value));}
   let x;
   try{x=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{
    if(r.ok)throw safeMessage(scope+' NON_JSON_RESPONSE');
   }
   if(!r.ok)throw Object.assign(safeMessage(scope+' HTTP='+r.status+' reason='+errorReason(x)+' (source unavailable; do not infer zero records)'),{httpStatus:r.status});
   return x;
  }finally{reader.releaseLock();for(const c of chunks)c.fill(0);}
 }
 if(!resume)for(const [name,mask] of Object.entries(FIELDS)){
  const rows=[],seen=new Set(),tokens=new Set();
  let pageToken='';
  do{
   const url=new URL(FIRE+name);
   url.searchParams.set('pageSize','100');url.searchParams.set('readTime',readTime);
   for(const f of mask.split(','))url.searchParams.append('mask.fieldPaths',f);
   if(pageToken)url.searchParams.set('pageToken',pageToken);
   const x=await read(url,'GET',null,name);
   if(!x||typeof x!=='object'||Array.isArray(x)||(x.documents!==undefined&&!Array.isArray(x.documents)))throw safeMessage(name+' INVALID_DOCUMENT_RESPONSE');
   for(const d of x.documents||[]){
    const prefix='projects/'+PROJECT+'/databases/(default)/documents/'+name+'/';
    if(typeof d?.name!=='string'||!d.name.startsWith(prefix)||d.name.slice(prefix.length).includes('/')||seen.has(d.name)||!d.createTime||!d.updateTime)throw safeMessage(name+' INVALID_OR_DUPLICATE_DOCUMENT');
    seen.add(d.name);
    // Never retain unrequested scalar or nested fields even if a provider
    // unexpectedly ignores the field mask. Only exact masked paths survive.
    const fields={};
    for(const f of mask.split(',')){
     const parts=f.split('.');let src=d.fields,dest=fields;
     for(let i=0;i<parts.length;i++){
      const k=parts[i],v=src?.[k];if(!v)break;
      if(i===parts.length-1){
       const scalar=['stringValue','booleanValue','integerValue','doubleValue','timestampValue','nullValue'].find(n=>Object.hasOwn(v,n));
       if(scalar)dest[k]={[scalar]:v[scalar]};
      }else{
       src=v.mapValue?.fields;if(!src)break;
       if(!Object.hasOwn(dest,k))dest[k]={mapValue:{fields:{}}};dest=dest[k].mapValue.fields;
      }
     }
    }
    rows.push({name:d.name,createTime:d.createTime,updateTime:d.updateTime,fields});
    const owner=[field(d,'uid'),field(d,'ownerUid'),field(d,'sellerUid'),OWNER_COLLECTIONS.has(name)?d.name.slice(prefix.length):null].filter(Boolean);
    for(const uid of owner){if(!id(uid))throw safeMessage(name+' INVALID_OWNER_IDENTIFIER');uids.add(uid);}
    if(rows.length>25000||uids.size>25000)throw safeMessage('Export exceeds controlled snapshot limit; use a separately reviewed large migration');
   }
   pageToken=x.nextPageToken||'';
   if(pageToken&&(typeof pageToken!=='string'||pageToken.length>8000||tokens.has(pageToken)))throw safeMessage(name+' INVALID_PAGINATION');
   if(pageToken)tokens.add(pageToken);
  }while(pageToken);
  collections[name]=rows;counts[name]=rows.length;log(name+': '+rows.length+' records');
 }
 const users=[],matched=new Set(),all=[...uids].sort();
 // Save the complete masked Firestore source before any Auth call. This is
 // not an identity-reconciled snapshot, and cannot authorize an import.
 if(!resume)await checkpoint({schema:1,project:PROJECT,exportStatus:'firestore_checkpoint_only',identityStatus:'not_verified',
   firestoreReadTime:readTime,collections,counts,ownerIds:all,ownerCount:all.length});
 if(resume)log('VERIFIED LOCAL FIRESTORE CHECKPOINT: REUSED; AUTH LOOKUP ONLY');
 for(let i=0;i<all.length;i+=50){
  const batch=all.slice(i,i+50);
  let x;
  try{x=await read(AUTH,'POST',{localId:batch},'FIREBASE_AUTH_LOOKUP');}
  catch(e){
   if(e?.httpStatus===403){
    try{
     const p=await read(IAM,'POST',{permissions:[AUTH_PERMISSION]},'FIREBASE_AUTH_PERMISSION_TEST');
     if(!p||typeof p!=='object'||Array.isArray(p)||(p.permissions!==undefined&&!Array.isArray(p.permissions)))throw safeMessage('INVALID_PERMISSION_RESPONSE');
     log('FIREBASE AUTH IAM '+AUTH_PERMISSION+': '+((p.permissions||[]).includes(AUTH_PERMISSION)?'PRESENT':'NOT_GRANTED'));
    }catch{log('FIREBASE AUTH IAM PERMISSION TEST: UNAVAILABLE');}
   }
   throw e;
  }
  if(!x||typeof x!=='object'||Array.isArray(x)||(x.users!==undefined&&!Array.isArray(x.users)))throw safeMessage('FIREBASE_AUTH INVALID_RESPONSE');
  for(const u of x.users||[]){
   if(!batch.includes(u.localId)||matched.has(u.localId))throw safeMessage('FIREBASE_AUTH UNEXPECTED_IDENTITY');
   matched.add(u.localId);
   // The privileged response can contain password data. Construct a new
   // allowlisted projection; never serialize the original response.
   const providerUserInfo=(Array.isArray(u.providerUserInfo)?u.providerUserInfo:[]).filter(p=>['google.com','apple.com','facebook.com'].includes(p.providerId)&&typeof p.rawId==='string').map(p=>({providerId:p.providerId,rawId:p.rawId}));
   users.push({localId:u.localId,email:typeof u.email==='string'?u.email:null,emailVerified:u.emailVerified===true,disabled:u.disabled===true,providerUserInfo});
  }
 }
 const missingAuthIds=all.filter(uid=>!matched.has(uid));
 return {schema:1,project:PROJECT,firestoreReadTime:readTime,authLookupCompletedAt:new Date(clock()).toISOString(),collections,users,missingAuthIds,counts,ownerCount:all.length,authMatchedCount:matched.size};
}
function saveCheckpoint(folder,snapshot,log){
 const bytes=Buffer.from(JSON.stringify(snapshot));
 try{
  const digest=crypto.createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(path.join(folder,'legacy-firestore-checkpoint.json'),bytes,{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(folder,'firestore-checkpoint-manifest.json'),JSON.stringify({
   schema:1,project:PROJECT,exportStatus:'firestore_checkpoint_only',identityStatus:'not_verified',
   firestoreReadTime:snapshot.firestoreReadTime,counts:snapshot.counts,ownerCount:snapshot.ownerCount,sha256:digest
  },null,2),{flag:'wx',mode:0o600});
  log('FIRESTORE CHECKPOINT: SAVED; AUTH IDENTITY NOT VERIFIED');
  log('CHECKPOINT SHA256: '+digest);
  log('PRIVATE CHECKPOINT FOLDER: '+folder);
 }finally{bytes.fill(0);}
}
function loadCheckpoint(folder){
 const readFile=(name,max)=>{
  const f=path.join(folder,name),st=fs.lstatSync(f);
  if(!st.isFile()||st.isSymbolicLink()||st.size>max||st.size<1)throw safeMessage('Invalid checkpoint file');
  return fs.readFileSync(f);
 };
 const bytes=readFile('legacy-firestore-checkpoint.json',128*1024*1024);
 try{
  const m=JSON.parse(readFile('firestore-checkpoint-manifest.json',65536).toString('utf8'));
  const x=JSON.parse(bytes.toString('utf8'));
  const digest=crypto.createHash('sha256').update(bytes).digest('hex');
  const validHeader=o=>o?.schema===1&&o.project===PROJECT&&o.exportStatus==='firestore_checkpoint_only'&&o.identityStatus==='not_verified';
  if(!validHeader(m)||!validHeader(x)||m.sha256!==digest||m.firestoreReadTime!==x.firestoreReadTime||!Number.isFinite(Date.parse(x.firestoreReadTime))||
     !Array.isArray(x.ownerIds)||x.ownerIds.length>25000||x.ownerIds.some(u=>!id(u))||new Set(x.ownerIds).size!==x.ownerIds.length||
     x.ownerCount!==x.ownerIds.length||m.ownerCount!==x.ownerCount||!x.collections||!x.counts||!m.counts||
     Object.keys(x.collections).length!==Object.keys(FIELDS).length||Object.keys(x.counts).length!==Object.keys(FIELDS).length||Object.keys(m.counts).length!==Object.keys(FIELDS).length||
     Object.keys(FIELDS).some(k=>!Array.isArray(x.collections[k])||x.collections[k].length>25000||x.counts[k]!==x.collections[k].length||m.counts[k]!==x.counts[k]))
    throw safeMessage('Checkpoint checksum or source contract mismatch; no identity lookup attempted');
  return x;
 }finally{bytes.fill(0);}
}
async function main(){
 const token=process.env.TEYZA_HISTORY_OAUTH;delete process.env.TEYZA_HISTORY_OAUTH;
 try{
  if(process.env.TEYZA_HISTORY_BILLING_DISABLED!=='verified')throw safeMessage('Verified billing-disabled guard required');
  const folder=process.argv[2],resuming=process.argv[3]==='--resume';
  if(!folder||!path.isAbsolute(folder)||!fs.lstatSync(folder).isDirectory()||fs.lstatSync(folder).isSymbolicLink())throw safeMessage('A protected output folder is required');
  if(!resuming&&fs.readdirSync(folder).length!==0)throw safeMessage('A new protected empty output folder is required');
  if(resuming&&['legacy-business-history.json','manifest.json'].some(n=>fs.existsSync(path.join(folder,n))))throw safeMessage('Final export already exists; no overwrite');
  const log=message=>process.stdout.write(message+'\n');
  const resume=resuming?loadCheckpoint(folder):null;
  const snapshot=await exportHistory({token,log,resume,checkpoint:x=>saveCheckpoint(folder,x,log)});
  const bytes=Buffer.from(JSON.stringify(snapshot));
  try{
   const digest=crypto.createHash('sha256').update(bytes).digest('hex'),file=path.join(folder,'legacy-business-history.json');
   fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
   fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify({schema:1,project:PROJECT,firestoreReadTime:snapshot.firestoreReadTime,authLookupCompletedAt:snapshot.authLookupCompletedAt,counts:snapshot.counts,ownerCount:snapshot.ownerCount,authMatchedCount:snapshot.authMatchedCount,missingAuthCount:snapshot.missingAuthIds.length,sha256:digest},null,2),{flag:'wx',mode:0o600});
   process.stdout.write('LEGACY SOURCE EXPORT: COMPLETE (TARGETED MASKED COLLECTIONS)\n');
   process.stdout.write('OWNER IDENTIFIERS: '+snapshot.ownerCount+'; AUTH MATCHED: '+snapshot.authMatchedCount+'; AUTH UNRESOLVED: '+snapshot.missingAuthIds.length+'\n');
   process.stdout.write('SNAPSHOT SHA256: '+digest+'\n');
   process.stdout.write('PRIVATE SNAPSHOT SAVED: '+folder+'\n');
   process.stdout.write('RECONCILIATION / OLD PAYSTACK SUBSCRIPTIONS / SOURCE FREEZE: NOT YET ACCEPTED\n');
  }finally{bytes.fill(0);}
 }catch(e){process.stderr.write('LEGACY EXPORT STOPPED: '+(e?.safe===true?e.message:'local extraction failed')+'\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={exportHistory,FIELDS,saveCheckpoint,loadCheckpoint};
