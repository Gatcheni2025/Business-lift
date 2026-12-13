'use strict';
const http=require('node:http');
const {createMerchantGateway,ROUTE}=require('./production-card-merchant-gateway.cjs');
const {createVerifier}=require('/opt/teyza-commerce/current/owner-auth-compat.cjs');
const ROLE='teyza_commerce_api';
const DB='postgresql://'+ROLE+'@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
const response=(status,body)=>({status,body});
const unavailable=()=>response(503,{ok:false,error:'Commerce service unavailable.'});
// No payment credentials are loaded by this public service.
// Payment transport must use its independent role and be accepted separately.
async function checkRole(db){
 const r=(await db.query("SELECT current_user AS role,has_function_privilege(current_user,'teyza_registration.commerce_local_catalogue(double precision,double precision,integer)','EXECUTE') AS catalogue,has_function_privilege(current_user,'teyza_registration.commerce_growth_record_paid(text,text,text,timestamptz,integer,text)','EXECUTE') AS payment,has_table_privilege(current_user,'teyza_registration.commerce_orders','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
 if(r?.role!==ROLE||r.catalogue!==true||r.payment!==false||r.direct!==false)throw Error('Commerce database role isolation failed');
}
function createRuntime({db,verify,enabled=false,cardEnabled=process.env.TEYZA_SHOPPER_CARD_ACCEPTED==='true',clock=Date.now}={}){
 const privateHandler=createMerchantGateway({db,verify,enabled,cardEnabled,clock});
 async function cardReady(){try{return (await db.query('SELECT teyza_registration.shopper_card_release_ready() AS ready')).rows[0]?.ready===true;}catch{return false;}}
 let window=-Infinity,requests=0,inflight=0;
 return async req=>{
  try{
   if(req.method==='GET'&&req.url===ROUTE+'/health')return response(200,{ok:true,schema:1,merchantEnabled:enabled===true,paymentsEnabled:false,recurringSellingEnabled:false,customerCardPaymentsEnabled:enabled===true&&cardEnabled===true&&await cardReady(),shopperCardRuntimeConnected:cardEnabled===true});
   if(!enabled)return unavailable();
   if(req.method!=='GET')return await privateHandler(req);
   const u=new URL(req.url,'http://localhost');
   if(u.origin!=='http://localhost'||!['/catalogue','/ads'].some(s=>u.pathname===ROUTE+s))return response(404,{ok:false});
   if(req.headers?.origin!==undefined&&req.headers.origin!=='https://teyza.co.za')return response(403,{ok:false});
   const keys=[...u.searchParams.keys()];
   const catalogueV2=u.pathname===ROUTE+'/catalogue'&&u.searchParams.getAll('version').length===1&&u.searchParams.get('version')==='2';
   if(keys.length!==(catalogueV2?4:3)||!['latitude','longitude','radius'].every(k=>u.searchParams.getAll(k).length===1))return response(400,{ok:false});
   const lat=u.searchParams.get('latitude'),lon=u.searchParams.get('longitude'),radius=u.searchParams.get('radius');
   if(!/^-?[0-9]{1,3}(?:\.[0-9]{1,12})?$/.test(lat)||!/^-?[0-9]{1,3}(?:\.[0-9]{1,12})?$/.test(lon)||!/^[0-9]{4,5}$/.test(radius))return response(400,{ok:false});
   const a=Number(lat),b=Number(lon),c=Number(radius);
   if(a< -35||a> -22||b<16||b>34||c<1000||c>20000)return response(400,{ok:false});
   const now=clock();if(now-window>=60000){window=now;requests=0;}
   if(++requests>240||inflight>=8)return response(429,{ok:false});inflight++;
   try{
    const fn=u.pathname.endsWith('/catalogue')?(catalogueV2?'commerce_local_catalogue_v2':'commerce_local_catalogue'):'commerce_public_ads';
    const r=(await db.query('SELECT teyza_registration.'+fn+'($1,$2,$3) AS response',[a,b,c])).rows[0]?.response;
    if(r?.status!==200)return response(503,{ok:false});
    const name=fn==='commerce_public_ads'?'ads':'entries';
    if(!Array.isArray(r.result?.[name]))return unavailable();
    return response(200,{ok:true,schema:catalogueV2?2:1,[name]:r.result[name]});
   }finally{inflight--;}
  }catch{return unavailable();}
 };
}
function createServer(handle){
 const server=http.createServer({maxHeaderSize:16384,requestTimeout:20000,headersTimeout:10000},async(req,res)=>{
  let out;
  try{out=await handle({method:req.method,url:req.url,headers:req.headers,readBytes:async len=>{
   let size=0;const chunks=[];
   for await(const c of req){size+=c.length;if(size>len||size>16000)throw Object.assign(Error('Body too large'),{status:400});chunks.push(c);}
   if(size!==len)throw Object.assign(Error('Invalid body'),{status:400});return Buffer.concat(chunks,size);
  }});}catch{out=unavailable();}
  res.writeHead(out.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'",'Connection':'close'});res.end(JSON.stringify(out.body));
 });server.maxConnections=16;return server;
}
async function main(){
 const {Pool}=require('pg');
 const db=new Pool({connectionString:DB,max:4,connectionTimeoutMillis:4000,statement_timeout:8000});
 db.on('error',()=>process.stderr.write('Commerce database interrupted.\n'));
 try{
  await checkRole(db);
  const enabled=process.env.TEYZA_COMMERCE_ACCEPTED==='true';
  const verify=enabled?createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY}):async()=>{throw Error('Locked');};
  const server=createServer(createRuntime({db,verify,enabled}));
  server.on('error',()=>{process.stderr.write('Commerce listener unavailable.\n');db.end().finally(()=>process.exit(1));});
  server.listen(18791,'127.0.0.1',()=>process.stdout.write('Commerce loopback ready; payments locked.\n'));
  const stop=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{process.stderr.write('Commerce runtime startup rejected.\n');await db.end();process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createRuntime,createServer,checkRole};
