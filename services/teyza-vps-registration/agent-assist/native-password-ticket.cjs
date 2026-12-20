'use strict';
const {randomBytes,createHash,createHmac}=require('node:crypto');
const {hashPassword}=require('./owner-password.cjs');
const shape=/^[A-Za-z0-9_-]{43}$/;
const digest=t=>{if(typeof t!=='string'||!shape.test(t))throw Error('Invalid setup link');return createHash('sha256').update('initial-password:'+t).digest('hex');};
const result=(status,body)=>({status,result:{schema:1,...body}});
const unavailable=()=>result(409,{message:'This password link is no longer available. Request a fresh verification or sign in if your password is already set.'});
function createPasswordTickets({pool,secret,derive=hashPassword}={}){
 if(typeof pool?.query!=='function'||!(/^[a-f0-9]{64}$/.test(secret??'')))throw Error('Private setup ticket repository required');
 const call=async(name,args)=>(await pool.query('SELECT teyza_agent_assist.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS response',args)).rows[0]?.response;
 return {
  async issue({uid,proofId}){
   const token=randomBytes(32).toString('base64url');
   return await call('native_password_ticket_issue',[digest(token),uid,proofId])===true?token:null;
  },
  async redeem({ticket,password,requestKey}){
   if(typeof ticket!=='string'||!shape.test(ticket)||typeof requestKey!=='string'||!requestKey||requestKey.length>512)return unavailable();
   if(typeof password!=='string'||password.length<12||Buffer.byteLength(password,'utf8')>512)return result(400,{message:'Use a password of at least 12 characters.'});
   const hash=digest(ticket),source=createHmac('sha256',secret).update('password-ticket:'+requestKey).digest('hex');
   try{
    if(await call('native_password_ticket_reserve',[hash,source])!==true)return unavailable();
    const stored=await derive(password);
    if(await call('native_password_ticket_redeem',[hash,stored.algorithm,stored.salt,stored.hash])!==true)return unavailable();
    return result(200,{state:'password_created'});
   }catch{return result(503,{message:'Password setup could not be confirmed. Try signing in or contact Teyza.'});}
  }
 };
}
module.exports={createPasswordTickets,passwordTicketDigest:digest};
