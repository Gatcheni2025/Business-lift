'use strict';
const {randomBytes,createHash,createHmac}=require('node:crypto');
const {hashPassword,matches}=require('./owner-password.cjs');
const sha=x=>createHash('sha256').update(x).digest('hex');
const inviteShape=/^[A-Za-z0-9_-]{43}$/;
const uuidShape=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const email=value=>{
 if(typeof value!=='string'||value.length>254)return null;
 const n=value.trim().toLowerCase();return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n)?n:null;
};
const validPassword=p=>typeof p==='string'&&p.length>=12&&Buffer.byteLength(p,'utf8')<=512;
const result=(status,body)=>({status,result:{schema:1,...body}});
const deny=()=>result(401,{message:'Could not verify this sign-in or setup link.'});
const off=()=>result(503,{message:'Agent sign-in unavailable.'});
function createPgNativeAgentRepository(pool){
 if(!pool||typeof pool.query!=='function')throw Error('Private pool required');
 const query=async(sql,params)=>(await pool.query(sql,params)).rows[0]?.response;
 return {
  issueInvite:(staffHash,id,tokenHash)=>query('SELECT teyza_agent_assist.admin_issue_native_agent_invite($1,$2::uuid,$3) AS response',[staffHash,id,tokenHash]),
  reserve:(purpose,subject,source)=>query('SELECT teyza_agent_assist.native_agent_reserve_attempt($1,$2,$3) AS response',[purpose,subject,source]),
  redeem:(tokenHash,address,stored)=>query('SELECT teyza_agent_assist.native_agent_redeem($1,$2,$3,$4,$5) AS response',[tokenHash,address,stored.algorithm,stored.salt,stored.hash]),
  lookup:address=>query('SELECT teyza_agent_assist.native_agent_login_lookup($1) AS response',[address]),
  eligible:uid=>query('SELECT teyza_agent_assist.native_agent_eligible($1) AS response',[uid]),
 };
}
async function createNativeAgentAuth({repository,sessions,secret,ready=()=>false}={}){
 if(!repository||!sessions||!(/^[a-f0-9]{64}$/.test(secret??''))||typeof ready!=='function')throw Error('Agent authentication dependencies required');
 const digest=x=>createHmac('sha256',secret).update(x).digest('hex');
 const dummyHash=await hashPassword(randomBytes(32).toString('hex'));
 let busy=0;
 async function guarded(purpose,subject,requestKey,operation){
  // In-process cap prevents concurrent expensive password hashes. Durable
  // DB quotas also apply across processes and cover nonexistent accounts.
  if(typeof requestKey!=='string'||!requestKey||requestKey.length>512||busy>=4)return deny();
  busy++;
  try{
   if(await repository.reserve(purpose,digest('agent-subject:'+subject),digest('agent-source:'+requestKey))!==true)return deny();
   return await operation();
  }catch{return deny();}finally{busy--;}
 }
 return {
  ready:()=>ready()===true,
  async setup({token,address,password,requestKey}={}){
   if(ready()!==true)return off();
   const n=email(address);
   if(!n||!inviteShape.test(token??'')||!validPassword(password))return deny();
   return guarded('setup',sha(token),requestKey,async()=>{
    const stored=await hashPassword(password);
    if(await repository.redeem(sha(token),n,stored)!==true)return deny();
    return result(200,{state:'password_created'});
   });
  },
  async login({address,password,requestKey}={}){
   if(ready()!==true)return off();
   const n=email(address);
   if(!n||typeof password!=='string'||Buffer.byteLength(password,'utf8')>512)return deny();
   return guarded('login',n,requestKey,async()=>{
    const record=await repository.lookup(n);
    const ok=await matches(password,record?.stored??dummyHash);
    if(!ok||!record||await repository.eligible(record.uid)!==true)return deny();
    const token=await sessions.issue({kind:'agent',uid:record.uid,credentialVersion:record.version});
    return result(200,{sessionToken:token});
   });
  }
 };
}
// Called only from the independently verified VPS Admin gateway. The SQL
// function rechecks the staff session. Only the private mail adapter sees
// the token; never return the link to the Admin browser or log it.
function createNativeAgentInvites({repository,deliver,ready=()=>false}={}){
 if(!repository||typeof deliver!=='function'||typeof ready!=='function')throw Error('Private email delivery required');
 return async({staffToken,id}={})=>{
  if(ready()!==true)return off();
  if(typeof staffToken!=='string'||!/^[a-f0-9]{64}$/.test(staffToken)||typeof id!=='string'||!uuidShape.test(id))return result(403,{message:'Agent invite unavailable.'});
  try{
   const token=randomBytes(32).toString('base64url');
   const r=await repository.issueInvite(Buffer.from(sha(staffToken),'hex'),id,sha(token));
   if(r?.status!==201||!email(r.email))return result([400,403,409,429].includes(r?.status)?r.status:503,{message:'Agent invite unavailable.'});
   // A fragment prevents the setup token from entering HTTP access logs.
   const confirmed=await deliver({to:r.email,setupUrl:'https://teyza.co.za/agent-setup.html#'+token});
   // No automated retry on ambiguous delivery. An Admin can reissue after
   // the enforced wait if the recipient does not receive the link.
   return confirmed===true?result(201,{state:'invited'}):result(503,{state:'delivery_unconfirmed',message:'Delivery not confirmed. Check before reissuing.'});
  }catch{return result(503,{message:'Agent invite delivery could not be confirmed.'});}
 };
}
module.exports={createPgNativeAgentRepository,createNativeAgentAuth,createNativeAgentInvites};
