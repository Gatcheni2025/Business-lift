'use strict';
// Candidate service: not mounted in the live gateway. Requires a dedicated
// trusted worker and DB role, protected key, current identity and invitation.
// Never call processImage supplied by a request; it is a server dependency.
const crypto=require('node:crypto');
const {sealNormalizedImage}=require('./real-evidence-crypto.cjs');
const {searchDirectoryCandidates}=require('./directory-claim.cjs');
const MAX=10*1024*1024;
const PROVINCES=new Set(['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const place=x=>typeof x==='string'&&/^ovt_[a-f0-9]{64}$/.test(x);
const clean=(x,n)=>typeof x==='string'&&x===x.trim()&&x.length>=2&&x.length<=n&&!/[\u0000-\u001f\u007f]/.test(x);
const fail=status=>Object.assign(Error('Private verification unavailable'),{status});
const providers=new Set(['google.com','apple.com','facebook.com']);
function createRealEvidenceLocation({db,verify,allowedUidHash,publicAdmission=false,processImage,encryptionKey,keyVersion=1,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(!db||typeof verify!=='function'||(publicAdmission===true?allowedUidHash!==undefined:publicAdmission!==false||!hex(allowedUidHash))||typeof processImage!=='function'||
    !Buffer.isBuffer(encryptionKey)||encryptionKey.length!==32||!Number.isSafeInteger(keyVersion)||keyVersion<1)
  throw Error('Private evidence service dependencies required');
 let uploading=false; // One isolated image job at a time in private pilot.
 const searchSessions=new Map();
 async function identity(idToken){
  if(typeof idToken!=='string'||idToken.length<1||idToken.length>12000)throw fail(401);
  const v=await verify(idToken);
  if(!v||typeof v.firebaseUid!=='string'||!providers.has(v.providerId)||!clean(v.providerSubject,128)||
     !clean(v.email,254)||v.emailVerified!==true)throw fail(401);
  if(publicAdmission!==true&&!crypto.timingSafeEqual(crypto.createHash('sha256').update(v.firebaseUid).digest(),Buffer.from(allowedUidHash,'hex')))throw fail(403);
  return [v.firebaseUid,v.providerId,v.providerSubject,v.email];
 }
 const scopedSql=sql=>publicAdmission===true?sql.replace('teyza_registration.real_','teyza_registration.public_real_'):sql;
 async function query(sql,params){
  const g=(await db.query(scopedSql(sql),params)).rows[0]?.response;
  if(g?.status!==200)throw fail([400,403,409,429].includes(g?.status)?g.status:503);
  if(!uuid(g.intakeId)||!hex(g.contextHash)||!clean(g.name,120)||!clean(g.province,60)||
     !['company','individual'].includes(g.legalType)||!Array.isArray(g.assets)||g.assets.length>3||
     new Set(g.assets.map(a=>a.slot)).size!==g.assets.length||
     g.assets.some(a=>!uuid(a.assetId)||!['selfie','frontage','legal'].includes(a.slot)))throw fail(503);
  return g;
 }
 const context=ids=>query('SELECT teyza_registration.real_evidence_context($1,$2,$3,$4) AS response',ids);
 function summary(g){return {schema:1,syntheticOnly:false,status:'private_verification_draft',assets:g.assets.map(a=>({slot:a.slot,kind:a.kind})),
  legalType:g.legalType,province:g.province,location:g.location?{kind:g.location.kind,placeId:g.location.placeId,reviewRequired:true,...(g.location.details?{details:g.location.details}:{})}:null,
  registrationCreated:false,merchantAccess:false};}
 const evidenceIds=g=>[...g.assets].sort((a,b)=>a.slot.localeCompare(b.slot)).map(a=>a.assetId);
 async function status({idToken}){return summary(await context(await identity(idToken)));}
 async function upload({idToken,slot,kind,mime,bytes,consent}){
  if(consent!==true||!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>MAX||
     !['image/jpeg','image/png'].includes(mime)||!['selfie','frontage','legal'].includes(slot))throw fail(400);
  if(uploading)throw fail(429);
  uploading=true;
  try{
   const ids=await identity(idToken),g=await context(ids);
   const valid=slot==='selfie'?kind==='selfie':slot==='frontage'?kind==='shop_front':
     g.legalType==='company'?kind==='company_registration':['id','passport'].includes(kind);
   if(!valid)throw fail(400);
   const normalized=await processImage(bytes,mime);
   const c={intakeId:g.intakeId,assetId:crypto.randomUUID(),contextHash:g.contextHash,kind,keyVersion};
   const sealed=sealNormalizedImage(normalized,c,encryptionKey);
   const next=await query('SELECT teyza_registration.real_evidence_save($1,$2,$3,$4,$5,$6::uuid,$7,$8,$9,$10,$11,$12,$13) AS response',
    [...ids,g.contextHash,c.assetId,slot,kind,sealed.iv,sealed.tag,sealed.ciphertext,keyVersion,true]);
   if(!next.assets.some(a=>a.slot===slot&&a.assetId===c.assetId))throw fail(503);
   searchSessions.delete(g.intakeId);
   return summary(next);
  }finally{uploading=false;}
 }
 function validatedLocation(location,g,now){
  // Extended public mode keeps manual coordinates distinct from GPS and retains the declaration for audit.
  if(publicAdmission===true&&location&&Object.hasOwn(location,'locationSource')){
   const keys=['latitude','longitude','accuracyM','capturedAt','address','area','city','onSiteDeclared','locationPublicationConsent','locationSource','province'];
   if(Object.keys(location).length!==keys.length||!keys.every(k=>Object.hasOwn(location,k))||!PROVINCES.has(location.province)||!['gps','manual'].includes(location.locationSource)||
      !clean(location.address,240)||location.address.length<5||!clean(location.area,100)||!clean(location.city,100)||location.address==='Synthetic acceptance address'||location.area==='Synthetic test area'||location.locationPublicationConsent!==true||typeof location.onSiteDeclared!=='boolean')throw fail(400);
   if(location.locationSource==='manual'){
    const noPin=location.latitude===null&&location.longitude===null;
    const pin=Number.isFinite(location.latitude)&&location.latitude>=-35&&location.latitude<=-22&&Number.isFinite(location.longitude)&&location.longitude>=16&&location.longitude<=33;
    if((!noPin&&!pin)||location.accuracyM!==null||location.capturedAt!==null)throw fail(400);
    return {...location,locationReviewRequired:true};
   }
   const {locationSource,province,...gps}=location;
   return {...validatedLocation(gps,g,now),locationSource,province};
  }
  if(!location||Object.keys(location).length!==9||
   !['latitude','longitude','accuracyM','capturedAt','address','area','city','onSiteDeclared','locationPublicationConsent'].every(k=>Object.hasOwn(location,k)))throw fail(400);
  const {latitude,longitude,accuracyM,capturedAt,address,area,city,onSiteDeclared,locationPublicationConsent}=location;
  // Coarse sanity bounds only, NOT country/province polygon validation.
  if(!Number.isFinite(latitude)||latitude< -35||latitude> -22||!Number.isFinite(longitude)||longitude<16||longitude>33||
   !Number.isFinite(accuracyM)||accuracyM<=0||accuracyM>100||!Number.isSafeInteger(capturedAt)||capturedAt>now+30000||now-capturedAt>600000||
   !clean(address,240)||!clean(area,100)||!clean(city,100)||address==='Synthetic acceptance address'||area==='Synthetic test area'||onSiteDeclared!==true||locationPublicationConsent!==true)throw fail(400);
  return {latitude,longitude,accuracyM,capturedAt,address,area,city,onSiteDeclared:true,locationPublicationConsent:true,
   province:g.province,locationReviewRequired:true};
 }
 async function search({idToken,location}){
  const ids=await identity(idToken),g=await context(ids),now=clock();
  for(const [id,value] of searchSessions)if(value.expiresAt<=now)searchSessions.delete(id);
  if(searchSessions.size>=128&&!searchSessions.has(g.intakeId))throw fail(429);
  if(g.assets.length!==3)throw fail(409);
  const loc=validatedLocation(location,g,now);
  let result, pending=false;
  if(loc.locationSource==='manual'&&loc.latitude===null){pending=true;result={candidates:[]};}
  else try{result=await searchDirectoryCandidates(g.name,loc,{fetchImpl});}
  catch(e){if(!loc.locationSource||e?.status!==503)throw e;pending=true;result={candidates:[]};}
  if(loc.locationSource)loc.directorySearchPending=pending;
  const searchId=crypto.randomUUID();
  searchSessions.set(g.intakeId,{searchId,contextHash:g.contextHash,ids:evidenceIds(g),location:loc,expiresAt:now+300000,
   choices:result.candidates.map(x=>x.placeId)});
  return {schema:1,status:'directory_suggestions',searchId,candidates:result.candidates,reviewRequired:true,locationReviewRequired:true,...(loc.locationSource?{directorySearchPending:pending}:{})};
 }
 async function saveClaim({idToken,searchId,kind,placeId,ownerAuthorityDeclared}){
  const ids=await identity(idToken),g=await context(ids),s=searchSessions.get(g.intakeId),now=clock();
  if(!s||s.searchId!==searchId||now>=s.expiresAt||g.assets.length!==3||s.contextHash!==g.contextHash||
    JSON.stringify(s.ids)!==JSON.stringify(evidenceIds(g)))throw fail(409);
  if(!['existing','new'].includes(kind)||ownerAuthorityDeclared!==true||
    (kind==='existing'?(!place(placeId)||!s.choices.includes(placeId)):placeId!==null))throw fail(400);
  // An existing claim must recheck the exact directory entry. A new
  // listing is only a request for duplicate/ownership review, not an
  // assertion of absence. Its recent successful all-category search,
  // current context and exact evidence IDs are already required above.
  // Do not repeat an identical directory lookup merely to save a new draft.
  if(kind==='existing'){
   const latest=await searchDirectoryCandidates(g.name,s.location,{fetchImpl});
   if(!latest.candidates.some(c=>c.placeId===placeId))throw fail(409);
  }
  if(clock()>=s.expiresAt||(s.location.locationSource!=='manual'&&clock()-s.location.capturedAt>600000))throw fail(409);
  const next=await query('SELECT teyza_registration.real_location_save($1,$2,$3,$4,$5,$6::uuid[],$7::jsonb,$8,$9) AS response',
   [...ids,g.contextHash,s.ids,JSON.stringify({...s.location,ownerAuthorityDeclared:true,duplicateReviewRequired:true}),kind,placeId]);
  if(next.location?.kind!==kind||next.location?.placeId!==placeId)throw fail(503);
  searchSessions.delete(g.intakeId);
  return summary(next);
 }
 async function command(action,idToken,confirm){
  if(confirm!==true)throw fail(400);
  const ids=await identity(idToken);
  const sql=action==='submit'?'SELECT teyza_registration.real_review_submit($1,$2,$3,$4,$5) AS response':'SELECT teyza_registration.real_capture_withdraw($1,$2,$3,$4,$5) AS response';
  const r=(await db.query(scopedSql(sql),[...ids,confirm])).rows[0]?.response;
  if(r?.status!==200||r.result?.businessApproved!==false)throw fail([400,403,409,429].includes(r?.status)?r.status:503);
  if(action==='withdraw'&&publicAdmission!==true)searchSessions.clear();
  // Public search sessions are owner-bound and expired sessions are pruned below.
  return r.result;
 }
 async function reviewStatus({idToken}){
  const ids=await identity(idToken);
  const r=(await db.query(scopedSql('SELECT teyza_registration.real_review_status($1,$2,$3,$4) AS response'),ids)).rows[0]?.response;
  if(r?.status!==200||r.result?.businessApproved!==false)throw fail([400,403,409,429].includes(r?.status)?r.status:503);
  return r.result;
 }
 return {status,upload,search,saveClaim,reviewStatus,submit:({idToken,confirm})=>command('submit',idToken,confirm),withdraw:({idToken,confirm})=>command('withdraw',idToken,confirm)};
}
module.exports={createRealEvidenceLocation};
