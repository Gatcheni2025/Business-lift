'use strict';
const http=require('node:http');
const {createAdminNativeInvite}=require('./admin-native-invite.cjs');
const {createNativeAgentMailClient}=require('./native-agent-mail.cjs');
const SOCKET='/run/teyza-agent-mail-125/mail.sock';
const fail=status=>Object.assign(Error('Agent management unavailable.'),{status});
function relayHealth(socketPath=SOCKET){
 return new Promise(resolve=>{
  const req=http.request({socketPath,path:'/health',method:'GET',timeout:2000},res=>{
   let size=0,parts=[];
   res.on('data',part=>{size+=part.length;if(size>1024){res.destroy();resolve(false);}else parts.push(part);});
   res.on('error',()=>resolve(false));
   res.on('end',()=>{try{resolve(res.statusCode===200&&JSON.parse(Buffer.concat(parts).toString('utf8')).ready===true);}catch{resolve(false);}});
  });
  req.on('error',()=>resolve(false));req.on('timeout',()=>{req.destroy();resolve(false);});req.end();
 });
}
function createAdminNativeRoute({db,directory,health=relayHealth,deliver=createNativeAgentMailClient(SOCKET)}={}){
 if(!db||typeof db.query!=='function'||typeof directory!=='function'||typeof health!=='function'||typeof deliver!=='function')throw Error('Authenticated agent directory and relay required');
 const available=async()=>{try{return await health()===true;}catch{return false;}};
 return async(id,token,action,input)=>{
  if(id?.role!=='admin'||id?.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403);
  if(action==='agent-list'){
   const result=await directory(id,token,action,input);
   return {...result,nativeInviteEnabled:await available()};
  }
  if(action==='agent-create')return directory(id,token,action,input);
  if(action!=='agent-invite')throw fail(404);
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==1||
      typeof input.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.id))throw fail(400);
  if(!await available())throw fail(503);
  // The existing gateway rechecks the Admin session and the SQL function
  // independently verifies its digest under SECURITY DEFINER.
  const invite=createAdminNativeInvite({db,deliver,ready:()=>true});
  return invite(id,token,input);
 };
}
module.exports={relayHealth,createAdminNativeRoute};
