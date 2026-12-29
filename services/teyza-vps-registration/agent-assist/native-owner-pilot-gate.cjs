'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {passwordTicketDigest}=require('./native-password-ticket.cjs');
const {phone,phoneDigest,tokenDigest}=require('./case-contract.cjs');
const bearerShape=/^vps1\.[A-Za-z0-9_-]{43}$/;
const agentShape=/^teyza-native-agent-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hashShape=/^[a-f0-9]{64}$/;
const baseActions=new Set(['agent_setup','agent_login','agent_me','agent_logout']);
const ownerActions=new Set(['owner_password_setup','owner_status','owner_logout','owner_trial_begin','owner_trial_cancel','owner_trial_submit','owner_review_context','owner_review_submit','owner_free_final_submit']);
const reject=(status=403)=>({status,result:{schema:1,message:'Controlled registration test unavailable.'}});
function createOwnerPilotGate({handle,pool,secret,config,now=Date.now}={}){
 if(typeof handle!=='function'||typeof pool?.query!=='function'||!hashShape.test(secret??'')||
    !agentShape.test(config?.agentUid??'')||!hashShape.test(config?.phoneHash??'')||
    !Number.isSafeInteger(config?.expiresAt)||config.expiresAt>now()+7200000+30000)throw Error('Explicit controlled pilot binding required');
 const expected=Buffer.from(config.phoneHash,'hex');
 const active=()=>now()<config.expiresAt;
 const eq=x=>typeof x==='string'&&hashShape.test(x)&&timingSafeEqual(Buffer.from(x,'hex'),expected);
 const phoneAllowed=value=>{try{return eq(phoneDigest(secret,phone(value)));}catch{return false;}};
 const q=async(name,args)=>(await pool.query('SELECT teyza_agent_assist.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS response',args)).rows[0]?.response;
 const session=async(bearer,kind)=>{
  if(typeof bearer!=='string'||!bearerShape.test(bearer))return null;
  return q(kind==='agent'?'native_agent_session_find':'native_owner_session_find',[createHash('sha256').update(bearer).digest('hex')]);
 };
 const agentAllowed=async bearer=>{const s=await session(bearer,'agent');return s?.kind==='agent'&&s.uid===config.agentUid;};
 const ownerAllowed=async bearer=>{const s=await session(bearer,'owner');if(s?.kind!=='owner')return false;const b=await q('native_owner_binding',[s.uid]);return b?.uid===s.uid&&eq(b.phoneHash);};
 const dispatch=async request=>{
  try{
   const a=request?.action;
   if(a==='readiness'){
    const r=await handle(request);
    return {status:200,result:{schema:1,native:true,agentLoginEnabled:r?.status===200&&r.result?.agentLoginEnabled===true,enabled:false,ownerLoginEnabled:false,pilotEnabled:active()&&r?.status===200&&r.result?.enabled===true}};
   }
   if(baseActions.has(a)){
    const r=await handle(request);
    if(a==='agent_me'&&r?.status===200)return {...r,result:{...r.result,pilotAllowed:active()&&await agentAllowed(request.bearer)}};
    return r;
   }
   if(!active())return reject(503);
   if(a==='agent_list'||a==='create'){
    if(!await agentAllowed(request.bearer))return reject(request.bearer?403:401);
    if(a==='create'&&!phoneAllowed(request.body?.ownerPhone))return reject();
    return handle(request);
   }
   if(a==='owner_otp'){
    // Read-only check against the exact stored invitation and test binding.
    let hash;try{hash=tokenDigest(request.body?.token);}catch{return reject(404);}
    if(await q('native_pilot_case_matches',[hash,config.agentUid,config.phoneHash])!==true)return reject(404);
    return handle(request);
   }
   if(a==='owner_password_ticket'){
    let hash;try{hash=passwordTicketDigest(request.body?.ticket);}catch{return reject(404);}
    if(await q('native_password_ticket_matches',[hash,config.phoneHash])!==true)return reject(404);
    return handle(request);
   }
   if(ownerActions.has(a)){
    if(!await ownerAllowed(request.bearer))return reject(request.bearer?403:401);
    return handle(request);
   }
   if(a==='owner_password_login'||a==='owner_login_otp_start'){
    if(!phoneAllowed(request.body?.mobile))return reject();
    return handle(request);
   }
   if(a==='owner_login_otp_confirm'){
    let hash;try{hash=tokenDigest(request.body?.challenge);}catch{return reject(404);}
    if(await q('native_pilot_otp_matches',[hash,config.phoneHash])!==true)return reject(404);
    return handle(request);
   }
   return reject(404);
  }catch{return reject(503);}
 };
 return {active,handle:dispatch};
}
module.exports={createOwnerPilotGate};
