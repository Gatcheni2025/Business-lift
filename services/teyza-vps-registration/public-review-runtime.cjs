'use strict';
// Isolated real review runtime. Evidence key is a systemd credential, not
// an environment variable or a file readable by the ordinary staff gateway.
const fs=require('node:fs'),path=require('node:path');
const {createAdminBridge}=require('./real-business-attestation.cjs');
const {createReviewHandler,SOCKET}=require('./public-review-transport.cjs');
const {createServer}=require('./real-evidence-gateway.cjs');
const DB='postgresql://teyza_real_review@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
async function createReviewRuntime({db,key,enabled=false,membershipReady=false,finalReview=null}={}){
 if(!db||!Buffer.isBuffer(key)||key.length!==32)throw Error('Isolated review dependencies required');
 const r=(await db.query("SELECT current_user AS role,teyza_registration.real_attestation_queue($1) AS denied",[Buffer.alloc(32)])).rows[0];
 if(r?.role!=='teyza_real_review'||r.denied?.status!==403)throw Error('Review database role not verified');
 const bridge=createAdminBridge({db,keyForVersion:v=>{if(v!==1)throw Error('Unsupported evidence key');return key;},enabled,membershipReady,finalReview});
 return createReviewHandler({bridge,enabled});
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
  // This entry point does not supply the historical reconciliation or final
  // approval adapter. It cannot be used for complete registration launch.
  const handle=await createReviewRuntime({db,key,enabled:process.env.TEYZA_PUBLIC_REVIEW_ENABLED==='true'});
  if(fs.existsSync(SOCKET))throw Error('Unexpected review socket');
  const s=createServer(handle);
  s.on('error',()=>{key.fill(0);db.end().finally(()=>process.exit(1));});
  s.listen(SOCKET,()=>{fs.chmodSync(SOCKET,0o660);process.stdout.write('Isolated review socket; final approval disabled.\n');});
  const stop=()=>s.close(()=>{key.fill(0);db.end().finally(()=>process.exit(0));});
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{key?.fill(0);process.stderr.write('Review runtime startup check failed.\n');await db.end();process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createReviewRuntime};
