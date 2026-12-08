'use strict';
// Isolated real review runtime. Evidence key is a systemd credential, not
// an environment variable or a file readable by the ordinary staff gateway.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createAdminBridge}=require('./real-business-attestation.cjs');
const {createReviewHandler,SOCKET}=require('./public-review-transport.cjs');
const {createServer}=require('./real-evidence-gateway.cjs');
const DB='postgresql://teyza_real_review@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
async function createReviewRuntime({db,key,enabled=false,membershipReady=false,finalReview=null}={}){
 if(!db||!Buffer.isBuffer(key)||key.length!==32)throw Error('Isolated review dependencies required');
 const r=(await db.query("SELECT current_user AS role,teyza_registration.real_attestation_queue($1) AS denied",[Buffer.alloc(32)])).rows[0];
 if(r?.role!=='teyza_real_review'||r.denied?.status!==403)throw Error('Review database role not verified');
 const bridge=createAdminBridge({db,keyForVersion:v=>{if(v!==1)throw Error('Unsupported evidence key');return key;},enabled,membershipReady,finalReview});
 const growthBridge=require('./commerce/growth-admin-bridge.cjs').createGrowthAdminBridge({db,enabled});
 const financeBridge=async(id,token,action,input)=>{
  if(action.startsWith('growth-'))return growthBridge(id,token,action,input);
  if(action!=='finance')return bridge(id,token,action,input);
  if(!enabled||id?.role!=='admin'||id.scope!=='full'||!/^[a-f0-9]{64}$/.test(token))throw Object.assign(Error('Finance access denied'),{status:403});
  if(!input||Object.keys(input).length!==0)throw Object.assign(Error('Invalid finance request'),{status:400});
  const r=(await db.query('SELECT teyza_registration.finance_admin_view($1) AS response',[crypto.createHash('sha256').update(token).digest()])).rows[0]?.response;
  if(r?.status!==200||r.result?.schema!==1)throw Object.assign(Error('Finance unavailable'),{status:r?.status===403?403:503});
  return r.result;
 };
 return createReviewHandler({bridge:financeBridge,enabled});
}
// Candidate final-review wiring. Default production configuration remains
// evidence/finance-only. Both explicit release flags must be accepted together.
// The existing installer intentionally does not enable or package this path.
async function createConfiguredReviewRuntime({db,key,enabled=false,membershipReady=false,finalReady=false,fetchImpl=globalThis.fetch}={}){
 if(membershipReady!==finalReady||((membershipReady||finalReady)&&enabled!==true))throw Error('Complete review release flags required');
 if(finalReady!==true)return createReviewRuntime({db,key,enabled});
 // Lazy import keeps the previous locked installation compatible. A complete
 // release bundle must include the final adapter before the flags are enabled.
 const {createFinalReview}=require('./public-final-review.cjs');
 const checkHistoricalRegistration=async v=>(await db.query(
  'SELECT teyza_registration.legacy_registration_verdict($1,$2,$3,$4,$5) AS response',
  [v.firebaseUid,v.providerId,v.providerSubject,v.email,v.placeId??null])).rows[0]?.response;
 const finalReview=createFinalReview({db,checkHistoricalRegistration,fetchImpl,enabled:true});
 return createReviewRuntime({db,key,enabled,membershipReady:true,finalReview});
}
async function main(){
 const {Pool}=require('pg');
 const db=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:8000});
 db.on('error',()=>process.stderr.write('Private review DB interrupted.\n'));
 let key;
 try{
  const dir=process.env.CREDENTIALS_DIRECTORY;
  if(!dir||!path.isAbsolute(dir))throw Error('Evidence credential unavailable');
  key=fs.readFileSync(path.join(dir,'evidence-key'));
  const finalReady=process.env.TEYZA_PUBLIC_FINAL_REVIEW_ACCEPTED==='true';
  const membershipReady=process.env.TEYZA_PUBLIC_MEMBERSHIP_REVIEW_ACCEPTED==='true';
  if(process.env.TEYZA_PUBLIC_COMBINED_RELEASE_ACCEPTED==='true'){
   const gate=require('./combined-registration-gate.cjs');
   gate.combinedRequested();
   if(!membershipReady||!finalReady)throw Error('Combined final review not enabled');
   await gate.assertHistoryReady(db);
  }
  const handle=await createConfiguredReviewRuntime({db,key,enabled:process.env.TEYZA_PUBLIC_REVIEW_ENABLED==='true',membershipReady,finalReady});
  if(fs.existsSync(SOCKET))throw Error('Unexpected review socket');
  const s=createServer(handle);
  s.on('error',()=>{key.fill(0);db.end().finally(()=>process.exit(1));});
  s.listen(SOCKET,()=>{fs.chmodSync(SOCKET,0o660);process.stdout.write(finalReady?'Isolated review socket; final adapter configured, historical checks enforced.\n':'Isolated review socket; final approval disabled.\n');});
  const stop=()=>s.close(()=>{key.fill(0);db.end().finally(()=>process.exit(0));});
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{key?.fill(0);process.stderr.write('Review runtime startup check failed.\n');await db.end();process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createReviewRuntime,createConfiguredReviewRuntime};
