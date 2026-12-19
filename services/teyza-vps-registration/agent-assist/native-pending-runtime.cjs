'use strict';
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
async function createNativePendingRuntime({pool,secret,twilio,agentEnabled=()=>false,pendingPilotReady=()=>false,ownerReviewReady=()=>false,requestSource}={}){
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
 const ownerLogin=await createNativeOwnerLogin({sessions,repository:p.repository,otp,secret,ownerEligible:p.eligible,verifiedPhone:p.verifiedPhone,ready});
 const passwordTickets=notifications?.welcomeLink===true?createPasswordTickets({pool,secret}):null;
 const dispatch=createNativeRegistration({sessions,agentAuth:auth,agentProfile:uid=>query('SELECT teyza_agent_assist.native_agent_profile($1) AS response',[uid]),agentRepository:p.repository,ownerLogin,ownerAdmission:p.ownerAdmission,otp,notifications,passwordTickets,secret,agentReady:agentEnabled,registrationReady:ready});
 const review=createOwnerReviewRoute({pool,sessions,ready:()=>ready()&&ownerReviewReady()===true});
 let ownerHashBusy=0;
 const handle=async request=>{
  if(ownerReviewActions.has(request?.action))return review(request);
  if(!['owner_password_setup','owner_password_login','owner_password_ticket'].includes(request?.action))return dispatch(request);
  if(ownerHashBusy>=3)return {status:429,result:{schema:1,message:'Please wait and try again.'}};
  ownerHashBusy++;
  try{return await dispatch(request);}finally{ownerHashBusy--;}
 };
 return {handle,server:createNativeHttp({handle,requestSource}),deliveryReady:()=>otp.ready()===true&&notifications?.ready()===true&&notifications?.welcomeLink===true&&passwordTickets!==null};
}
module.exports={createNativePendingRuntime};
