'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const {createNativePendingRuntime}=require('./native-pending-runtime.cjs');
const {createOwnerPilotGate}=require('./native-owner-pilot-gate.cjs');
const {createOwnerReleaseGate}=require('./native-owner-release-gate.cjs');
const {createOwnerPilotIngress}=require('./native-owner-pilot-ingress.cjs');
const {createNativeHttp}=require('./native-http.cjs');
function checkStage(env){
 if(env.TEYZA_NATIVE_STAGE!=='loopback-only'||env.TEYZA_NATIVE_AGENT_INGRESS!=='agent-only'||env.TEYZA_NATIVE_PENDING_PILOT!=='restricted-owner-test')throw Error('Controlled pilot stage required');
}
async function main(){
 checkStage(process.env);
 const root=process.env.TEYZA_PG_MODULE_ROOT;
 if(typeof root!=='string'||!path.isAbsolute(root)||!root.startsWith('/opt/teyza-staff-'))throw Error('Existing pg dependency required');
 const {Pool}=createRequire(path.join(root,'gateway.cjs'))('pg');
 const creds=process.env.CREDENTIALS_DIRECTORY;
 if(!creds||!path.isAbsolute(creds))throw Error('Private credentials required');
 const read=n=>fs.readFileSync(path.join(creds,n),'utf8');
 const secret=read('phone-hmac').trim(),twilio=JSON.parse(read('twilio.json')),config=JSON.parse(read('owner-pilot.json'));
 const pool=new Pool({host:'/var/run/postgresql',database:'teyza_staff',user:'teyza_agent_native',max:4,connectionTimeoutMillis:5000,statement_timeout:5000,application_name:'teyza-agent-native-125'});
 if((await pool.query('SELECT current_user AS role')).rows[0]?.role!=='teyza_agent_native')throw Error('Unexpected database role');
 const sendInvite=process.env.TEYZA_INVITE_SMS_181==='approved-sender'
  ?require('./invite-sms-181.cjs').createInvitationSender(twilio):null;
 const inviteSms=sendInvite?async data=>{
  if(config.expiresAt<=Date.now()||config.phoneHash!==require('./case-contract.cjs').phoneDigest(secret,data.to)||config.agentUid!==data.agentUid)return false;
  return sendInvite(data);
 }:null;
 const trial181=process.env.TEYZA_181_ZERO_ONLY==='yes'?require('./pilot-181.cjs').zeroOnlyPilot(pool):null;
 const r=await createNativePendingRuntime({pool,secret,twilio,inviteSms,trial181,agentEnabled:()=>true,pendingPilotReady:()=>true,ownerReviewReady:()=>true,requestSource:async()=>null});
 const pilot=createOwnerPilotGate({handle:r.handle,pool,secret,config});
 const releaseReady=async()=>{
  if(r.deliveryReady()!==true)return false;
  const db=(await pool.query('SELECT teyza_agent_assist.native_public_release_ready() AS ready')).rows[0]?.ready;
  if(db!==true)return false;
  try{
   const response=await fetch('http://127.0.0.1:18792/api/commerce/v1/payment/health',{redirect:'error',signal:AbortSignal.timeout(2000)});
   if(!response.ok)return false;
   const h=await response.json();
   if(h.ok!==true||h.nativeCommerceReady!==true||h.provider!=='paystack'||h.sellingMonthlyCents!==9900)return false;
   // The active approved-location/card wrapper retains its original health
   // projection. A distinct native denial proves the actual merchant route
   // is present without accessing any customer or creating an order.
   const shop=await fetch('http://127.0.0.1:18791/api/commerce/v1',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer vps1.'+'0'.repeat(43)},body:JSON.stringify({action:'merchant_products',data:{}}),redirect:'error',signal:AbortSignal.timeout(2000)});
   if(shop.status!==401)return false;
   const sh=await shop.json();
   return sh.ok===false&&sh.schema===1&&sh.error==='Shop request unavailable.';
  }catch{return false;}
 };
 const enrollmentReady=async()=>{
  if(r.deliveryReady()!==true)return false;
  return (await pool.query('SELECT teyza_agent_assist.native_agent_enrollment_ready() AS ready')).rows[0]?.ready===true;
 };
 const g={handle:createOwnerReleaseGate({handle:r.handle,pilot:pilot.handle,releaseReady,enrollmentReady,approvedHandle:r.approvedHandle})};
 // Never listen on the unwrapped runtime.server. Both listeners use the
 // same restricted gate and independently verified request-source binding.
 const local=createNativeHttp({handle:g.handle,requestSource:async req=>req.socket.remoteAddress==='127.0.0.1'?'private-loopback':null});
 const ingress=createOwnerPilotIngress({handle:g.handle,ingressSecret:read('agent-ingress-hmac').trim()});
 for(const s of [local,ingress])s.on('error',()=>{console.error('Native release listener failed.');process.exit(1);});
 local.listen(18425,'127.0.0.1');ingress.listen(18426,'127.0.0.1',()=>console.log('Agent login ready; owner production release requires explicit verified readiness.'));
 const stop=()=>Promise.all([local,ingress].map(s=>new Promise(resolve=>s.close(resolve)))).then(()=>pool.end()).finally(()=>process.exit(0));
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
if(require.main===module)main().catch(()=>{console.error('Native release startup failed.');process.exit(1);});
module.exports={checkStage};
