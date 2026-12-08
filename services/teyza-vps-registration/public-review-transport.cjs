'use strict';
// Private Unix-socket transport between the authenticated staff gateway
// and the isolated database review role. Never expose this via NGINX.
// Every operation is independently session-checked by the DB review functions.
const http=require('node:http');
const SOCKET='/run/teyza-public-review/review.sock';
const PREFIX='/internal/registration-review/';
const ACTIONS=Object.freeze(['attestations','grant','list','view','review','membership-status','final-list','final-decide','finance','growth-list','growth-location-decide','growth-ad-publish','growth-ad-studio']);
const MAX=14*1024*1024,REQUEST=8192;
const tokenValid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const fail=status=>Object.assign(Error('Secure business review unavailable.'),{status});
function createReviewHandler({bridge,enabled=false}={}){
 if(typeof bridge!=='function')throw Error('Private review bridge required');
 let active=0;
 return async req=>{
  const deny=status=>({status,body:{error:'Secure business review unavailable.'}});
  if(req.method==='GET'&&req.url==='/health')return {status:200,body:{schema:1,reviewReady:enabled===true}};
  if(enabled!==true||typeof req.url!=='string'||!req.url.startsWith(PREFIX))return deny(404);
  const action=req.url.slice(PREFIX.length),h=req.headers||{};
  if(!ACTIONS.includes(action))return deny(404);
  if(req.method!=='POST')return deny(405);
  if(h.origin!==undefined||h['transfer-encoding']!==undefined)return deny(400);
  const token=typeof h.authorization==='string'&&h.authorization.startsWith('Bearer ')?h.authorization.slice(7):null;
  if(!tokenValid(token))return deny(401);
  if(h['content-type']!=='application/json'||!/^[1-9][0-9]{0,3}$/.test(h['content-length']||''))return deny(400);
  const len=Number(h['content-length']);
  if(len>REQUEST)return deny(400);
  if(active>=2)return deny(429);
  active++;
  try{
   const b=await req.readBytes(len);
   if(!Buffer.isBuffer(b)||b.length!==len)return deny(400);
   let input;try{input=JSON.parse(b.toString('utf8'));}catch{return deny(400);}finally{b.fill(0);}
   if(!object(input))return deny(400);
   // The staff gateway has already checked role/scope; the protected DB
   // functions resolve the *actual* reviewer from this original session
   // token again. No owner/staff identity supplied by the browser is used.
   const r=await bridge({role:'admin',scope:'full'},token,action,input);
   if(action==='view'){
    if(r?.mime!=='image/jpeg'||!Buffer.isBuffer(r.bytes)||r.bytes.length<5||r.bytes.length>10*1024*1024){r?.bytes?.fill?.(0);return deny(503);}
    try{return {status:200,body:{mime:'image/jpeg',base64:r.bytes.toString('base64')}};}finally{r.bytes.fill(0);}
   }
   if(!object(r))return deny(503);
   return {status:200,body:r};
  }catch(e){return deny([400,401,403,404,409,429].includes(e?.status)?e.status:503);}
  finally{active--;}
 };
}
function makeReviewClient({socketPath=SOCKET,requestImpl=http.request}={}){
 // The path is trusted installation configuration, never an HTTP input.
 if(typeof socketPath!=='string'||!socketPath.startsWith('/')||socketPath.includes('\0'))throw Error('Private review socket required');
 return async(id,token,action,input)=>{
  if(id?.role!=='admin'||id.scope!=='full'||!tokenValid(token))throw fail(403);
  if(!ACTIONS.includes(action)||!object(input))throw fail(400);
  const body=Buffer.from(JSON.stringify(input));
  if(body.length>REQUEST)throw fail(400);
  return new Promise((resolve,reject)=>{
   const req=requestImpl({socketPath,path:PREFIX+action,method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(body.length),Connection:'close'}},res=>{
    let size=0;const chunks=[];
    res.on('data',c=>{size+=c.length;if(size>MAX){res.destroy();req.destroy();reject(fail(503));return;}chunks.push(c);});
    res.on('error',()=>reject(fail(503)));
    res.on('end',()=>{
     if(res.statusCode!==200){reject(fail([400,401,403,404,409,429].includes(res.statusCode)?res.statusCode:503));return;}
     if(!/^application\/json(?:;|$)/i.test(res.headers['content-type']||'')){reject(fail(503));return;}
     try{
      const x=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
      if(!object(x))throw fail(503);
      if(action==='view'&&(x.mime!=='image/jpeg'||typeof x.base64!=='string'||x.base64.length>13981016||!/^[A-Za-z0-9+/]+={0,2}$/.test(x.base64)))throw fail(503);
      resolve(x);
     }catch{reject(fail(503));}finally{for(const chunk of chunks)chunk.fill(0);}
    });
   });
   req.setTimeout(action==='growth-ad-studio'&&input.action==='save'?65000:20000,()=>req.destroy());
   req.on('error',()=>reject(fail(503)));
   req.end(body,()=>body.fill(0));
  });
 };
}
module.exports={createReviewHandler,makeReviewClient,SOCKET,PREFIX,ACTIONS};
