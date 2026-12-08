'use strict';
const {createServer}=require('./real-evidence-gateway.cjs');
const ROUTE='/api/registration/v1/approved-listings';
const DB='postgresql://teyza_approved_listing_reader@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
const keys=['id','name','businessType','shopCategory','area','address','latitude','longitude','directoryPlaceId','teyzaVerified','sellingEnabled'];
const cardKeys=['cashAccepted','onlinePaymentsAccepted','publicPhone','publicWhatsApp'];
const number=v=>v===null||typeof v==='string'&&/^\+27[0-9]{9}$/.test(v);
function cardShape(x,base,search=false){
 const extended=[...base,...cardKeys,...(search?['sellingEnabled']:[])];
 const exact=k=>Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
 return exact(base)||exact(extended)&&typeof x.cashAccepted==='boolean'&&x.onlinePaymentsAccepted===false&&number(x.publicPhone)&&number(x.publicWhatsApp)&&(!search||x.sellingEnabled===false);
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
