'use strict';
// Explicit release controls. Never infer production readiness from a pilot,
// an approved agent, a provider sender being online, or an open socket.
const base=new Set(['agent_setup','agent_login','agent_me','agent_logout']);
const owner=new Set(['agent_list','create','owner_otp','owner_password_setup','owner_password_ticket','owner_password_login','owner_login_otp_start','owner_login_otp_confirm','owner_status','owner_trial_begin','owner_trial_cancel','owner_trial_submit','owner_review_context','owner_review_submit','owner_free_final_submit']);
const fail=(status,message)=>({status,result:{schema:1,message}});
function createOwnerReleaseGate({handle,pilot,releaseReady,enrollmentReady=async()=>false,approvedHandle=null}={}){
 if(typeof handle!=='function'||typeof pilot!=='function'||typeof releaseReady!=='function'||typeof enrollmentReady!=='function')throw Error('Explicit native release dependencies required');
 async function full(){try{return await releaseReady()===true;}catch{return false;}}
 async function enrollment(){try{return await enrollmentReady()===true;}catch{return false;}}
 async function enabled(){return await enrollment()||await full();}
 return async request=>{
  const action=request?.action;
  if(action==='owner_location')return typeof approvedHandle==='function'?approvedHandle(request):fail(403,'Location confirmation unavailable.');
  if(action==='owner_logout')return handle(request);
  if(action==='readiness'){
   if(!await enabled()){
    const r=await pilot(request);
    return typeof approvedHandle==='function'&&r?.status===200&&r.result?.agentLoginEnabled===true?{...r,result:{...r.result,approvedOwnerLoginEnabled:true}}:r;
   }
   const r=await handle(request);
   const ready=r?.status===200&&r.result?.agentLoginEnabled===true&&r.result?.enabled===true&&r.result?.ownerLoginEnabled===true;
   if(!ready)return pilot(request);
   return {status:200,result:{schema:1,native:true,agentLoginEnabled:true,enabled:true,ownerLoginEnabled:true,pilotEnabled:false,approvalEnabled:true,ownerCommerceEnabled:await full(),paymentMode:'agent_free_listing_optional_selling'}};
  }
  if(!base.has(action)&&!owner.has(action))return fail(404,'Route unavailable.');
  if(!await enabled()){
   const r=await pilot(request);
   // Existing password-backed, canonically approved accounts can read their
   // profile after the pilot expires. Never admit owners or unlock selling.
   if(typeof approvedHandle==='function'&&['owner_password_login','owner_status'].includes(action)&&[403,503].includes(r?.status))return approvedHandle(request);
   return r;
  }
  if(action==='create'&&request.body?.legalType!=='individual')return fail(400,'Company registration requires additional documents. Use the existing company registration process or contact Teyza.');
  const r=await handle(request);
  if(action==='agent_me'&&r?.status===200)return {...r,result:{...r.result,registrationAllowed:r.result.state==='approved'}};
  return r;
 };
}
module.exports={createOwnerReleaseGate};
