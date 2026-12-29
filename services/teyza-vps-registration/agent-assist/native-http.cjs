'use strict';
const http=require('node:http');
const PREFIX='/api/registration/v1/agent-native/';
const ACTIONS=new Set(['readiness','agent_setup','agent_login','agent_me','agent_logout','agent_list','create','owner_otp','owner_password_setup','owner_password_ticket','owner_password_login','owner_login_otp_start','owner_login_otp_confirm','owner_status','owner_location','owner_logout','owner_trial_begin','owner_trial_cancel','owner_trial_submit','owner_review_context','owner_review_submit','owner_free_final_submit']);
const generic=(status=503)=>({status,result:{schema:1,message:'Registration unavailable.'}});
function createNativeHttp({handle,requestSource,allowedOrigins=['https://teyza.co.za']}={}){
 if(typeof handle!=='function'||typeof requestSource!=='function')throw Error('Trusted native ingress required.');
 const server=http.createServer({requestTimeout:15000,headersTimeout:8000,maxHeaderSize:8192},async(req,res)=>{
  let reply;
  try{
   const action=req.url?.startsWith(PREFIX)?req.url.slice(PREFIX.length):'';
   if(!ACTIONS.has(action))reply=generic(404);
   else if(req.method!==(action==='readiness'?'GET':'POST'))reply=generic(405);
   else if(req.headers.origin!==undefined&&!allowedOrigins.includes(req.headers.origin))reply=generic(403);
   else {
    const requestKey=await requestSource(req);
    if(typeof requestKey!=='string'||!requestKey||requestKey.length>512)reply=generic(403);
    else{
     let body={};const bearer=typeof req.headers.authorization==='string'&&/^Bearer vps1\.[A-Za-z0-9_-]{43}$/.test(req.headers.authorization)?req.headers.authorization.slice(7):null;
     if(req.method==='POST'){
      if(String(req.headers['content-type']||'').split(';')[0]!=='application/json'||req.headers['transfer-encoding']!==undefined)throw Object.assign(Error(),{status:400});
      const n=Number(req.headers['content-length']);if(!Number.isInteger(n)||n<2||n>8192)throw Object.assign(Error(),{status:400});
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>n||size>8192)throw Object.assign(Error(),{status:400});chunks.push(chunk);}
      if(size!==n)throw Object.assign(Error(),{status:400});
      body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if(!body||typeof body!=='object'||Array.isArray(body))throw Object.assign(Error(),{status:400});
     }
     reply=await handle({action,bearer,body,requestKey});
    }
   }
  }catch(e){reply=generic(e instanceof SyntaxError||e?.status===400?400:503);}
  const status=Number.isInteger(reply?.status)&&reply.status>=200&&reply.status<=599?reply.status:503;
  const output=JSON.stringify(reply?.result?.schema===1?reply.result:generic().result);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Length':Buffer.byteLength(output)});
  res.end(output);
 });server.maxConnections=64;return server;
}
module.exports={createNativeHttp};
