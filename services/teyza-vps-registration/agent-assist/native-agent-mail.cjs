'use strict';
const {createHash}=require('node:crypto');
const http=require('node:http');
const email=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const token=/^[A-Za-z0-9_-]{43}$/;
function createPgAgentMailRepository(pool){
 if(!pool||typeof pool.query!=='function')throw Error('Private mail database required');
 const call=async(sql,args)=>(await pool.query(sql,args)).rows[0]?.response;
 return {
  claim:(hash,to)=>call('SELECT teyza_agent_assist.native_agent_invite_claim_delivery($1,$2) AS response',[hash,to]),
  finish:(hash,state)=>call('SELECT teyza_agent_assist.native_agent_invite_finish_delivery($1,$2) AS response',[hash,state])
 };
}
function createNativeAgentMail({repository,send}={}){
 if(!repository||typeof send!=='function')throw Error('Private mail transport required');
 return async function deliver(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||
     !Object.hasOwn(input,'to')||!Object.hasOwn(input,'setupUrl')||typeof input.to!=='string'||
     input.to.length>254||input.to!==input.to.trim().toLowerCase()||!email.test(input.to)||typeof input.setupUrl!=='string')return false;
  let u;try{u=new URL(input.setupUrl);}catch{return false;}
  if(u.origin!=='https://teyza.co.za'||u.pathname!=='/agent-setup.html'||u.username||u.password||u.search||!token.test(u.hash.slice(1)))return false;
  const hash=createHash('sha256').update(u.hash.slice(1)).digest('hex');
  if(await repository.claim(hash,input.to)!==true)return false;
  let accepted=false;
  try{
   accepted=await send({to:input.to,subject:'Set up your Teyza field agent account',
    text:'You have been invited by Teyza Admin to set up your field agent account. Open your private link within one hour and choose your own password. Do not forward this link or share your password. If you did not expect this invitation, contact support@teyza.co.za.\n\n'+u.href,
    html:'<p>You have been invited by Teyza Admin to set up your field agent account.</p><p><a href="'+u.href+'">Set up your Teyza account</a></p><p>This private link expires in one hour. Do not forward it or share your password. If you did not expect this invitation, contact support@teyza.co.za.</p>'})===true;
  }catch{/* Never retry an ambiguous provider outcome. */}
  if(await repository.finish(hash,accepted?'accepted':'unconfirmed')!==true)return false;
  return accepted;
 };
}
// This is a private UNIX-socket relay; caller has to be a process with
// access to the protected socket. The DB reservation is independent of that
// local permission and forbids arbitrary destinations, messages and replay.
function createNativeAgentMailServer({deliver}={}){
 if(typeof deliver!=='function')throw Error('Private mail delivery required');
 return http.createServer(async(req,res)=>{
  const reply=(status,accepted)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({accepted}));};
  try{
   if(req.method==='GET'&&req.url==='/health'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({ready:true}));}
   if(req.method!=='POST'||req.url!=='/agent-invitation'||req.headers['content-type']!=='application/json')return reply(404,false);
   let size=0,parts=[];for await(const chunk of req){size+=chunk.length;if(size>4096){reply(413,false);return;}parts.push(chunk);}
   const input=JSON.parse(Buffer.concat(parts).toString('utf8'));
   return await deliver(input)===true?reply(200,true):reply(503,false);
  }catch{return reply(503,false);}
 });
}
function createNativeAgentMailClient(socketPath){
 if(typeof socketPath!=='string'||!socketPath.startsWith('/run/teyza-agent-mail-125/'))throw Error('Dedicated local mail socket required');
 return input=>new Promise(resolve=>{
  const body=JSON.stringify(input),req=http.request({socketPath,path:'/agent-invitation',method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},timeout:22000},res=>{
   let size=0,parts=[];res.on('data',b=>{size+=b.length;if(size>4096){res.destroy();resolve(false);}else parts.push(b);});res.on('error',()=>resolve(false));
   res.on('end',()=>{try{resolve(res.statusCode===200&&JSON.parse(Buffer.concat(parts).toString('utf8')).accepted===true);}catch{resolve(false);}});
  });
  req.on('timeout',()=>{req.destroy();resolve(false);});req.on('error',()=>resolve(false));req.end(body);
 });
}
module.exports={createPgAgentMailRepository,createNativeAgentMail,createNativeAgentMailServer,createNativeAgentMailClient};
