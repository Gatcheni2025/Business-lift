'use strict';
const {createServer}=require('./real-evidence-gateway.cjs');
const {createHash}=require('node:crypto');
const PHOTO='/public-business-logos/';
const ROUTE='/api/registration/v1/approved-listings';
const DB='postgresql://teyza_approved_listing_reader@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
const keys=['id','name','businessType','shopCategory','area','address','latitude','longitude','directoryPlaceId','teyzaVerified','sellingEnabled'];
const cardKeys=['cashAccepted','onlinePaymentsAccepted','publicPhone','publicWhatsApp'];
const number=v=>v===null||typeof v==='string'&&/^\+27[0-9]{9}$/.test(v);
function cardShape(x,base,search=false){
 const extended=[...base,...cardKeys,...(search?['sellingEnabled']:[])];
 const exact=k=>Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
 const photo=typeof x.id==='string'&&typeof x.logoUrl==='string'&&x.logoUrl.startsWith('https://teyza.co.za'+PHOTO+x.id+'-')&&/^[a-f0-9]{64}\.jpg$/.test(x.logoUrl.slice(('https://teyza.co.za'+PHOTO+x.id+'-').length));
 return exact(base)||(exact(extended)||exact([...extended,'logoUrl'])&&photo)&&typeof x.cashAccepted==='boolean'&&x.onlinePaymentsAccepted===false&&number(x.publicPhone)&&number(x.publicWhatsApp)&&(!search||x.sellingEnabled===false);
}
const coord=(v,a,b)=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
const text=(v,n)=>typeof v==='string'&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v);
function valid(x,k){return x&&cardShape(x,keys)&&typeof x.id==='string'&&/^[a-f0-9-]{36}$/.test(x.id)&&text(x.name,250)&&x.name.trim()!==''&&text(x.address,240)&&text(x.area,100)&&text(x.businessType,80)&&x.shopCategory===k&&coord(x.latitude,-35,-22)&&coord(x.longitude,16,34)&&(x.directoryPlaceId===null||typeof x.directoryPlaceId==='string'&&/^ovt_[a-f0-9]{64}$/.test(x.directoryPlaceId))&&x.teyzaVerified===true&&x.sellingEnabled===false;}
const searchKeys=['id','name','category','businessType','address','area','city','province','mapPublicationPending','teyzaVerified'];
function validSearch(x){return x&&cardShape(x,searchKeys,true)&&typeof x.id==='string'&&/^[a-f0-9-]{36}$/.test(x.id)&&text(x.name,250)&&x.name.trim()!==''&&['spaza','retail','wholesale'].includes(x.category)&&text(x.businessType,80)&&text(x.address,240)&&text(x.area,100)&&text(x.city,100)&&text(x.province,80)&&typeof x.mapPublicationPending==='boolean'&&x.teyzaVerified===true;}
function createApprovedListings({db,enabled=false,clock=Date.now,diagnostic=()=>{}}={}){
 if(!db)throw Error('Reader required');
 let minute=-1,total=0,active=0;
 return async req=>{
  const deny=status=>({status,body:{schema:1,status:'unavailable'}});
  if(req.method==='GET'&&req.url==='/health')return {status:200,body:{schema:1,approvedListingsReady:enabled===true}};
  if(!enabled)return deny(404);
  if(req.method!=='GET')return deny(405);
  let u;try{u=new URL(req.url,'https://teyza.co.za');}catch{return deny(400);}
  if(u.origin!=='https://teyza.co.za'||u.pathname!==ROUTE)return deny(404);
  const search=u.searchParams.has('q');
  const q=search?u.searchParams.get('q').trim():null;
  if(search){
   if([...u.searchParams].length!==1||q.length<2||q.length>80||/[\x00-\x1f\x7f]/.test(q))return deny(400);
  }else if([...u.searchParams].length!==4||['lat','lon','radius','category'].some(k=>u.searchParams.getAll(k).length!==1))return deny(400);
  const number=k=>{const x=u.searchParams.get(k);return /^-?\d+(?:\.\d+)?$/.test(x)?Number(x):NaN;};
  const lat=number('lat'),lon=number('lon'),radius=number('radius'),k=u.searchParams.get('category');
  if(!search&&(!coord(lat,-35,-22)||!coord(lon,16,34)||!Number.isSafeInteger(radius)||radius<1000||radius>50000||!['spaza','variety','wholesale'].includes(k)))return deny(400);
  const now=Math.floor(clock()/60000);if(now!==minute){minute=now;total=0;}
  if(++total>600||active>=3)return deny(429);active++;
  try{
   const r=(await db.query(search?'SELECT teyza_registration.public_approved_business_search($1) AS response':'SELECT teyza_registration.public_approved_nearby($1,$2,$3,$4) AS response',search?[q]:[lat,lon,radius,k])).rows[0]?.response,x=r?.result;
   if(search){
    if(r?.status!==200||x?.schema!==1||x.provider!=='teyza_verified_search'||!Array.isArray(x.entries)||x.entries.length>50||x.entries.some(e=>!validSearch(e))){diagnostic('APPROVED_LISTINGS search_contract_failed');return deny(503);}
    return {status:200,body:{schema:1,provider:'teyza_verified_search',entries:x.entries}};
   }
   if(r?.status!==200||x?.schema!==1||x.provider!=='teyza_verified'||!Array.isArray(x.entries)||x.entries.length>100||x.entries.some(e=>!valid(e,k))){diagnostic('APPROVED_LISTINGS response_contract_failed');return deny(503);}
   return {status:200,body:{schema:1,provider:'teyza_verified',entries:x.entries}};
  }catch(e){const code=typeof e?.code==='string'&&/^[A-Z0-9]{5}$/.test(e.code)?e.code:'XXXXX';diagnostic('APPROVED_LISTINGS query_failed sqlstate='+code);return deny(503);}finally{active--;}
 };
}
function createApprovedPhoto({db,enabled=false,clock=Date.now}={}){
 let minute=-1,total=0,active=0;
 return async ({method,url})=>{
  const deny=status=>({status,bytes:null});
  if(method!=='GET'&&method!=='HEAD')return deny(405);
  if(!enabled)return deny(404);
  const match=/^\/public-business-logos\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-([a-f0-9]{64})\.jpg$/.exec(url);
  if(!match)return deny(404);
  const now=Math.floor(clock()/60000);if(now!==minute){minute=now;total=0;}
  if(++total>600||active>=3)return deny(429);active++;
  try{
   const jpeg=(await db.query('SELECT teyza_registration.public_business_photo_read($1,$2) AS photo',[match[1],match[2]])).rows[0]?.photo;
   if(jpeg==null)return deny(404);
   if(!Buffer.isBuffer(jpeg)||jpeg.length<128||jpeg.length>1048576||createHash('sha256').update(jpeg).digest('hex')!==match[2])return deny(503);
   return {status:200,bytes:jpeg};
  }catch{return deny(503);}finally{active--;}
 };
}
function attachPhotoRoute(server,photo){
 const listeners=server.listeners('request');
 if(listeners.length!==1)throw Error('Unexpected directory listener');
 const original=listeners[0];server.removeListener('request',original);
 server.on('request',async(req,res)=>{
  if(!req.url?.startsWith(PHOTO)){original(req,res);return;}
  let result;try{result=await photo({method:req.method,url:req.url});}catch{result={status:503,bytes:null};}
  res.writeHead(result.status,{'Content-Type':result.status===200?'image/jpeg':'text/plain; charset=utf-8',
   'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'",'X-Frame-Options':'DENY',
   ...(result.bytes?{'Content-Length':result.bytes.length}:{}),'Connection':'close'});
  res.end(req.method==='HEAD'?undefined:result.bytes??undefined);
 });
 return server;
}
async function main(){
 const {Pool}=require('pg'),db=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:5000});
 db.on('error',()=>process.stderr.write('Listing database interrupted.\n'));
 try{
  const r=(await db.query("SELECT current_user AS role,NOT has_table_privilege(current_user,'teyza_registration.applications','SELECT,INSERT,UPDATE,DELETE') AS isolated,has_function_privilege(current_user,'teyza_registration.public_approved_nearby(double precision,double precision,integer,text)','EXECUTE') AS allowed")).rows[0];
  if(r?.role!=='teyza_approved_listing_reader'||r.isolated!==true||r.allowed!==true)throw Error('Reader role invalid');
  const photoRole=(await db.query("SELECT has_function_privilege(current_user,'teyza_registration.public_business_photo_read(text,text)','EXECUTE') AS read,has_function_privilege(current_user,'teyza_registration.public_business_photo_manage(text,text,bytea,uuid,text,text,boolean)','EXECUTE') AS write,has_table_privilege(current_user,'teyza_registration.public_business_photos','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
  if(photoRole?.read!==true||photoRole.write!==false||photoRole.direct!==false)throw Error('Photo reader role invalid');
  const enabled=process.env.TEYZA_APPROVED_LISTINGS_ENABLED==='true';
  const server=attachPhotoRoute(createServer(createApprovedListings({db,enabled,diagnostic:message=>process.stderr.write(message+'\n')})),createApprovedPhoto({db,enabled}));
  server.on('error',()=>db.end().finally(()=>process.exit(1)));
  server.listen(8794,'127.0.0.1',()=>process.stdout.write('Approved directory reader: loopback only.\n'));
  process.once('SIGTERM',()=>server.close(()=>db.end().finally(()=>process.exit(0))));
 }catch{process.stderr.write('Approved directory reader startup failed.\n');await db.end();process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createApprovedListings,createApprovedPhoto,attachPhotoRoute,ROUTE};
