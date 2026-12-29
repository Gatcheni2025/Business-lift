'use strict';
// This isolated contract must not be mounted in production until the
// registration adapter, identity migration, staff-role checks and tests pass.
const crypto=require('node:crypto');
const provinces=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'];
const roles=['business','supplier','service_provider'];
const fail=(status,message)=>Object.assign(new Error(message),{status});
function phone(value){
 if(typeof value!=='string'||value.length>32)throw fail(400,'Invalid mobile number.');
 let n=value.trim().replace(/[ ()-]/g,'');
 if(/^0[0-9]{9}$/.test(n))n='+27'+n.slice(1);
 if(!/^\+27[0-9]{9}$/.test(n))throw fail(400,'Use a South African mobile number.');
 return n;
}
function str(value,min,max){
 if(typeof value!=='string')throw fail(400,'Complete the business details.');
 const n=value.trim().replace(/\s+/g,' ');
 if(n.length<min||n.length>max||/[\x00-\x1f\x7f]/.test(n))throw fail(400,'Check the business details.');
 return n;
}
function exact(v,keys){return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));}
function draft(input,now=Date.now(),allowRemote=false){
 if(!exact(input,['name','role','category','about','address','area','city','province','legalType','ownerPhone','location','consent','tier'])||input.consent!==true)throw fail(400,'Confirm the business owner’s permission.');
 const {location:l}=input;
 const remote=allowRemote===true&&exact(l,['source'])&&l.source==='remote';
 if(!remote&&(!exact(l,['latitude','longitude','accuracyM','capturedAt'])||
 ![l.latitude,l.longitude,l.accuracyM,l.capturedAt].every(Number.isFinite)||
 l.latitude< -35||l.latitude> -22||l.longitude<16||l.longitude>34||
 l.accuracyM<=0||l.accuracyM>100||l.capturedAt<now-5*60*1000||l.capturedAt>now+30*1000))throw fail(400,'Capture a fresh, accurate location at the business.');
 if(!provinces.includes(input.province)||!roles.includes(input.role)||!['individual','company'].includes(input.legalType)||!['listing','plus'].includes(input.tier))throw fail(400,'Choose a valid business type and province.');
 return {ownerPhone:phone(input.ownerPhone),details:{name:str(input.name,2,160),role:input.role,category:str(input.category,2,120),about:str(input.about,10,1000),address:str(input.address,5,350),area:str(input.area,2,120),city:str(input.city,2,120),province:input.province,legalType:input.legalType,tier:input.tier,location:remote?{source:'remote',locationReviewRequired:true,onSiteDeclared:false}:{...l},ownerPermission:true}};
}
function phoneDigest(secret,value){return crypto.createHmac('sha256',secret).update(phone(value)).digest('hex');}
function tokenDigest(value){
 if(typeof value!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(value))throw fail(404,'Invitation unavailable.');
 return crypto.createHash('sha256').update(value).digest('hex');
}
function freshPhoneIdentity(identity,now){
 // verifier must verify signature, Firebase project, revocation and user record
 // server-side. No phone/UID supplied in request body is trusted.
 if(!identity||typeof identity.uid!=='string'||!identity.uid||identity.signInProvider!=='phone'||identity.disabled!==false||
 typeof identity.authTimeMs!=='number'||identity.authTimeMs>now+30000||now-identity.authTimeMs>5*60*1000)throw fail(401,'Sign in again with your phone and OTP.');
 return {uid:identity.uid,number:phone(identity.phoneNumber)};
}
function createAgentAssist({verify,agentProfile,adminProfile,repository,registrationAdapter,otp,ownerPasswords,ownerOtpLogin,secret,now=Date.now}){
 if(typeof verify!=='function'||typeof agentProfile!=='function'||typeof adminProfile!=='function'||!repository||!registrationAdapter||!otp||typeof secret!=='string'||secret.length<32)throw Error('Agent assistance dependencies are incomplete.');
 const ready=()=>registrationAdapter.ready()===true&&otp.ready()===true&&ownerPasswords?.ready?.()===true;
 const loginReady=()=>ready()&&ownerOtpLogin?.ready?.()===true;
 return async function handle({action,bearer,body,requestKey}){
  try{
   if(action==='readiness')return {status:200,result:{schema:1,enabled:ready(),ownerLoginEnabled:loginReady()}};
   if(!ready())throw fail(503,'Agent-assisted registration is not enabled yet.');
   // Owner possesses the private invite plus a code delivered directly to
   // their phone. No agent token is used to create an owner session.
   if(action==='owner_otp'){
    if(!exact(body,['token','code','consent'])||body.consent!==true||typeof body.code!=='string'||!/^\d{6}$/.test(body.code))throw fail(400,'Enter the six-digit code sent to your phone.');
    const hash=tokenDigest(body.token);
    // Adapter must atomically reserve a bounded OTP attempt, never return the
    // phone or provider proof to the browser, and reject expired/used invites.
    const challenge=await repository.reserveOtpAttempt({tokenHash:hash,now:now()});
    if(!challenge)throw fail(404,'Invitation or OTP unavailable. Request a new invitation.');
    const proof=await otp.check({challengeId:challenge.challengeId,code:body.code});
    if(!proof||proof.verified!==true||proof.challengeId!==challenge.challengeId||phoneDigest(secret,proof.phoneNumber)!==challenge.phoneHash){
     if(typeof repository.releaseOtpAttempt==='function')await repository.releaseOtpAttempt({caseId:challenge.id,claimId:challenge.claimId});
     throw fail(401,'Incorrect or expired code.');
    }
    // Must resolve the canonical phone owner with conflict checks; may
    // return assisted_review. It must NOT auto-approve or charge.
    const next=await registrationAdapter.resumeVerifiedPhone({caseId:challenge.id,claimId:challenge.claimId,agentUid:challenge.agentUid,verifiedPhone:phone(proof.phoneNumber),details:challenge.details,proof});
    if(next?.state==='assisted_review')return {status:409,result:{schema:1,state:'assisted_review',message:'Teyza needs to check an existing account before continuing.'}};
    if(next?.state!=='draft'||typeof next.ownerUid!=='string'||next.ownerUid===challenge.agentUid||typeof next.customToken!=='string'||!next.customToken||typeof next.passwordRequired!=='boolean')throw fail(503,'Owner session could not be established.');
    if(next.claimCommitted!==true&&!await repository.finishOtpClaim({caseId:challenge.id,claimId:challenge.claimId,ownerUid:next.ownerUid,now:now()}))throw fail(409,'This invitation was already used. Sign in again.');
    return {status:200,result:{schema:1,state:'draft',customToken:next.customToken,passwordRequired:next.passwordRequired,continueUrl:'https://teyza.co.za/business-registration-public.html'}};
   }
   if(action==='owner_login_otp_start'||action==='owner_login_otp_confirm'){
    if(!loginReady())throw fail(503,'Phone login is unavailable.');
    if(action==='owner_login_otp_start'){
     if(!exact(body,['mobile'])||typeof requestKey!=='string'||!requestKey)throw fail(400,'Sign-in unavailable.');
     return await ownerOtpLogin.start({mobile:body.mobile,requestKey});
    }
    if(!exact(body,['challenge','code']))throw fail(400,'Sign-in unavailable.');
    return await ownerOtpLogin.confirm(body);
   }
   if(action==='owner_password_login'){
    if(!exact(body,['mobile','password'])||typeof requestKey!=='string'||!requestKey)throw fail(400,'Sign-in unavailable.');
    return await ownerPasswords.login({mobile:body.mobile,password:body.password,requestKey});
   }
   if(typeof bearer!=='string'||!bearer||bearer.length>12000)throw fail(401,'Sign in to continue.');
   const identity=await verify(bearer);
   if(!identity||typeof identity.uid!=='string'||!identity.uid||identity.disabled!==false)throw fail(401,'Sign in to continue.');
   if(action==='owner_status'||action==='owner_activate'){
    if(identity.signInProvider!=='custom')throw fail(403,'Phone owner sign-in required.');
    if(action==='owner_status'){
     if(!exact(body,[])||typeof registrationAdapter.ownerStatus!=='function')throw fail(400,'Status unavailable.');
     return await registrationAdapter.ownerStatus(identity.uid);
    }
    if(!exact(body,['billingEmail','cents','termsVersion','consent'])||typeof body.billingEmail!=='string'||body.billingEmail.length>254||![5900,9900].includes(body.cents)||body.termsVersion!=='agent-activation-v1'||body.consent!==true||typeof registrationAdapter.activate!=='function')throw fail(400,'Confirm the approved membership and payment terms.');
    return await registrationAdapter.activate(identity.uid,body);
   }
   if(action==='owner_password_setup'){
    if(!exact(body,['password']))throw fail(400,'Check password details.');
    return await ownerPasswords.initial({bearer,password:body.password});
   }
   if(action==='admin_create_agent'||action==='admin_list_agents'){
    const admin=await adminProfile(bearer);
    if(admin?.uid!==identity.uid||admin.canManageAgents!==true)throw fail(403,'Administrator access required.');
    if(action==='admin_list_agents')return {status:200,result:{schema:1,agents:await repository.listAgents()}};
    if(!exact(body,['name','email','phone','province','area'])||!provinces.includes(body.province)||typeof body.email!=='string'||body.email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()))throw fail(400,'Complete the agent profile.');
    const n=phone(body.phone);
    const a={id:crypto.randomUUID(),name:str(body.name,2,160),email:body.email.trim().toLowerCase(),phoneHash:phoneDigest(secret,n),last4:n.slice(-4),province:body.province,area:str(body.area,2,120),createdBy:identity.uid};
    await repository.createAgent(a);
    return {status:201,result:{schema:1,id:a.id,state:'awaiting_password_setup'}};
   }
   if(action==='create'||action==='agent_list'){
    const profile=await agentProfile(bearer);
    if(profile?.uid!==identity.uid||profile.status!=='approved'||profile.provisionedByAdmin!==true||profile.emailVerified!==true)throw fail(403,'An approved field agent account is required.');
    if(action==='agent_list')return {status:200,result:{schema:1,cases:await repository.listAgent(identity.uid)}};
    const parsed=draft(body,now());
    if(profile.phoneHash===phoneDigest(secret,parsed.ownerPhone))throw fail(400,'An agent cannot verify their own phone as the business owner.');
    const token=crypto.randomBytes(32).toString('base64url'),id=crypto.randomUUID();
    // Reserve against per-agent and per-phone rate limits before any SMS.
    await repository.create({id,agentUid:identity.uid,phoneHash:phoneDigest(secret,parsed.ownerPhone),last4:parsed.ownerPhone.slice(-4),tokenHash:tokenDigest(token),details:parsed.details,expiresAt:now()+10*60*1000});
    // Provider adapter sends exactly one SMS to the business owner, never
    // to the agent. No automatic retry after an uncertain provider result.
    const sent=await otp.start({caseId:id,phoneNumber:parsed.ownerPhone});
    if(!sent||sent.sent!==true||typeof sent.challengeId!=='string')throw fail(503,'OTP delivery could not be confirmed. Do not resend immediately.');
    await repository.recordOtpSent({id,challengeId:sent.challengeId});

    return {status:201,result:{schema:1,id,state:'invited',ownerUrl:'https://teyza.co.za/agent-registration-owner.html#'+token}};
   }
   throw fail(404,'Action unavailable.');
  }catch(e){return {status:Number.isInteger(e.status)?e.status:503,result:{schema:1,message:Number.isInteger(e.status)?e.message:'Registration unavailable. Try again later.'}};}
 };
}
module.exports={phone,draft,phoneDigest,tokenDigest,freshPhoneIdentity,createAgentAssist};
