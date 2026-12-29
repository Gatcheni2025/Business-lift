'use strict';
const {createHash}=require('node:crypto');
const {createNativeSessions}=require('./native-session.cjs');
const {createNativeAgentAuth,createPgNativeAgentRepository}=require('./native-agent-auth.cjs');
const {createNativeRegistration}=require('./native-registration.cjs');
const {createNativeHttp}=require('./native-http.cjs');
const {createTwilioVerify}=require('./twilio-verify.cjs');
const {createWhatsAppNotifications}=require('./native-whatsapp.cjs');
const {createPgPendingRegistration}=require('./native-case-repository.cjs');
const {createPasswordTickets}=require('./native-password-ticket.cjs');
const {createNativeOwnerLogin}=require('./native-owner-login.cjs');
const {createOwnerReviewRoute,ownerReviewActions}=require('./native-owner-review-route.cjs');
// For a PRIVATE pending-owner pilot only. Do not expose this runtime publicly
// or interpret its readiness as completed evidence, canonical owner or payment
// integration. Default gate remains disabled.
async function createNativePendingRuntime({pool,secret,twilio,trial181=null,inviteSms=null,agentEnabled=()=>false,pendingPilotReady=()=>false,ownerReviewReady=()=>false,requestSource}={}){
 if(!pool||typeof pool.query!=='function'||typeof agentEnabled!=='function'||typeof pendingPilotReady!=='function'||
 typeof requestSource!=='function'||!(/^[a-f0-9]{64}$/.test(secret??'')))throw Error('Native runtime dependencies required');
 if(!/^AC[0-9a-fA-F]{32}$/.test(twilio?.accountSid??'')||!/^VA[0-9a-fA-F]{32}$/.test(twilio?.serviceSid??'')||
 !/^VA[0-9a-fA-F]{32}$/.test(twilio?.directVerifyServiceSid??'')||!/^VA[0-9a-fA-F]{32}$/.test(twilio?.pilotVerifyServiceSid??'')||
 twilio.serviceSid===twilio.directVerifyServiceSid||twilio.serviceSid===twilio.pilotVerifyServiceSid)throw Error('Dedicated Verify migration must be validated');
 const otp=createTwilioVerify({...twilio,approvedConfiguration:true});
 if(await otp.preflight()!==true)throw Error('Twilio metadata preflight failed');
 let notifications=null;
 // Keep working SMS and agent sign-in available if WhatsApp metadata fails.
 if(twilio.whatsapp){
  try{const candidate=createWhatsAppNotifications({...twilio,config:twilio.whatsapp});if(await candidate.preflight())notifications=candidate;}catch{}
  console.log(notifications?'Native WhatsApp templates and sender verified; Verify manages SMS fallback.':'Native WhatsApp unavailable; SMS remains active.');
 }
 const query=async(s,p)=>(await pool.query(s,p)).rows[0]?.response;
 const agents=createPgNativeAgentRepository(pool);
 const ready=()=>agentEnabled()===true&&pendingPilotReady()===true;
 const p=createPgPendingRegistration(pool,secret,{ready});
 const sessions=createNativeSessions({store:p.store,ownerEligible:p.eligible,agentEligible:agents.eligible});
 const auth=await createNativeAgentAuth({repository:agents,sessions,secret,ready:agentEnabled});
 const ownerLogin=await createNativeOwnerLogin({sessions,repository:p.repository,otp,secret,ownerEligible:p.eligible,verifiedPhone:p.verifiedPhone,approvedOwnerEligible:uid=>query('SELECT teyza_agent_assist.native_approved_owner_127($1) AS response',[uid]),ready});
 const passwordTickets=notifications?.welcomeLink===true?createPasswordTickets({pool,secret}):null;
 const dispatch=createNativeRegistration({sessions,agentAuth:auth,agentProfile:uid=>query('SELECT teyza_agent_assist.native_agent_profile($1) AS response',[uid]),agentRepository:p.repository,ownerLogin,ownerAdmission:p.ownerAdmission,otp,notifications,passwordTickets,inviteSms,secret,agentReady:agentEnabled,registrationReady:ready});
 const review=createOwnerReviewRoute({pool,sessions,trial181,ready:()=>ready()&&ownerReviewReady()===true});
 let ownerHashBusy=0;
 const handle=async request=>{
  if(ownerReviewActions.has(request?.action))return review(request);
  if(!['owner_password_setup','owner_password_login','owner_password_ticket'].includes(request?.action))return dispatch(request);
  if(ownerHashBusy>=3)return {status:429,result:{schema:1,message:'Please wait and try again.'}};
  ownerHashBusy++;
  try{return await dispatch(request);}finally{ownerHashBusy--;}
 };
 const approvedHandle=async request=>{
  const generic={status:401,result:{schema:1,message:'Sign-in could not be verified.'}};
  try{
   const {action,bearer,body={},requestKey}=request;
   if(action==='owner_password_login'){
    if(!body||Object.keys(body).length!==2||!Object.hasOwn(body,'mobile')||!Object.hasOwn(body,'password'))return generic;
    if(ownerHashBusy>=3)return {status:429,result:{schema:1,message:'Please wait and try again.'}};
    ownerHashBusy++;try{return await ownerLogin.password({...body,requestKey,approvedOnly:true});}finally{ownerHashBusy--;}
   }
   if(action==='owner_location'){
    const s=await sessions.verify(bearer,'owner');
    if(!s.credentialVersion||s.proofId!=null||await query('SELECT teyza_agent_assist.native_approved_owner_127($1) AS response',[s.uid])!==true)return generic;
    const keys=Object.keys(body);
    if(keys.length!==0&&(keys.length!==2||!Object.hasOwn(body,'capture')||!Object.hasOwn(body,'address')||!body.capture||!body.address))return {status:400,result:{schema:1,message:'Invalid location capture.'}};
    const r=await query('SELECT teyza_agent_assist.native_owner_location_128($1,$2::jsonb,$3::jsonb) AS response',[createHash('sha256').update(bearer).digest('hex'),keys.length?JSON.stringify(body.capture):null,keys.length?JSON.stringify(body.address):null]);
    return r?.status===200?{status:200,result:{schema:1,...r.result}}:{status:[400,403,409].includes(r?.status)?r.status:503,result:{schema:1,message:'Location confirmation unavailable.'}};
   }
   if(action==='owner_status'&&Object.keys(body).length===0){
    const s=await sessions.verify(bearer,'owner');
    if(!s.credentialVersion||s.proofId!=null||await query('SELECT teyza_agent_assist.native_approved_owner_127($1) AS response',[s.uid])!==true)return generic;
    return await p.ownerAdmission.status(s.uid);
   }
   return generic;
  }catch{return generic;}
 };
 return {handle,approvedHandle,server:createNativeHttp({handle,requestSource}),deliveryReady:()=>otp.ready()===true&&notifications?.ready()===true&&notifications?.welcomeLink===true&&passwordTickets!==null};
}
module.exports={createNativePendingRuntime};
