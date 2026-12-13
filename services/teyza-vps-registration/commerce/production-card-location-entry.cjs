'use strict';
// Location follow-up only; existing merchant runtime and payment process
// are unchanged. Owners may confirm a selected map pin; legacy GPS review remains compatible.
const ROOT='/opt/teyza-commerce/current',ROUTE='/api/commerce/v1/location';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const deny=status=>({status,body:{ok:false,error:'Business location verification unavailable.'}});
function createLocationHandler({db,verify,merchant,clock=Date.now}){
 let window=-Infinity,total=0,inflight=0;
 return async req=>{
  if(req.url!==ROUTE)return merchant(req);
  let reserved=false;
  try{
   if(req.method!=='POST')return deny(405);
   const h=req.headers||{},len=Number(h['content-length']);
   if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
   if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||
     !Number.isSafeInteger(len)||len<1||len>2048)return deny(400);
   if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
   const now=clock();if(now>=window+60000){window=now;total=0;}
   if(++total>60||inflight>=4)return deny(429);inflight++;reserved=true;
   const identity=await verify(h.authorization.slice(7));
   if(identity?.emailVerified!==true||!['google.com','apple.com','facebook.com'].includes(identity.providerId)||
     typeof identity.firebaseUid!=='string'||!identity.firebaseUid||typeof identity.providerSubject!=='string'||!identity.providerSubject||
     typeof identity.email!=='string')return deny(401);
   const raw=await req.readBytes(len);
   if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let body;try{body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!exact(body,['business','capture'])||!uuid(body.business))return deny(400);
   const c=body.capture;
   const address=c!==null&&c?.method==='confirm_address';
   if(address&&(!exact(c,['method','confirm'])||typeof c.confirm!=='boolean'))return deny(400);
   const pin=c!==null&&c?.method==='owner_pin';
   if(pin&&(!exact(c,['method','latitude','longitude','publicationConsent','addressConfirmed'])||
     !Number.isFinite(c.latitude)||c.latitude< -35||c.latitude> -22||!Number.isFinite(c.longitude)||c.longitude<16||c.longitude>34||
     c.publicationConsent!==true||c.addressConfirmed!==true))return deny(400);
   if(c!==null&&!pin&&!address&&(!exact(c,['latitude','longitude','accuracyM','capturedAt','onSite','publicationConsent'])||
      !Number.isFinite(c.latitude)||c.latitude< -35||c.latitude> -22||!Number.isFinite(c.longitude)||c.longitude<16||c.longitude>34||
      !Number.isFinite(c.accuracyM)||c.accuracyM<=0||c.accuracyM>100||
      !Number.isSafeInteger(c.capturedAt)||c.capturedAt<now-300000||c.capturedAt>now+30000||
      c.onSite!==true||c.publicationConsent!==true))return deny(400);
   const fn=address?'owner_confirm_ad_address':pin?'owner_confirm_shop_pin':'approved_location_owner';
   const result=(await db.query('SELECT teyza_registration.'+fn+'($1,$2,$3,$4,$5,$6::'+(address?'boolean':'jsonb')+') AS response',
    [identity.firebaseUid,identity.providerId,identity.providerSubject,identity.email,body.business,address?c.confirm:c===null?null:JSON.stringify(c)])).rows[0]?.response;
   if(result?.status!==200)return deny([400,403,409].includes(result?.status)?result.status:503);
   const x=result.result;
   if(x?.registrationId!==body.business||!['not_required','capture_required','pending_review','needs_correction'].includes(x.state)||
     (x.reason!=null&&(typeof x.reason!=='string'||x.reason.length>500)))return deny(503);
   return {status:200,body:{ok:true,registrationId:x.registrationId,state:x.state,reason:x.reason??null}};
  }catch(e){return deny([400,401,403,409,429].includes(e?.status)?e.status:503);}
  finally{if(reserved)inflight--;}
 };
}
async function main(){
 let db;
 try{
  if(process.env.TEYZA_COMMERCE_ACCEPTED!=='true')throw Error('Merchant not accepted');
  const {Pool}=require('pg'),{createRuntime,createServer,checkRole}=require('/opt/teyza-shopper-card-runtime/production-card-merchant-runtime.cjs');
  const {createVerifier}=require(ROOT+'/owner-auth-compat.cjs');
  db=new Pool({connectionString:'postgresql://teyza_commerce_api@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:4,connectionTimeoutMillis:4000,statement_timeout:8000});
  db.on('error',()=>process.stderr.write('Merchant database interrupted.\n'));
  await checkRole(db);
  const p=(await db.query("SELECT has_function_privilege(current_user,'teyza_registration.approved_location_owner(text,text,text,text,text,jsonb)','EXECUTE') AS allowed,has_function_privilege(current_user,'teyza_registration.approved_location_review(uuid,text,text,text,boolean)','EXECUTE') AS review,has_table_privilege(current_user,'teyza_registration.approved_location_followups','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
  if(p?.allowed!==true||p.review!==false||p.direct!==false)throw Error('Location role isolation failed');
  const pin=(await db.query("SELECT has_function_privilege(current_user,'teyza_registration.owner_confirm_shop_pin(text,text,text,text,text,jsonb)','EXECUTE') AS allowed,has_table_privilege(current_user,'teyza_registration.owner_shop_pin_confirmations','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
  if(pin?.allowed!==true||pin.direct!==false)throw Error('Owner pin role isolation failed');
  const address=(await db.query("SELECT has_function_privilege(current_user,'teyza_registration.owner_confirm_ad_address(text,text,text,text,text,boolean)','EXECUTE') AS allowed,has_table_privilege(current_user,'teyza_registration.owner_ad_address_confirmations','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
  if(address?.allowed!==true||address.direct!==false)throw Error('Owner address role isolation failed');
  const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  const merchant=createRuntime({db,verify,enabled:true});
  const {createAdHandler,createAdServer}=require('./premium-ad-runtime.cjs');
  const {createProcessor}=require('./real-evidence-worker-client.cjs');
  const creative=(await db.query("SELECT has_function_privilege(current_user,'teyza_registration.owner_ad_creative_save(text,text,text,text,text,integer,jsonb,bytea,boolean)','EXECUTE') AS allowed,has_table_privilege(current_user,'teyza_registration.ad_creative_assets','SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
  if(creative?.allowed!==true||creative.direct!==false)throw Error('Creative role isolation failed');
  const server=createAdServer(createAdHandler({db,verify,scan:createProcessor('/run/teyza-real-evidence/image.sock'),other:createLocationHandler({db,verify,merchant})}));
  server.on('error',()=>db.end().finally(()=>process.exit(1)));
  server.listen(18791,'127.0.0.1',()=>process.stdout.write('Merchant and approved location follow-up ready.\n'));
  const stop=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{if(db)await db.end();process.stderr.write('Approved location runtime rejected.\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createLocationHandler,ROUTE};
