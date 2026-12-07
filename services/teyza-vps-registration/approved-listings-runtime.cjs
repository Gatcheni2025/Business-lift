'use strict';
const {createServer}=require('./real-evidence-gateway.cjs');
const ROUTE='/api/registration/v1/approved-listings';
const DB='postgresql://teyza_approved_listing_reader@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
const keys=['id','name','businessType','shopCategory','area','address','latitude','longitude','directoryPlaceId','teyzaVerified','sellingEnabled'];
const coord=(v,a,b)=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
const text=(v,n)=>typeof v==='string'&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v);
function valid(x,k){return x&&Object.keys(x).length===keys.length&&keys.every(n=>Object.hasOwn(x,n))&&typeof x.id==='string'&&/^[a-f0-9-]{36}$/.test(x.id)&&text(x.name,250)&&x.name.trim()!==''&&text(x.address,240)&&text(x.area,100)&&text(x.businessType,80)&&x.shopCategory===k&&coord(x.latitude,-35,-22)&&coord(x.longitude,16,34)&&(x.directoryPlaceId===null||typeof x.directoryPlaceId==='string'&&/^ovt_[a-f0-9]{64}$/.test(x.directoryPlaceId))&&x.teyzaVerified===true&&x.sellingEnabled===false;}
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
  if([...u.searchParams].length!==4||['lat','lon','radius','category'].some(k=>u.searchParams.getAll(k).length!==1))return deny(400);
  const number=k=>{const x=u.searchParams.get(k);return /^-?\d+(?:\.\d+)?$/.test(x)?Number(x):NaN;};
  const lat=number('lat'),lon=number('lon'),radius=number('radius'),k=u.searchParams.get('category');
  if(!coord(lat,-35,-22)||!coord(lon,16,34)||!Number.isSafeInteger(radius)||radius<1000||radius>50000||!['spaza','variety','wholesale'].includes(k))return deny(400);
  const now=Math.floor(clock()/60000);if(now!==minute){minute=now;total=0;}
  if(++total>600||active>=3)return deny(429);active++;
  try{
   const r=(await db.query('SELECT teyza_registration.public_approved_nearby($1,$2,$3,$4) AS response',[lat,lon,radius,k])).rows[0]?.response,x=r?.result;
   if(r?.status!==200||x?.schema!==1||x.provider!=='teyza_verified'||!Array.isArray(x.entries)||x.entries.length>100||x.entries.some(e=>!valid(e,k))){diagnostic('APPROVED_LISTINGS response_contract_failed');return deny(503);}
   return {status:200,body:{schema:1,provider:'teyza_verified',entries:x.entries}};
  }catch(e){const code=typeof e?.code==='string'&&/^[A-Z0-9]{5}$/.test(e.code)?e.code:'XXXXX';diagnostic('APPROVED_LISTINGS query_failed sqlstate='+code);return deny(503);}finally{active--;}
 };
}
async function main(){
 const {Pool}=require('pg'),db=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:5000});
 db.on('error',()=>process.stderr.write('Listing database interrupted.\n'));
 try{
  const r=(await db.query("SELECT current_user AS role,NOT has_table_privilege(current_user,'teyza_registration.applications','SELECT,INSERT,UPDATE,DELETE') AS isolated,has_function_privilege(current_user,'teyza_registration.public_approved_nearby(double precision,double precision,integer,text)','EXECUTE') AS allowed")).rows[0];
  if(r?.role!=='teyza_approved_listing_reader'||r.isolated!==true||r.allowed!==true)throw Error('Reader role invalid');
  const server=createServer(createApprovedListings({db,enabled:process.env.TEYZA_APPROVED_LISTINGS_ENABLED==='true',diagnostic:message=>process.stderr.write(message+'\n')}));
  server.on('error',()=>db.end().finally(()=>process.exit(1)));
  server.listen(8794,'127.0.0.1',()=>process.stdout.write('Approved directory reader: loopback only.\n'));
  process.once('SIGTERM',()=>server.close(()=>db.end().finally(()=>process.exit(0))));
 }catch{process.stderr.write('Approved directory reader startup failed.\n');await db.end();process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createApprovedListings,ROUTE};
