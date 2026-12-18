'use strict';
const http=require('node:http');
const PREFIX='/api/registration/v1/agent-assist/';
const ACTIONS=new Set(['readiness','create','agent_list','owner_otp','owner_password_setup','owner_status','owner_activate','owner_password_login','owner_login_otp_start','owner_login_otp_confirm','admin_create_agent','admin_list_agents']);
const publicActions=new Set(['readiness','owner_otp','owner_password_login','owner_login_otp_start','owner_login_otp_confirm']);
const message=(status=503)=>({status,result:{schema:1,message:'Registration unavailable.'}});
function createAgentHttp({handle,requestSource,allowedOrigins=['https://teyza.co.za','https://admin.teyza.co.za']}={}){
 if(typeof handle!=='function'||typeof requestSource!=='function')throw Error('Private ingress dependencies required.');
 return http.createServer(async(req,res)=>{
  let reply;
  try{
   const action=req.url?.startsWith(PREFIX)?req.url.slice(PREFIX.length):'';
   if(!ACTIONS.has(action))reply=message(404);
   else if(req.method!==(action==='readiness'?'GET':'POST'))reply=message(405);
   else if(req.headers.origin!==undefined&&!allowedOrigins.includes(req.headers.origin))reply=message(403);
   else{
    const requestKey=await requestSource(req);
    if(typeof requestKey!=='string'||!requestKey||requestKey.length>512)reply=message(403);
    else {
     const bearer=typeof req.headers.authorization==='string'&&/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(req.headers.authorization)?req.headers.authorization.slice(7):null;
     if(!publicActions.has(action)&&!bearer)reply=message(401);
     else{
      let body={};
      if(req.method==='POST'){
       if(String(req.headers['content-type']||'').split(';')[0]!=='application/json'||req.headers['transfer-encoding']!==undefined)throw Object.assign(Error(),{status:400});
       const n=Number(req.headers['content-length']);
       if(!Number.isInteger(n)||n<2||n>8192)throw Object.assign(Error(),{status:400});
       let size=0;const chunks=[];
       for await(const chunk of req){size+=chunk.length;if(size>n||size>8192)throw Object.assign(Error(),{status:400});chunks.push(chunk);}
       if(size!==n)throw Object.assign(Error(),{status:400});
       body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
       if(!body||typeof body!=='object'||Array.isArray(body))throw Object.assign(Error(),{status:400});
      }
      reply=await handle({action,bearer,body,requestKey});
     }
    }
   }
  }catch(e){reply=message(e instanceof SyntaxError?400:e.status===400?400:503);}
  const status=Number.isInteger(reply?.status)&&reply.status>=200&&reply.status<=599?reply.status:503;
  const output=JSON.stringify(reply?.result?.schema===1?reply.result:message().result);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Length':Buffer.byteLength(output)});
  res.end(output);
 });
}
module.exports={createAgentHttp};
