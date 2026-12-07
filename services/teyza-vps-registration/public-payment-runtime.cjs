'use strict';
// Candidate runtime; no installed unit or public route is created here.
// Deliberately refuses startup with only one activation flag enabled.
const fs=require('node:fs'),path=require('node:path');
const {createPaystackVerification}=require('./paystack-vps-verification.cjs');
const {createVerifier}=require('./owner-auth-compat.cjs');
const {createPaymentHandler,SOCKET}=require('./public-payment-transport.cjs');
const {createServer}=require('./real-evidence-gateway.cjs');
const DB='postgresql://teyza_registration_payment@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
async function createPaymentRuntime({db,verify,secret,key,enabled=false,liveAccepted=false,createService=createPaystackVerification,checkHistoricalRegistration}={}){
 if(!enabled&&!liveAccepted)return createPaymentHandler();
 if(!enabled||!liveAccepted||!db||typeof verify!=='function'||typeof checkHistoricalRegistration!=='function')throw Error('Live checkout and historical account protection not accepted');
 const row=(await db.query("SELECT current_user AS role, has_function_privilege(current_user,'teyza_registration.card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean)','EXECUTE') AS allowed, NOT has_table_privilege(current_user,'teyza_registration.public_card_verifications','SELECT,INSERT,UPDATE,DELETE') AS isolated")).rows[0];
 if(row?.role!=='teyza_registration_payment'||row.allowed!==true||row.isolated!==true)throw Error('Payment role isolation not verified');
 const service=createService({db,secret,authorizationKey:key,keyVersion:1,environment:'live',enabled:true,liveAccepted:true});
 // Before creating any new checkout, reject known historical identities
 // and fail closed if the accepted historical index is not available.
 const protectedService={
  start:async(identity,consent)=>{
   const h=await checkHistoricalRegistration(identity);
   if(h?.complete!==true)throw Object.assign(Error('Historical billing check unavailable'),{status:503});
   if(h.hasRegistration!==false||h.identityConflict!==false)throw Object.assign(Error('Existing business requires account review'),{status:409});
   return service.start(identity,consent);
  },
  lookup:identity=>service.lookup(identity)
 };
 return createPaymentHandler({verify,service:protectedService,enabled:true});
}
// Safe installation probe: the disabled handler never reads a request body,
// authenticates a caller, opens a database connection or calls Paystack.
async function listenLockedSocket(socketPath=SOCKET){
 if(fs.existsSync(socketPath))throw Error('Unexpected payment socket');
 const handler=await createPaymentRuntime();
 const server=createServer(handler);
 await new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(socketPath,()=>{
   try{fs.chmodSync(socketPath,0o660);server.removeListener('error',reject);resolve();}
   catch(e){server.close(()=>reject(e));}
  });
 });
 return server;
}
async function main(){
 const enabled=process.env.TEYZA_PUBLIC_PAYMENT_ENABLED==='true',liveAccepted=process.env.TEYZA_PUBLIC_PAYMENT_LIVE_ACCEPTED==='true';
 const lockedSocket=process.env.TEYZA_PUBLIC_PAYMENT_LOCKED_SOCKET==='true';
 if(lockedSocket){
  if(enabled||liveAccepted){process.stderr.write('Conflicting locked and live checkout settings.\n');process.exitCode=1;return;}
  try{
   const server=await listenLockedSocket();
   server.on('error',()=>{process.exitCode=1;server.close();});
   const stop=()=>server.close();
   process.once('SIGTERM',stop);process.once('SIGINT',stop);
   process.stdout.write('Private checkout socket installed; payments locked.\n');
  }catch{process.stderr.write('Locked checkout socket startup failed.\n');process.exitCode=1;}
  return;
 }
 if(!enabled&&!liveAccepted){process.stdout.write('PUBLIC CHECKOUT DISABLED; NO PROVIDER CALLS\n');return;}
 let key,secretBytes,db;
 try{
  if(!enabled||!liveAccepted)throw Error('Live checkout not accepted');
  const dir=process.env.CREDENTIALS_DIRECTORY;
  if(!dir||!path.isAbsolute(dir))throw Error('Protected credentials unavailable');
  key=fs.readFileSync(path.join(dir,'authorization-key'));secretBytes=fs.readFileSync(path.join(dir,'paystack-secret'));
  const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  const {Pool}=require('pg');db=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:8000});
  db.on('error',()=>process.stderr.write('Payment database interrupted.\n'));
  const checkHistoricalRegistration=async v=>(await db.query('SELECT teyza_registration.legacy_registration_verdict($1,$2,$3,$4,$5) AS response',[v.firebaseUid,v.providerId,v.providerSubject,v.email,v.placeId??null])).rows[0]?.response;
  const h=await createPaymentRuntime({db,verify,secret:secretBytes.toString('utf8').trim(),key,enabled,liveAccepted,checkHistoricalRegistration});
  if(fs.existsSync(SOCKET))throw Error('Unexpected payment socket');
  const server=createServer(h);
  server.on('error',()=>{key.fill(0);secretBytes.fill(0);db.end().finally(()=>process.exit(1));});
  server.listen(SOCKET,()=>{fs.chmodSync(SOCKET,0o660);process.stdout.write('Private payment socket ready.\n');});
  const stop=()=>server.close(()=>{key.fill(0);secretBytes.fill(0);db.end().finally(()=>process.exit(0));});
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{key?.fill(0);secretBytes?.fill(0);if(db)await db.end();process.stderr.write('Public payment startup stopped; restricted review required.\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createPaymentRuntime,listenLockedSocket};
