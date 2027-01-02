'use strict';
const {createHash,randomBytes}=require('node:crypto');
const {createSocialBillingVerifier}=require('./native-billing-social.cjs');
const shape=/^vps1\.[A-Za-z0-9_-]{43}$/;
const proofShape=/^[A-Za-z0-9_-]{43}$/;
const referenceShape=/^TZG-[a-f0-9]{32}$/;
const email=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const TERMS='teyza-selling-r99-monthly-v1';
const actions=new Set(['native_business_status','native_billing_begin','native_billing_confirm','native_billing_social_begin','native_billing_social_finish','native_selling_start','native_selling_status','native_selling_verify','native_selling_manage','native_selling_trial_cancel']);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const digest=v=>createHash('sha256').update(v).digest('hex');
const fail=status=>({status,result:{schema:1,message:status===409?'Complete billing verification or contact Teyza for review.':'Business selling unavailable.'}});
const ok=r=>({status:200,result:{schema:1,...r}});
function createNativeCommerceRoute({db,selling,sendBillingProof,verifySocial=createSocialBillingVerifier(),ready=()=>false}={}){
 if(typeof db?.query!=='function'||!['startNative','statusNative','verifyNative','manageNative'].every(k=>typeof selling?.[k]==='function')||
 typeof sendBillingProof!=='function'||typeof ready!=='function')throw Error('Private native commerce dependencies required');
 const query=async(sql,args)=>(await db.query(sql,args)).rows[0]?.response;
 const get=(r)=>{if(r?.status!==200||r.result?.schema!==1)throw Object.assign(Error('Native commerce unavailable'),{status:r?.status===200?503:r?.status});return r.result;};
 return async({action,bearer,body={}}={})=>{
  try{
   if(!actions.has(action))return fail(404);
   if(ready()!==true)return fail(503);
   if(typeof bearer!=='string'||!shape.test(bearer))return fail(401);
   const hash=digest(bearer);
   if(action==='native_business_status'){
    if(!exact(body,[]))return fail(400);
    const r=get(await query('SELECT teyza_registration.native_billing_status_route($1) AS response',[hash]));
    if(r.listingMonthlyCents!==0||r.sellingMonthlyCents!==9900||r.currency!=='ZAR'||r.termsVersion!==TERMS)return fail(503);
    return ok({...r,billingSocialProviders:['google','apple']});
   }
   if(action==='native_billing_begin'){
    if(!exact(body,['email'])||typeof body.email!=='string'||body.email.length>254||!email.test(body.email.trim()))return fail(400);
    const to=body.email.trim().toLowerCase(),token=randomBytes(32).toString('base64url');
    get(await query('SELECT teyza_registration.native_billing_begin_route($1,$2,$3) AS response',[hash,to,digest(token)]));
    // The independent mail relay checks the digest and exact destination
    // against the database. No proof or link appears in the HTTP response.
    const accepted=await sendBillingProof({to,token});
    return accepted===true?ok({deliveryAccepted:true}):fail(503);
   }
   if(action==='native_billing_confirm'){
    if(!exact(body,['token'])||typeof body.token!=='string'||!proofShape.test(body.token))return fail(400);
    return ok(get(await query('SELECT teyza_registration.native_billing_confirm_route($1,$2) AS response',[hash,digest(body.token)])));
   }
   if(action==='native_billing_social_begin'){
    if(!exact(body,['provider'])||!['google','apple'].includes(body.provider))return fail(400);
    const nonce=randomBytes(32).toString('base64url');
    get(await query('SELECT teyza_registration.native_billing_social_begin_route($1,$2,$3) AS response',[hash,body.provider,digest(nonce)]));
    return ok({nonce});
   }
   if(action==='native_billing_social_finish'){
    if(!exact(body,['provider','nonce','idToken'])||!['google','apple'].includes(body.provider)||
       typeof body.nonce!=='string'||!proofShape.test(body.nonce)||typeof body.idToken!=='string'||body.idToken.length>12000)return fail(400);
    const context=get(await query('SELECT teyza_registration.native_billing_social_context_route($1,$2,$3) AS response',[hash,body.provider,digest(body.nonce)]));
    const proof=await verifySocial({provider:body.provider,nonce:body.nonce,idToken:body.idToken,issuedAt:context.issuedAt});
    return ok(get(await query('SELECT teyza_registration.native_billing_social_finish_route($1,$2,$3,$4,$5) AS response',[hash,body.provider,digest(body.nonce),proof.email,proof.proofHash])));
   }
   if(action==='native_selling_start'){
    if(!exact(body,['confirm','recurringConsent','termsVersion'])||body.confirm!==true||body.recurringConsent!==true||body.termsVersion!==TERMS)return fail(400);
    return ok(await selling.startNative(hash,body));
   }
   if(!exact(body,['reference'])||typeof body.reference!=='string'||!referenceShape.test(body.reference))return fail(400);
   if(action==='native_selling_trial_cancel'){
    if(typeof selling.cancelNative!=='function')return fail(503);
    return ok(await selling.cancelNative(hash,body.reference));
   }
   const method={native_selling_status:'statusNative',native_selling_verify:'verifyNative',native_selling_manage:'manageNative'}[action];
   return ok(await selling[method](hash,body.reference));
  }catch(e){return fail([400,401,403,404,409,429].includes(e?.status)?e.status:503);}
 };
}
module.exports={createNativeCommerceRoute,nativeCommerceActions:actions};
