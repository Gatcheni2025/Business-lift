'use strict';
const {createNativeSessions}=require('./native-session.cjs');
const {createNativeAgentAuth,createPgNativeAgentRepository}=require('./native-agent-auth.cjs');
const {createNativeRegistration}=require('./native-registration.cjs');
const {createNativeHttp}=require('./native-http.cjs');
const {createTwilioVerify}=require('./twilio-verify.cjs');
// Private agent-only startup adapter. Role has only EXECUTE on the small
// agent functions; it cannot read owner bindings, payment data or staff
// sessions. Owner admission and public routing are intentionally off.
async function createNativeAgentRuntime({pool,secret,twilio,agentEnabled=()=>false,requestSource}={}){
 if(!pool||typeof pool.query!=='function'||typeof agentEnabled!=='function'||typeof requestSource!=='function'||!(/^[a-f0-9]{64}$/.test(secret??'')))throw Error('Native runtime dependencies required');
 if(!/^AC[0-9a-fA-F]{32}$/.test(twilio?.accountSid??'')||!/^VA[0-9a-fA-F]{32}$/.test(twilio?.serviceSid??'')||
 !/^VA[0-9a-fA-F]{32}$/.test(twilio?.directVerifyServiceSid??'')||!/^VA[0-9a-fA-F]{32}$/.test(twilio?.pilotVerifyServiceSid??'')||
 twilio.serviceSid===twilio.directVerifyServiceSid||twilio.serviceSid===twilio.pilotVerifyServiceSid)throw Error('Dedicated Verify migration must be validated');
 const otp=createTwilioVerify({...twilio,approvedConfiguration:true});
 if(await otp.preflight()!==true)throw Error('Twilio metadata preflight failed');
 const query=async(s,p)=>(await pool.query(s,p)).rows[0]?.response;
 const repo=createPgNativeAgentRepository(pool);
 const store={
  async issue(s){if(s.kind!=='agent'||s.proofId!==null)return false;return query('SELECT teyza_agent_assist.native_agent_session_issue($1,$2,$3) AS response',[s.uid,s.credentialVersion,s.tokenHash]);},
  find:hash=>query('SELECT teyza_agent_assist.native_agent_session_find($1) AS response',[hash]),
  revoke:hash=>query('SELECT teyza_agent_assist.native_agent_session_revoke($1) AS response',[hash]),
 };
 const sessions=createNativeSessions({store,ownerEligible:async()=>false,agentEligible:repo.eligible});
 const auth=await createNativeAgentAuth({repository:repo,sessions,secret,ready:agentEnabled});
 const handle=createNativeRegistration({sessions,agentAuth:auth,agentProfile:uid=>query('SELECT teyza_agent_assist.native_agent_profile($1) AS response',[uid]),agentRepository:{},
 agentReady:agentEnabled,registrationReady:()=>false,secret});
 return {handle,server:createNativeHttp({handle,requestSource})};
}
module.exports={createNativeAgentRuntime};
