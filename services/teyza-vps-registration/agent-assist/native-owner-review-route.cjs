'use strict';
const {createHash}=require('node:crypto');
const actions=new Set(['owner_trial_begin','owner_trial_cancel','owner_trial_submit','owner_review_context','owner_review_submit','owner_free_final_submit']);
const shape=/^vps1\.[A-Za-z0-9_-]{43}$/;
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const fail=status=>({status,result:{schema:1,message:status===409?'Complete the current verification steps, then try again.':'Owner review unavailable.'}});
const text=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&/^[a-z_]+$/.test(s);
function createOwnerReviewRoute({pool,sessions,trial181=null,ready=()=>false}={}){
 if(typeof pool?.query!=='function'||typeof sessions?.verify!=='function'||typeof ready!=='function')throw Error('Private owner review dependencies required');
 return async({action,bearer,body={}}={})=>{
  if(!actions.has(action))return fail(404);
  if(ready()!==true)return fail(503);
  try{
   if(typeof bearer!=='string'||!shape.test(bearer))return fail(401);
   const s=await sessions.verify(bearer,'owner');
   if(s?.kind!=='owner'||!Number.isInteger(s.credentialVersion)||s.credentialVersion<1||s.proofId!==null)return fail(401);
   const digest=createHash('sha256').update(bearer).digest('hex');
   if(trial181&&(!trial181.scoped||await trial181.scoped(s.uid))){
    // Scoped, isolated pilot. Never fall back to free terms for an enrolled owner.
    return await trial181.owner({uid:s.uid,digest,action,body});
   }
   if(action.startsWith('owner_trial_'))return fail(403);
   let query,args;
   if(action==='owner_review_context'){
    if(!exact(body,[]))return fail(400);
    query='SELECT teyza_agent_assist.native_free_owner_review_context($1) AS response';args=[digest];
   }else if(action==='owner_review_submit'){
    if(!exact(body,['contextHash','category','businessType','whatsapp','serviceConsent','termsVersion','genuine','publicationConsent','ownerAuthority'])||
      !/^[a-f0-9]{64}$/.test(body.contextHash??'')||!text(body.category,20)||!text(body.businessType,80)||
      !['same','none'].includes(body.whatsapp)||typeof body.serviceConsent!=='boolean'||(body.whatsapp==='none'&&body.serviceConsent)||
      body.termsVersion!=='agent-free-owner-review-v1'||body.genuine!==true||body.publicationConsent!==true||body.ownerAuthority!==true)return fail(400);
    query='SELECT teyza_agent_assist.native_free_owner_review_submit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS response';
    args=[digest,body.contextHash,body.category,body.businessType,body.whatsapp,body.serviceConsent,body.termsVersion,true,true,true];
   }else{
    if(!exact(body,['revision','termsVersion','confirm'])||!Number.isSafeInteger(body.revision)||body.revision<1||
      body.termsVersion!=='agent-free-listing-v1'||body.confirm!==true)return fail(400);
    query='SELECT teyza_agent_assist.native_free_final_submit($1,$2,$3,$4) AS response';args=[digest,body.revision,body.termsVersion,true];
   }
   const r=(await pool.query(query,args)).rows[0]?.response;
   if(r?.status!==200)return fail([400,401,403,409,429].includes(r?.status)?r.status:503);
   if(r.result?.schema!==1)return fail(503);
   if(action!=='owner_review_context'&&(r.result.state!=='pending_review'||r.result.businessApproved!==false||r.result.paymentEnabled===true))return fail(503);
   if(action==='owner_free_final_submit'&&r.result.listingMonthlyCents!==0)return fail(503);
   return r;
  }catch(e){return fail([400,401,403,409,429].includes(e?.status)?e.status:503);}
 };
}
module.exports={createOwnerReviewRoute,ownerReviewActions:actions};
