'use strict';
const crypto=require('node:crypto');
const {openEvidence}=require('./real-evidence-crypto.cjs');
const {searchDirectoryCandidates}=require('./directory-claim.cjs');
const {PROVINCES}=require('./registration-policy.cjs');
const fail=status=>Object.assign(Error('Private evidence review unavailable'),{status});
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[a-f0-9]{12}$/.test(x);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const revision=x=>Number.isSafeInteger(x)&&x>0&&x<2147483647;
const checks=['ownerIdentity','phone','selfie','frontage','legal','location','claimAuthority','duplicateReview'];
function createRealAdmin({db,keyForVersion,searchDirectory=searchDirectoryCandidates}){
 if(!db||typeof keyForVersion!=='function')throw Error('Private review dependencies required');
 async function query(sql,args){
  const r=(await db.query(sql,args)).rows[0]?.response;
  if(r?.status!==200)throw fail([400,403,404,409,429].includes(r?.status)?r.status:503);
  return r.result;
 }
 const command=(token,action,id,rev,asset,decision,checked,reason)=>query('SELECT teyza_registration.real_review_admin($1,$2,$3::uuid,$4,$5::uuid,$6,$7,$8) AS response',[token,action,id,rev,asset,decision,checked,reason]);
 return async function admin(tokenHash,action,input){
  if(!Buffer.isBuffer(tokenHash)||tokenHash.length!==32)throw fail(403);
  if(action==='grant'){
   if(!exact(input,['id','confirmedConsent'])||!uuid(input.id)||input.confirmedConsent!==true)throw fail(400);
   return query('SELECT teyza_registration.real_capture_grant($1,$2::uuid,$3::uuid,$4) AS response',[tokenHash,input.id,crypto.randomUUID(),true]);
  }
  if(action==='review'&&['location_lookup','location_resolve'].includes(input?.decision)){
   const resolve=input.decision==='location_resolve';
   const base=['id','revision','decision','latitude','longitude'];
   if(!exact(input,resolve?[...base,'kind','placeId','ownerConfirmedClaim','reason']:base)||!uuid(input.id)||!revision(input.revision)||
    !Number.isFinite(input.latitude)||input.latitude< -35||input.latitude> -22||!Number.isFinite(input.longitude)||input.longitude<16||input.longitude>33)throw fail(400);
   if(resolve&&(!['new','existing'].includes(input.kind)||(input.kind==='existing'?typeof input.placeId!=='string'||!/^ovt_[a-f0-9]{64}$/.test(input.placeId):input.placeId!==null)||
    typeof input.ownerConfirmedClaim!=='boolean'||typeof input.reason!=='string'||input.reason.trim().length<8||input.reason.length>500||/[\x00-\x1f\x7f]/.test(input.reason)))throw fail(400);
   const ctx=await command(tokenHash,'location_context',input.id,input.revision,null,null,false,null);
   if(ctx?.id!==input.id||ctx.revision!==input.revision||!['new','existing'].includes(ctx.claimKind)||typeof ctx.snapshotHash!=='string'||!/^[a-f0-9]{64}$/.test(ctx.snapshotHash))throw fail(409);
   const found=await searchDirectory(ctx.name,{latitude:input.latitude,longitude:input.longitude});
   if(found?.searchCompleted!==true||!Array.isArray(found.candidates))throw fail(503);
   if(!resolve)return {candidates:found.candidates,claimKind:ctx.claimKind,placeId:ctx.placeId,businessApproved:false};
   if(ctx.claimKind==='existing'&&(input.kind!=='existing'||input.placeId!==ctx.placeId))throw fail(409);
   if(input.kind==='existing'){
    if(!found.candidates.some(c=>c.placeId===input.placeId)||(ctx.claimKind==='new'&&input.ownerConfirmedClaim!==true))throw fail(409);
   }else if(found.candidates.some(c=>c.suggested))throw fail(409);
   const data={latitude:input.latitude,longitude:input.longitude,kind:input.kind,placeId:input.placeId,ownerConfirmedClaim:input.ownerConfirmedClaim,reason:input.reason.trim(),snapshotHash:ctx.snapshotHash};
   return command(tokenHash,'resolve_location',input.id,input.revision,null,null,true,JSON.stringify(data));
  }
  if(action==='review'&&input?.decision==='issue_welcome_voucher'){
   if(!exact(input,['id','decision'])||!uuid(input.id))throw fail(400);
   return query('SELECT teyza_registration.admin_issue_welcome_voucher($1,$2::uuid) AS response',[tokenHash,input.id]);
  }
  if(action==='review'&&input?.decision==='accept_saved_address'){
   if(!exact(input,['id','revision','decision','checks','province','note'])||!uuid(input.id)||!revision(input.revision)||
    !exact(input.checks,checks)||checks.some(k=>input.checks[k]!==true)||!PROVINCES.includes(input.province)||
    typeof input.note!=='string'||input.note.trim().length<8||input.note.length>500||/[\x00-\x1f\x7f]/.test(input.note))throw fail(400);
   return command(tokenHash,'accept_saved_address',input.id,input.revision,null,'evidence_accepted',true,JSON.stringify({province:input.province,note:input.note.trim()}));
  }
  let id=null,rev=null,asset=null,decision=null,complete=false,reason=null;
  if(action==='list'){if(!exact(input,[]))throw fail(400);}
  else if(action==='view'){
   if(!exact(input,['id','revision','assetId'])||!uuid(input.id)||!uuid(input.assetId)||!revision(input.revision))throw fail(400);
   ({id,revision:rev,assetId:asset}=input);
  }else if(action==='review'){
   if(!exact(input,['id','revision','decision','checks','reason'])||!uuid(input.id)||!revision(input.revision)||
    !['evidence_accepted','needs_correction','rejected'].includes(input.decision)||!exact(input.checks,checks)||checks.some(k=>typeof input.checks[k]!=='boolean'||(input.decision==='evidence_accepted'&&input.checks[k]!==true))||
    typeof input.reason!=='string'||input.reason.trim().length<3||input.reason.length>500||/[\x00-\x1f\x7f]/.test(input.reason))throw fail(400);
   ({id,revision:rev,decision,reason}=input);complete=checks.every(k=>input.checks[k]===true);
  }else throw fail(404);
  const r=await command(tokenHash,action,id,rev,asset,decision,complete,reason);
  if(action!=='view')return r;
  if(r?.intakeId!==id||r.assetId!==asset||!Number.isInteger(r.keyVersion)||typeof r.ciphertext!=='string'||r.ciphertext.length>14500000)throw fail(503);
  const plain=openEvidence({version:1,iv:Buffer.from(r.iv,'hex'),tag:Buffer.from(r.tag,'hex'),ciphertext:Buffer.from(r.ciphertext,'base64'),bytes:r.bytes},
   {intakeId:id,assetId:asset,contextHash:r.contextHash,kind:r.kind,keyVersion:r.keyVersion},keyForVersion(r.keyVersion));
  try{
   const ack=await command(tokenHash,'ack_view',id,rev,asset,null,false,null);
   if(ack?.recorded!==true)throw fail(503);
   return {mime:'image/jpeg',bytes:plain};
  }catch(e){plain.fill(0);throw e;}
 };
}
module.exports={createRealAdmin,checks};
