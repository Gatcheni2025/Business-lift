'use strict';
const {createHash}=require('node:crypto'),http=require('node:http');
const email=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/,token=/^[A-Za-z0-9_-]{43}$/;
const SOCKET='/run/teyza-owner-billing-125/mail.sock';
function createBillingMail({db,send}={}){
 if(typeof db?.query!=='function'||typeof send!=='function')throw Error('Private billing mail dependencies required');
 const q=async(sql,args)=>(await db.query(sql,args)).rows[0]?.response;
 return async input=>{
  if(!input||Object.keys(input).length!==2||typeof input.to!=='string'||input.to.length>254||
     input.to!==input.to.trim().toLowerCase()||!email.test(input.to)||typeof input.token!=='string'||!token.test(input.token))return false;
  const hash=createHash('sha256').update(input.token).digest('hex');
  if(await q('SELECT teyza_agent_assist.native_billing_mail_claim($1,$2) AS response',[hash,input.to])!==true)return false;
  let accepted=false;
  try{accepted=await send({to:input.to,subject:'Verify your Teyza selling billing email',
   text:'You requested optional selling on Teyza at R99/month. Confirm your billing email in your signed-in Teyza account using this private code within 14 minutes. This does not approve a payment or change your mobile sign-in. Do not share the code. If you did not request this, ignore this email.\n\n'+input.token})===true;}catch{}
  if(await q('SELECT teyza_agent_assist.native_billing_mail_finish($1,$2) AS response',[hash,accepted?'accepted':'unconfirmed'])!==true)return false;
  return accepted;
 };
}
function createBillingMailServer({deliver}={}){
 if(typeof deliver!=='function')throw Error('Private delivery required');
 return http.createServer({requestTimeout:25000,headersTimeout:5000,maxHeaderSize:4096},async(req,res)=>{
  const reply=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
  try{
   if(req.method==='GET'&&req.url==='/health')return reply(200,{ready:true});
   if(req.method!=='POST'||req.url!=='/billing-proof'||req.headers['content-type']!=='application/json'||req.headers['transfer-encoding']!==undefined)return reply(404,{accepted:false});
   const len=Number(req.headers['content-length']);if(!Number.isInteger(len)||len<2||len>1024)return reply(400,{accepted:false});
   let n=0;const parts=[];for await(const chunk of req){n+=chunk.length;if(n>len)return reply(413,{accepted:false});parts.push(chunk);}
   if(n!==len)return reply(400,{accepted:false});
   const yes=await deliver(JSON.parse(Buffer.concat(parts).toString('utf8')))===true;
   return reply(yes?200:503,{accepted:yes});
  }catch{return reply(503,{accepted:false});}
 });
}
function createBillingMailClient(socketPath=SOCKET){
 if(socketPath!==SOCKET)throw Error('Dedicated billing socket required');
 return input=>new Promise(resolve=>{
  const body=JSON.stringify(input),req=http.request({socketPath,path:'/billing-proof',method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},timeout:22000},res=>{
   let size=0,parts=[];res.on('data',b=>{size+=b.length;if(size>4096){res.destroy();resolve(false);}else parts.push(b);});
   res.on('error',()=>resolve(false));res.on('end',()=>{try{resolve(res.statusCode===200&&JSON.parse(Buffer.concat(parts).toString('utf8')).accepted===true);}catch{resolve(false);}});
  });req.on('timeout',()=>{req.destroy();resolve(false);});req.on('error',()=>resolve(false));req.end(body);
 });
}
function checkBillingMail(){
 return new Promise(resolve=>{
  const req=http.request({socketPath:SOCKET,path:'/health',method:'GET',timeout:5000},res=>{
   let n=0,parts=[];res.on('data',b=>{n+=b.length;if(n>1024){res.destroy();resolve(false);}else parts.push(b);});
   res.on('error',()=>resolve(false));res.on('end',()=>{try{resolve(res.statusCode===200&&JSON.parse(Buffer.concat(parts).toString('utf8')).ready===true);}catch{resolve(false);}});
  });req.on('timeout',()=>{req.destroy();resolve(false);});req.on('error',()=>resolve(false));req.end();
 });
}
module.exports={createBillingMail,createBillingMailServer,createBillingMailClient,checkBillingMail,SOCKET};
