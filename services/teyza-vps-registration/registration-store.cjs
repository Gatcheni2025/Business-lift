'use strict';
// Trusted internal transaction adapter; NOT an HTTP router. An authenticated
// provider/session adapter must construct owner actors and trusted proofs.
// The pool needs a separately reviewed service role, not the staff gateway's
// broad database credentials. No live provider or outbox worker is enabled.
const crypto=require('node:crypto');
const P=require('./registration-policy.cjs');
const error=(message,status=409)=>Object.assign(new Error(message),{status});
const validToken=v=>Buffer.isBuffer(v)&&v.length===32;
const cleanId=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(v);
async function tx(pool,fn){
 const c=await pool.connect();
 try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}
 catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
async function getLocked(c,id){
 if(!cleanId(id))throw error('Invalid application.',400);
 const result=await c.query('SELECT record FROM teyza_registration.applications WHERE registration_id=$1 FOR UPDATE',[id]);
 if(result.rows.length!==1)throw error('Application not found.',404);
 return result.rows[0].record;
}
async function activeOwner(c,actor){
 if(actor?.kind!=='owner'||actor.sessionVerified!==true||actor.disabled!==false||
    !Object.hasOwn(P.PROVIDERS,actor.provider)||typeof actor.identityIssuer!=='string'||
    typeof actor.providerSubject!=='string')throw error('Verified owner session required.',403);
 const result=await c.query(
  'SELECT a.id::text AS id,a.email FROM teyza.accounts a JOIN teyza.identity_links l ON l.account_id=a.id WHERE a.id=$1::uuid AND l.issuer=$2 AND l.subject=$3 AND a.status=$4 AND a.email_verified FOR UPDATE OF a,l',
  [actor.ownerId,actor.identityIssuer,actor.providerSubject,'active']);
 if(result.rows.length!==1)throw error('Verified owner identity not found.',403);
 return result.rows[0];
}
function matchOwner(r,actor){
 if(r.ownerId!==actor.ownerId||r.account?.provider!==actor.provider||r.account?.subject!==actor.providerSubject)
  throw error('Sign in with the same account used during registration.',403);
}
async function createDraft(pool,actor,now=Date.now()){
 return tx(pool,async c=>{
  const owner=await activeOwner(c,actor);
  // Serialize creation per canonical account (activeOwner locks that row).
  // Never create a duplicate on failed lookup; historical identity reconciliation
  // and mapping are prerequisites before the provider adapter calls this.
  const found=await c.query('SELECT record FROM teyza_registration.applications WHERE owner_id=$1::uuid ORDER BY created_at DESC FOR UPDATE',[owner.id]);
  if(found.rows.length>1)throw error('Existing applications require support review.');
  if(found.rows.length===1){matchOwner(found.rows[0].record,actor);return {registrationId:found.rows[0].record.id,...P.wizardProgress(found.rows[0].record,actor,now)};}
  const r={id:crypto.randomUUID(),ownerId:owner.id,revision:1,evidenceRevision:1,status:'draft'};
  r.account={ownerId:r.ownerId,businessId:r.id,revision:1,recordedAt:now,provider:actor.provider,subject:actor.providerSubject,email:owner.email,emailVerified:true,disabled:false};
  if(!P.readiness(r,now).checks.account)throw error('Verified registration identity is incomplete.');
  await c.query('INSERT INTO teyza_registration.applications(registration_id,owner_id,revision,evidence_revision,status,source,record) VALUES($1,$2::uuid,1,1,$3,$4,$5::jsonb)',[r.id,r.ownerId,'draft','unknown',JSON.stringify(r)]);
  return {registrationId:r.id,...P.wizardProgress(r,actor,now)};
 });
}
// Only these narrowly scoped trusted adapter writes are permitted. A future
// correction transaction must invalidate dependent proofs; never replace the
// whole record with a client payload. Provider-specific proof creation is not
// implemented here.
const stepKeys=Object.freeze({phone:['phone'],whatsapp:['whatsapp'],business:['business'],selfie:['selfie'],frontage:['shopFront'],documents:['legal'],location:['location','claim'],services:['services'],membership:['plan'],verification:['voucher','card']});
async function storeVerifiedStep(pool,actor,{id,step,expected,proofs},now=Date.now()){
 return tx(pool,async c=>{
  await activeOwner(c,actor);
  const r=await getLocked(c,id);matchOwner(r,actor);
  P.authorizeStepWrite(r,actor,{step,expected},now);
  const keys=stepKeys[step];
  if(!keys||!proofs||typeof proofs!=='object'||Array.isArray(proofs)||!Object.keys(proofs).length||Object.keys(proofs).some(k=>!keys.includes(k)))throw error('Invalid trusted proof set.',400);
  const next=structuredClone(r);
  for(const [k,proof] of Object.entries(proofs)){
   if(!proof||typeof proof!=='object'||proof.ownerId!==r.ownerId||proof.businessId!==r.id||proof.revision!==r.evidenceRevision)throw error('Proof identity mismatch.');
   if(['selfie','shopFront','legal'].includes(k)){
    const match=await c.query("SELECT asset_id FROM teyza_registration.private_evidence WHERE asset_id=$1 AND registration_id=$2 AND evidence_revision=$3 AND kind=$4 AND scan_state='accepted' AND mime=$5 AND bytes=$6 FOR SHARE",[proof.assetId,r.id,r.evidenceRevision,proof.kind,proof.mime,proof.bytes]);
    if(match.rows.length!==1)throw error('Private evidence is not available for verification.');
    next.evidence={...next.evidence,[k]:proof};
   }else next[k]=proof;
  }
  next.revision++;
  const progress=P.wizardProgress(next,actor,now);
  if(progress.currentStep===step&&!(step==='membership'&&progress.waitingForVoucher))throw error('This step is not yet verified.');
  // Voucher requests pause at verification. No automatic fallback to billing.
  await persist(c,r,next);
  return {registrationId:r.id,...progress};
 });
}
async function persist(c,before,after){
 const out=await c.query('UPDATE teyza_registration.applications SET revision=$2,evidence_revision=$3,status=$4,record=$5::jsonb,updated_at=clock_timestamp(),submitted_at=COALESCE(submitted_at,CASE WHEN $4=$6 THEN clock_timestamp() ELSE NULL END) WHERE registration_id=$1 AND revision=$7',
  [before.id,after.revision,after.evidenceRevision,after.status,JSON.stringify(after),'pending_review',before.revision]);
 if(out.rowCount!==1)throw error('Application changed. Refresh before continuing.');
}
async function submit(pool,actor,{id,expected},now=Date.now()){
 return tx(pool,async c=>{
  await activeOwner(c,actor);
  const r=await getLocked(c,id);matchOwner(r,actor);
  const next=P.submit(r,actor,expected,now);
  await persist(c,r,next);
  return P.handoff(next,actor,now);
 });
}
async function adminQueue(pool,tokenHash,filter='all',offset=0){
 if(!validToken(tokenHash))throw error('Active Administrator session required.',403);
 return tx(pool,async c=>{
  const out=await c.query('SELECT teyza_registration.admin_queue($1::bytea,$2,$3) AS result',[tokenHash,filter,offset]);
  return out.rows[0].result;
 });
}
function identityKey(r){
 return crypto.createHash('sha256').update(JSON.stringify([r.business.province,r.business.name,r.location.address].map(s=>String(s).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()))).digest('hex');
}
async function review(pool,tokenHash,{id,expected,decision,checks,reason},now=Date.now()){
 if(!validToken(tokenHash))throw error('Active Administrator session required.',403);
 return tx(pool,async c=>{
  const who=await c.query('SELECT teyza_registration.active_admin($1::bytea)::text AS id',[tokenHash]);
  const staffId=who.rows[0]?.id;
  if(!staffId)throw error('Active Administrator session required.',403);
  const r=await getLocked(c,id);
  const actor={kind:'staff',role:'admin',scope:'full',sessionVerified:true,disabled:false,staffId,ownerId:staffId};
  const {record,events}=P.decide(r,actor,{expected,decision,checks,reason},now);
  if(decision==='approve'){
   await c.query('INSERT INTO teyza_registration.approved_claims(registration_id,directory_place_id,identity_key) VALUES($1,$2,$3)',[r.id,r.claim.kind==='existing'?r.claim.placeId:null,identityKey(r)]);
   if(r.plan.mode==='voucher')await c.query('INSERT INTO teyza_registration.consumed_vouchers(reservation_id,registration_id) VALUES($1,$2)',[r.voucher.reservationId,r.id]);
  }
  await persist(c,r,record);
  await c.query('INSERT INTO teyza_registration.review_audit(registration_id,actor_id,revision,decision,review_checks,reason) VALUES($1,$2::uuid,$3,$4,$5::jsonb,$6)',[r.id,staffId,record.revision,decision,JSON.stringify(decision==='approve'?record.approval.checks:{}),decision==='approve'?null:reason]);
  for(const event of events)await c.query('INSERT INTO teyza_registration.outbox(event_key,registration_id,kind,payload) VALUES($1,$2,$3,$4::jsonb)',[event.key,r.id,event.kind,JSON.stringify(event)]);
  return {registrationId:r.id,status:record.status,revision:record.revision,eventsHeld:events.length};
 });
}
// This lookup never creates an account or application. Historical status
// must be supplied by a trusted, reconciled server-side source, not the client.
async function readOwnerStatus(pool,actor,{checkHistoricalRegistration}={},now=Date.now()){
 const result=await tx(pool,async c=>{
  const owner=await activeOwner(c,actor);
  const out=await c.query('SELECT record FROM teyza_registration.applications WHERE owner_id=$1::uuid ORDER BY created_at DESC LIMIT 2',[owner.id]);
  if(out.rows.length>1)return {schema:1,status:'account_review'};
  if(out.rows.length===1){
   const r=out.rows[0].record;matchOwner(r,actor);
   return {schema:1,status:P.ownerLoginStatus(r,actor,now).status};
  }
  return null;
 });
 if(result)return result;
 if(typeof checkHistoricalRegistration!=='function')return {schema:1,status:'unavailable'};
 const history=await checkHistoricalRegistration(actor);
 if(history?.complete!==true||typeof history.hasRegistration!=='boolean')return {schema:1,status:'unavailable'};
 if(history.hasRegistration)return {schema:1,status:'account_review'};
 // Recheck after the separate historical lookup to avoid a false negative
 // if a draft was created while that lookup was running.
 return tx(pool,async c=>{
  const owner=await activeOwner(c,actor);
  const out=await c.query('SELECT record FROM teyza_registration.applications WHERE owner_id=$1::uuid ORDER BY created_at DESC LIMIT 2',[owner.id]);
  if(out.rows.length>1)return {schema:1,status:'account_review'};
  if(out.rows.length===1){const r=out.rows[0].record;matchOwner(r,actor);
   return {schema:1,status:P.ownerLoginStatus(r,actor,now).status};}
  return {schema:1,status:'not_registered',registrationHistoryChecked:true};
 });
}
// Read-only gateway view. No locks or write privileges on the staff/account
// schema are required. The role still needs narrowly reviewed read grants.
async function readRegistration(pool,actor,{receipt=false}={},now=Date.now()){
 if(actor?.kind!=='owner'||actor.sessionVerified!==true||actor.disabled!==false||
    !Object.hasOwn(P.PROVIDERS,actor.provider)||typeof actor.identityIssuer!=='string'||
    !cleanId(actor.providerSubject))throw error('Verified owner session required.',403);
 const c=await pool.connect();
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const owners=await c.query(
   'SELECT a.id::text AS id FROM teyza.accounts a JOIN teyza.identity_links l ON l.account_id=a.id WHERE a.id=$1::uuid AND l.issuer=$2 AND l.subject=$3 AND a.status=$4 AND a.email_verified',
   [actor.ownerId,actor.identityIssuer,actor.providerSubject,'active']);
  if(owners.rows.length!==1)throw error('Verified owner identity not found.',403);
  const rows=await c.query('SELECT record FROM teyza_registration.applications WHERE owner_id=$1::uuid ORDER BY created_at DESC LIMIT 2',[owners.rows[0].id]);
  if(rows.rows.length>1)throw error('Existing applications require support review.');
  let result=null;
  if(rows.rows.length===1){
   const r=rows.rows[0].record;matchOwner(r,actor);
   if(receipt)result=P.handoff(r,actor,now);
   else{
    const progress=P.wizardProgress(r,actor,now);
    const phone=r.phone?.number;
    result={registrationId:r.id,...progress,details:{
     legalType:r.business?.legalType??null,
     planMode:r.plan?.mode??null,
     businessName:r.business?.name??null,
     businessAddress:r.location?.address??null,
     maskedPhone:typeof phone==='string'&&/^\+27\d{9}$/.test(phone)?'+27 ••• •• '+phone.slice(-4):null
    }};
   }
  }
  await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
module.exports={createDraft,storeVerifiedStep,submit,adminQueue,review,readOwnerStatus,readRegistration};
