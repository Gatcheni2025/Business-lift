'use strict';
// Stage 1: actual HTTP transport for authenticated read-only registration
// status/progress. No mutation routes, provider sends or public enable switch.
// This is intentionally a separate service, not a patch to the staff gateway.
const http=require('node:http');
const {createVerifier,resolveLinkedOwner}=require('./owner-auth-compat.cjs');
const S=require('./registration-store.cjs');
const PREFIX='/api/registration/v1';
const ORIGIN='https://teyza.co.za';
const CAPABILITIES=Object.freeze(['identity','primarySms','secondarySms','privateEvidence','location','claim','voucher','cardVerification','adminReview','submission','ownerStatus']);
const readiness=()=>({schema:1,enabled:false,capabilities:Object.fromEntries(CAPABILITIES.map(k=>[k,false]))});
const unavailable=()=>({schema:1,status:'unavailable'});
const routes=new Set([PREFIX+'/readiness',PREFIX+'/progress',PREFIX+'/receipt','/v1/owner-registration-status','/health']);
const denied=(status)=>({status,body:unavailable()});
function createGateway({pool,verify,resolveOwner=resolveLinkedOwner,readRegistration=S.readRegistration,clock=Date.now,maxPerMinute=40,maxClients=2048}={}){
 if(!pool||typeof verify!=='function'||!Number.isInteger(maxPerMinute)||maxPerMinute<1||
    !Number.isInteger(maxClients)||maxClients<1)throw Error('Registration gateway dependencies required.');
 const limits=new Map();
 function permit(key){
  const now=clock();
  for(const [k,b] of limits)if(now>=b.until)limits.delete(k);
  let b=limits.get(key);
  if(!b){
   if(limits.size>=maxClients)return false;
   b={until:now+60000,count:0};limits.set(key,b);
  }
  return ++b.count<=maxPerMinute;
 }
 // No caller-selected owner/registration ID, role, proof, state, or redirect.
 // Browser and mobile requests must carry the original social Firebase token.
 return async function handle(req){
  try{
   if(typeof req.url!=='string'||!routes.has(req.url))return denied(404);
   if(req.method!=='GET')return denied(405);
   if(req.headers?.origin!==undefined&&req.headers.origin!==ORIGIN)return denied(403);
   if(req.headers?.['transfer-encoding']!==undefined||Number(req.headers?.['content-length']||0)!==0)return denied(400);
   if(req.url==='/health')return {status:200,body:{schema:1,service:'teyza-registration-stage1',mode:'read_only',publicRegistrationEnabled:false}};
   if(req.url===PREFIX+'/readiness')return {status:200,body:readiness()};
   // Proxy-specific client-IP trust must be installed separately. The local
   // socket address is intentionally used here (never an untrusted XFF).
   if(!permit('ip:'+String(req.remoteAddress??'local')))return denied(429);
   const token=req.headers?.authorization;
   if(typeof token!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(token))return denied(401);
   const verified=await verify(token.slice(7));
   if(typeof verified?.firebaseUid!=='string'||!permit('uid:'+verified.firebaseUid))return denied(429);
   const actor=await resolveOwner(pool,verified);
   const receipt=req.url===PREFIX+'/receipt';
   const view=await readRegistration(pool,actor,{receipt},clock());
   if(req.url==='/v1/owner-registration-status'){
    // No historic feed has been reconciled. Absence NEVER means unregistered.
    if(!view)return {status:200,body:unavailable()};
    if(view.status==='approved'){
     // An authoritative approval check is needed; a bare progress status
     // cannot prove the approved evidence revision. This phase is read-only.
     return {status:200,body:{schema:1,status:'account_review'}};
    }
    const status=['draft','pending_review','needs_correction','rejected'].includes(view.status)?view.status:'unavailable';
    return {status:200,body:{schema:1,status}};
   }
   if(!view)return denied(409);
   return {status:200,body:view};
  }catch(e){return denied([400,401,403,404,409,429].includes(e?.status)?e.status:503);}
 };
}
function createServer(handle){
 return http.createServer({maxHeaderSize:16384,requestTimeout:20000,headersTimeout:10000},async(req,res)=>{
  let result;
  try{result=await handle({method:req.method,url:req.url,headers:req.headers,remoteAddress:req.socket.remoteAddress});}
  catch(_){result=denied(503);}
  res.writeHead(result.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0',
   'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
   'Content-Security-Policy':"default-src 'none'",...(result.status===405?{Allow:'GET'}:{})});
  res.end(JSON.stringify(result.body));
 });
}
if(require.main===module){
 // Explicit isolated staging service only; no public reverse-proxy rules.
 // Use a dedicated PostgreSQL read role, not the existing staff connection.
 const {Pool}=require('pg');
 if(!process.env.TEYZA_REGISTRATION_READ_DB_URL||!process.env.TEYZA_FIREBASE_WEB_API_KEY)throw Error('Registration staging credentials required.');
 const port=Number(process.env.TEYZA_REGISTRATION_PORT||'8789');
 if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid staging port.');
 const pool=new Pool({connectionString:process.env.TEYZA_REGISTRATION_READ_DB_URL,max:3,connectionTimeoutMillis:5000,statement_timeout:5000});
 const server=createServer(createGateway({pool,verify:createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY})}));
 server.listen(port,'127.0.0.1',()=>process.stdout.write('Teyza registration: loopback read-only stage 1. Public signup disabled.\n'));
 function close(){server.close(()=>pool.end().finally(()=>process.exit(0)));}
 process.once('SIGTERM',close);process.once('SIGINT',close);
}
module.exports={createGateway,createServer,readiness};
