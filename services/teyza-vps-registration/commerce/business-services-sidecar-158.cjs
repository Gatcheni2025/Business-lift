'use strict';
// Separate listener: does not intercept or replace any legacy commerce routes.
const http=require('node:http');
const {createRequire}=require('node:module');
const {ROUTE,createBusinessServicesHandler}=require('./business-services-158.cjs');
const legacyRequire=createRequire('/opt/teyza-approved-location/approved-location-entry.cjs');
const expectedPort=18798;
function createServer(handle){
 const server=http.createServer({maxHeaderSize:16384,requestTimeout:20000,headersTimeout:10000},async(req,res)=>{
  let out;
  try{
   if(req.url!==ROUTE)out={status:404,body:{ok:false}};
   else out=await handle({url:req.url,method:req.method,headers:req.headers,readBytes:async len=>{
    let total=0;const chunks=[];
    for await(const chunk of req){
     total+=chunk.length;
     if(total>len||total>12000)throw Object.assign(Error('Invalid request size'),{status:400});
     chunks.push(chunk);
    }
    if(total!==len)throw Object.assign(Error('Invalid request size'),{status:400});
    return Buffer.concat(chunks,total);
   }});
  }catch{out={status:503,body:{ok:false}};}
  res.writeHead(out.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'",'Connection':'close'});
  res.end(JSON.stringify(out.body));
 });
 server.maxConnections=16;
 return server;
}
async function main(){
 let db;
 try{
  if(!process.env.TEYZA_FIREBASE_WEB_API_KEY)throw Error('Missing existing identity configuration');
  const {Pool}=legacyRequire('pg');
  const {createVerifier}=legacyRequire('/opt/teyza-commerce/current/owner-auth-compat.cjs');
  const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  db=new Pool({connectionString:'postgresql://teyza_commerce_api@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:4,connectionTimeoutMillis:4000,statement_timeout:8000});
  db.on('error',()=>process.stderr.write('Business services database interrupted.\n'));
  const p=(await db.query("SELECT current_user='teyza_commerce_api' AS role, has_function_privilege(current_user,'teyza_registration.bs_api(text,text,text,text,text,jsonb)','EXECUTE') AS allowed, (SELECT count(*)=6 AND NOT coalesce(bool_or(has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE')),true) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='teyza_registration' AND c.relname IN ('bs_offers','bs_requests','bs_matches','bs_quotes','bs_bookings','bs_events')) AS isolated")).rows[0];
  if(p?.role!==true||p.allowed!==true||p.isolated!==true)throw Error('Role isolation check failed');
  const server=createServer(createBusinessServicesHandler({db,verify,enabled:true}));
  server.on('error',()=>db.end().finally(()=>process.exit(1)));
  server.listen(expectedPort,'127.0.0.1',()=>process.stdout.write('Business services 158 ready; checkout disabled.\n'));
  const stop=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{if(db)await db.end();process.stderr.write('Business services startup rejected.\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createServer};
