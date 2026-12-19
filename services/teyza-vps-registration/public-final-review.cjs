'use strict';
// Trusted server-side bridge; no caller-supplied proof, payment or owner ID.
// Historical reconciliation must be backed by a complete accepted source.
const crypto=require('node:crypto');
const {searchDirectoryCandidates}=require('./directory-claim.cjs');
const P=require('./registration-policy.cjs');
const {reviewChecksForMode,assertNativeHistory}=require('./agent-assist/native-final-review-policy.cjs');
const fail=status=>Object.assign(Error('Final registration review unavailable'),{status});
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function createFinalReview({db,checkHistoricalRegistration,checkNativeHistory=null,fetchImpl=globalThis.fetch,enabled=false}={}){
 if(!db||typeof checkHistoricalRegistration!=='function')throw Error('Final review dependencies required');
 async function query(sql,args){
  const step=sql.includes('public_final_admin_context')?'context':(sql.includes('public_final_admin_review')||sql.includes('public_final_admin_migration_review'))?'decision':'queue';
  let r;try{r=(await db.query(sql,args)).rows[0]?.response;}catch(e){
   if(step!=='queue')console.error('TEYZA_FINAL_REVIEW_FAILED stage='+step+' db='+(/^[0-9A-Z]{5}$/.test(e?.code||'')?e.code:'unavailable'));
   throw e;
  }
  if(r?.status!==200){
   const status=[400,403,404,409,429].includes(r?.status)?r.status:503;
   if(step!=='queue')console.error('TEYZA_FINAL_REVIEW_FAILED stage='+step+' http='+status);
   throw fail(status);
  }
  return r.result;
 }
 return async function review(identity,token,action,input){
  if(enabled!==true)throw fail(404);
  if(identity?.role!=='admin'||identity.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403);
  const digest=crypto.createHash('sha256').update(token).digest();
  if(action==='list'){
   if(!exact(input,['offset'])||!Number.isSafeInteger(input.offset)||input.offset<0||input.offset>1000000)throw fail(400);
   return query('SELECT teyza_registration.public_final_admin_queue($1,$2) AS response',[digest,input.offset]);
  }
  if(action!=='decide'||!(exact(input,['id','revision','decision','checks','reason'])||exact(input,['id','revision','decision','checks','reason','migrationConfirmed']))||!uuid(input.id)||!Number.isSafeInteger(input.revision)||input.revision<1||
   !['approve','needs_correction','reject'].includes(input.decision)||typeof input.reason!=='string'||input.reason.trim().length<8||input.reason.length>500||/[\x00-\x1f\x7f]/.test(input.reason))throw fail(400);
  const approve=input.decision==='approve';
  const migration=input.migrationConfirmed===true;
  if(Object.hasOwn(input,'migrationConfirmed')&&(!migration||!approve||input.reason.trim().length<12))throw fail(400);
  if(approve&&!['card','agent_free'].some(mode=>{const keys=reviewChecksForMode(mode,P.REVIEW_CHECKS);return exact(input.checks,keys)&&keys.every(k=>input.checks[k]===true);}))throw fail(400);
  if(!approve&&!exact(input.checks,[]))throw fail(400);
  let snapshot=null,distance=null,history=false;
  if(approve){
   const ctx=await query('SELECT teyza_registration.public_final_admin_context($1,$2::uuid,$3) AS response',[digest,input.id,input.revision]);
   if(ctx?.id!==input.id||ctx.revision!==input.revision||ctx.evidenceReviewerMatches!==true||typeof ctx.snapshotHash!=='string'||!/^[a-f0-9]{64}$/.test(ctx.snapshotHash))throw fail(409);
   const required=reviewChecksForMode(ctx.mode,P.REVIEW_CHECKS);
   if(!exact(input.checks,required)||required.some(k=>input.checks[k]!==true))throw fail(400);
   const native=ctx.mode==='agent_free';
   if(native&&migration)throw fail(409);
   const nativeHistory=checkNativeHistory??(x=>query('SELECT teyza_agent_assist.native_free_admin_history($1,$2::uuid,$3,$4,$5,$6) AS response',[x.tokenHash,x.intakeId,x.revision,x.snapshotHash,x.note,x.confirm]));
   const h=native?await assertNativeHistory({ctx,checkNativeHistory:nativeHistory,tokenHash:digest,note:input.reason}):
    await checkHistoricalRegistration({firebaseUid:ctx.firebaseUid,providerId:ctx.provider,providerSubject:ctx.providerSubject,email:ctx.verifiedEmail,placeId:ctx.placeId});
   // The legacy record remains a historical match. Only the database can
   // classify a verified, unpaid pending seller as eligible to continue.
   let pendingContinuation=false;
   if(h?.complete===true&&h.hasRegistration===true&&h.identityConflict===false){
    try{
     pendingContinuation=(await db.query('SELECT teyza_registration.pending_legacy_registration_allowed($1::uuid) AS allowed',[input.id])).rows[0]?.allowed===true;
    }catch(e){console.error('TEYZA_FINAL_REVIEW_FAILED stage=historical_continuation db='+(/^[0-9A-Z]{5}$/.test(e?.code||'')?e.code:'unavailable'));throw e;}
   }
   if(migration){
    if(h?.complete!==true||h.hasRegistration!==true||pendingContinuation||(await db.query('SELECT teyza_registration.legacy_migration_approval_ready($1::uuid) AS allowed',[input.id])).rows[0]?.allowed!==true)throw fail(409);
   }else if(h?.complete!==true||(h.hasRegistration!==false&&!pendingContinuation)||h.identityConflict!==false){console.error('TEYZA_FINAL_REVIEW_FAILED stage=historical_check reason='+(h?.complete!==true?'inventory_unavailable_or_stale':'existing_account_or_identity_conflict'));throw fail(409);}
   const addressOnly=ctx.location?.addressReviewAccepted===true&&ctx.location?.mapPublicationPending===true;
   if(addressOnly){
    if(ctx.claimKind!=='new'||ctx.placeId!==null||!['card','voucher','agent_free'].includes(ctx.mode))throw fail(409);
   }else{
    const found=await searchDirectoryCandidates(ctx.name,ctx.location,{fetchImpl});
    if(ctx.claimKind==='existing'){
     const match=found.candidates.find(x=>x.placeId===ctx.placeId);
     if(!match)throw fail(409);distance=match.distanceM;
    }else if(ctx.claimKind!=='new'||ctx.placeId!==null||found.candidates.some(x=>x.suggested))throw fail(409);
   }
   history=true;snapshot=ctx.snapshotHash;
  }
  if(migration)return query('SELECT teyza_registration.public_final_admin_migration_review($1,$2::uuid,$3,$4::jsonb,$5,$6,$7) AS response',[digest,input.id,input.revision,JSON.stringify(input.checks),input.reason.trim(),snapshot,distance]);
  return query('SELECT teyza_registration.public_final_admin_review($1,$2::uuid,$3,$4,$5::jsonb,$6,$7,$8,$9) AS response',
   [digest,input.id,input.revision,input.decision,JSON.stringify(input.checks),input.reason.trim(),history,snapshot,distance]);
 };
}
module.exports={createFinalReview};

