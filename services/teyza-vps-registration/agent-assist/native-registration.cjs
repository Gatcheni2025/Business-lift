'use strict';
const {randomBytes,randomUUID}=require('node:crypto');
const {draft,phone,phoneDigest,tokenDigest}=require('./case-contract.cjs');
const exact=(body,keys)=>body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===keys.length&&keys.every(k=>Object.hasOwn(body,k));
const result=(status,body)=>({status,result:{schema:1,...body}});
const deny=()=>result(403,{message:'Access unavailable.'});
const unavailable=()=>result(503,{message:'Agent-assisted registration is not enabled yet.'});
const bad=()=>result(400,{message:'Check the submitted details.'});
// Native-only route dispatcher: no Firebase verifier or custom tokens.
// Existing payments, evidence, and social registration remain separate.
function createNativeRegistration({sessions,agentAuth,agentProfile,agentRepository,ownerLogin,ownerAdmission,otp,inviteSms=null,notifications=null,passwordTickets=null,secret,agentReady=()=>false,registrationReady=()=>false,now=Date.now}={}){
 if(!sessions||!agentAuth||!agentRepository||typeof agentProfile!=='function'||typeof agentReady!=='function'||
 typeof registrationReady!=='function'||!(/^[a-f0-9]{64}$/.test(secret??'')))throw Error('Native registration dependencies required');
 const agents=()=>agentReady()===true&&agentAuth.ready()===true;
 const owners=()=>agents()&&registrationReady()===true&&ownerLogin?.ready?.()===true&&ownerAdmission?.ready?.()===true&&otp?.ready?.()===true;
 return async function handle({action,bearer,body={},requestKey}={}){
  try{
   if(action==='readiness')return result(200,{native:true,agentLoginEnabled:agents(),enabled:owners(),ownerLoginEnabled:owners()});
   if(!agents())return unavailable();
   if(action==='agent_setup'){
    if(!exact(body,['token','email','password']))return bad();
    return await agentAuth.setup({token:body.token,address:body.email,password:body.password,requestKey});
   }
   if(action==='agent_login'){
    if(!exact(body,['email','password']))return bad();
    return await agentAuth.login({address:body.email,password:body.password,requestKey});
   }
   if(action==='agent_logout'||action==='owner_logout'){
    if(!exact(body,[]))return bad();
    await sessions.verify(bearer,action==='agent_logout'?'agent':'owner');
    await sessions.revoke(bearer);return result(200,{state:'signed_out'});
   }
   if(action==='agent_me'){
    if(!exact(body,[]))return bad();
    const s=await sessions.verify(bearer,'agent'),profile=await agentProfile(s.uid);
    if(!profile)return deny();
    return result(200,{state:'approved',name:profile.name,area:profile.area,province:profile.province});
   }
   if(!owners())return unavailable();
   if(action==='agent_list'||action==='create'){
    const s=await sessions.verify(bearer,'agent'),profile=await agentProfile(s.uid);
    if(!profile||profile.uid!==s.uid||profile.state!=='approved')return deny();
    if(action==='agent_list')return exact(body,[])?result(200,{cases:await agentRepository.listAgent(s.uid)}):bad();
    const {whatsappConsent=false,...fields}=body;
    if(typeof whatsappConsent!=='boolean')return bad();
    // Legacy cached forms may still send a tier; never persist or activate it.
    const {tier:legacyTier,...unpaidFields}=fields;
    if(legacyTier!==undefined&&!['listing','plus'].includes(legacyTier))return bad();
    const parsed=draft({...unpaidFields,tier:'listing'},now(),true);
    if(parsed.details.name.length>120||parsed.details.address.length>240||
       parsed.details.area.length>100||parsed.details.city.length>100)return bad();
    delete parsed.details.tier;
    const useWhatsApp=whatsappConsent&&notifications?.ready()===true;
    const hash=phoneDigest(secret,parsed.ownerPhone);
    if(profile.phoneHash===hash)return result(400,{message:'An agent cannot verify their own number as the business owner.'});
    const token=randomBytes(32).toString('base64url'),id=randomUUID();
    // The existing repository atomically enforces per-agent, phone and
    // global invitation limits, before any external SMS action.
    await agentRepository.create({id,agentUid:s.uid,phoneHash:hash,last4:parsed.ownerPhone.slice(-4),tokenHash:tokenDigest(token),details:{...parsed.details,...(useWhatsApp?{whatsappConsent:true}:{})},expiresAt:now()+10*60*1000});
    const sent=await otp.start({caseId:id,phoneNumber:parsed.ownerPhone,...(useWhatsApp?{channel:'whatsapp'}:{})});
    if(sent?.sent!==true||typeof sent.challengeId!=='string')return result(503,{message:'OTP delivery could not be confirmed. Check before retrying.'});
    await agentRepository.recordOtpSent({id,challengeId:sent.challengeId});
    let invitationAccepted=false;
    if(!useWhatsApp&&inviteSms){
     try{
      invitationAccepted=await inviteSms({to:parsed.ownerPhone,id,agentUid:s.uid,url:'https://teyza.co.za/agent-native-owner.html#'+token})===true;
     }catch{/* Keep the manual handoff available without repeating the OTP. */}
     if(invitationAccepted)return result(201,{id,state:'invited',otpChannel:'sms',invitationAccepted:true});
    }
    if(useWhatsApp){try{invitationAccepted=await notifications.invite(parsed.ownerPhone,token)===true;}catch{/* Do not retry an ambiguous provider outcome. */}}
    return result(201,{id,state:'invited',ownerUrl:'https://teyza.co.za/agent-native-owner.html#'+token,...(useWhatsApp?{invitationAccepted,otpChannel:'whatsapp_with_sms_fallback'}:{})});
   }
   if(action==='owner_otp'&&body.delivery==='sms'){
    // The private invitation and re-entered phone must match the existing
    // case. The DB consumes one resend reservation before any provider call.
    if(bearer!=null||!exact(body,['token','mobile','consent','delivery'])||body.consent!==true)return bad();
    const number=phone(body.mobile),hash=phoneDigest(secret,number);
    const claim=await agentRepository.reserveSmsFallback({tokenHash:tokenDigest(body.token),phoneHash:hash});
    if(!claim)return result(429,{message:'SMS request unavailable. Wait one minute after invitation, or use your existing code.'});
    try{
     const sent=await otp.start({caseId:claim.id,phoneNumber:number,channel:'sms'});
     if(sent?.sent!==true||!/^VE[0-9a-fA-F]{32}$/.test(sent.challengeId??''))throw Error('SMS not confirmed');
     await agentRepository.finishSmsFallback({id:claim.id,claimId:claim.claimId,challengeId:sent.challengeId});
     return result(200,{state:'sms_requested'});
    }catch{
     // No automatic retry. Preserve the original challenge if provider
     // outcome is uncertain. The single reservation stays consumed.
     return result(503,{message:'SMS delivery could not be confirmed. Use the original code or contact Teyza.'});
    }
   }
   if(action==='owner_otp'){
    if(!exact(body,['token','code','consent'])||body.consent!==true||typeof body.code!=='string'||!/^\d{6}$/.test(body.code))return bad();
    const claim=await agentRepository.reserveOtpAttempt({tokenHash:tokenDigest(body.token)});
    if(!claim)return result(404,{message:'Invitation unavailable.'});
    const proof=await otp.check({challengeId:claim.challengeId,code:body.code});
    if(proof?.verified!==true||proof.challengeId!==claim.challengeId||phoneDigest(secret,proof.phoneNumber)!==claim.phoneHash){
     await agentRepository.releaseOtpAttempt({caseId:claim.id,claimId:claim.claimId});return result(401,{message:'Incorrect or expired code.'});
    }
    const admitted=await ownerAdmission.admit({claim,proof,verifiedPhone:phone(proof.phoneNumber)});
    if(admitted?.state==='assisted_review')return result(409,{state:'assisted_review',message:'Teyza needs to review an existing account.'});
    if(admitted?.state!=='draft'||typeof admitted.uid!=='string'||admitted.uid===claim.agentUid||typeof admitted.proofId!=='string')return unavailable();
    // Admission and proof are committed atomically by the private adapter.
    // The native session checks the exact proof and current owner binding.
    const sessionToken=await sessions.issue({kind:'owner',uid:admitted.uid,proofId:admitted.proofId});
    // The database admission consumes the reserved claim before this one-time
    // notification. A transport failure must not undo admission or trigger a retry.
    if(claim.details?.whatsappConsent===true&&notifications?.ready()===true){
     try{
      if(notifications.welcomeLink===true){
       const ticket=await passwordTickets?.issue({uid:admitted.uid,proofId:admitted.proofId});
       if(ticket)await notifications.welcome(phone(proof.phoneNumber),ticket);
      }else await notifications.welcome(phone(proof.phoneNumber));
     }catch{/* On-screen welcome still works. No automatic retry. */}
    }
    return result(200,{state:'draft',passwordRequired:true,sessionToken});
   }
   if(action==='owner_password_ticket'){
    if(!exact(body,['ticket','password'])||bearer!==null&&bearer!==undefined)return bad();
    return passwordTickets?passwordTickets.redeem({...body,requestKey}):unavailable();
   }
   if(action==='owner_password_setup'){
    if(!exact(body,['password']))return bad();
    return ownerLogin.setup({bearer,password:body.password});
   }
   if(action==='owner_password_login'){
    if(!exact(body,['mobile','password']))return bad();
    return ownerLogin.password({...body,requestKey});
   }
   if(action==='owner_login_otp_start'){
    if(!exact(body,['mobile']))return bad();
    return ownerLogin.startOtp({...body,requestKey});
   }
   if(action==='owner_login_otp_confirm'){
    if(!exact(body,['challenge','code']))return bad();
    return ownerLogin.confirmOtp(body);
   }
   if(action==='owner_status'){
    if(!exact(body,[]))return bad();
    const s=await sessions.verify(bearer,'owner');
    return ownerAdmission.status(s.uid);
   }
   return result(404,{message:'Route unavailable.'});
  }catch(e){
   // Never return provider exceptions, database errors, tokens, phone
   // numbers or stack traces. Only known input/auth/rate-limit statuses.
   if([400,401,403,404,409,429].includes(e?.status))return result(e.status,{message:'Request could not be verified. Check details or contact Teyza.'});
   return unavailable();
  }
 };
}
module.exports={createNativeRegistration};
