'use strict';
// Installed evidence process; live intake is deliberately disabled until the
// entire contact/review/payment/publication release is accepted.
const fs=require('node:fs'),path=require('node:path');
const {createPublicEvidence,createServer}=require('./public-evidence-gateway.cjs');
const {createVerifier}=require('./owner-auth-compat.cjs');
const {createProcessor}=require('./real-evidence-worker-client.cjs');
const DB='postgresql://teyza_public_evidence@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
const SOCKET='/run/teyza-public-evidence/evidence.sock';
async function createEvidenceRuntime({db,verify,processImage,key,combinedAccepted=false,paymentService=null,checkPaymentReady=null}={}){
 if(!db||typeof verify!=='function'||typeof processImage!=='function'||!Buffer.isBuffer(key)||key.length!==32)throw Error('Evidence prerequisites missing');
 const r=(await db.query("SELECT current_user AS role,teyza_registration.public_real_evidence_context($1,$2,$3,$4) AS denied",['unregistered-test-only','google.com','unregistered-test-only','unregistered@example.invalid'])).rows[0];
 if(r?.role!=='teyza_public_evidence'||r.denied?.status!==403)throw Error('Evidence role isolation failed');
 const active=combinedAccepted===true;
 if(active){
  const {assertHistoryReady}=require('./combined-registration-gate.cjs');
  await assertHistoryReady(db);
  if(typeof checkPaymentReady!=='function'||await checkPaymentReady()!==true)throw Error('Private checkout not accepted');
 }
 const handler=createPublicEvidence({db,verify,processImage,encryptionKey:key,enabled:active,retentionReady:active,adminReviewReady:active,membershipReady:active,finalReady:active,paymentsReady:active,paymentService,billingReady:active});
 return req=>req.method==='GET'&&req.url==='/health'?Promise.resolve({status:200,body:{schema:1,evidenceRuntimeReady:true,publicRegistrationEnabled:false,paymentsEnabled:active}}):handler(req);
}
// The public proxy never receives payment-socket membership or key access.
// Keep the existing owner-only socket until the full release is accepted.
function evidenceSocketMode({combinedAccepted=false,proxyAccepted=false}={}){
 if(proxyAccepted===true&&combinedAccepted!==true)throw Error('Evidence proxy requires combined release acceptance');
 return combinedAccepted===true&&proxyAccepted===true?0o660:0o600;
}
async function main(){
 const {Pool}=require('pg');
 const db=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:8000});
 db.on('error',()=>process.stderr.write('Evidence database interrupted.\n'));
 let key;
 try{
  const folder=process.env.CREDENTIALS_DIRECTORY;
  if(!folder||!path.isAbsolute(folder))throw Error('Evidence credential unavailable');
  key=fs.readFileSync(path.join(folder,'evidence-key'));
  const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  const processImage=createProcessor('/run/teyza-real-evidence/image.sock');
  if(process.argv[2]==='--scanner-test'){
   let size=0;const chunks=[];
   for await(const c of process.stdin){size+=c.length;if(size>200000)throw Error('Fixture too large');chunks.push(c);}
   const png=Buffer.concat(chunks),jpeg=await processImage(png,'image/png');png.fill(0);jpeg.fill(0);key.fill(0);await db.end();
   process.stdout.write('Scanner fixture passed.\n');return;
  }
  // The previous locked service does not require the new modules.
  const requested=process.env.TEYZA_PUBLIC_COMBINED_RELEASE_ACCEPTED==='true';
  const socketMode=evidenceSocketMode({combinedAccepted:requested,proxyAccepted:process.env.TEYZA_PUBLIC_EVIDENCE_PROXY_ACCEPTED==='true'});
  let paymentService=null,checkPaymentReady=null;
  if(requested){
   const gate=require('./combined-registration-gate.cjs');
   gate.combinedRequested();
   paymentService=require('./public-payment-transport.cjs').createPaymentClient();
   checkPaymentReady=()=>gate.paymentSocketReady();
  }
  const handler=await createEvidenceRuntime({db,verify,processImage,key,combinedAccepted:requested,paymentService,checkPaymentReady});
  if(fs.existsSync(SOCKET))throw Error('Unexpected socket');
  const server=createServer(handler);
  server.on('error',()=>{key.fill(0);db.end().finally(()=>process.exit(1));});
  server.listen(SOCKET,()=>{fs.chmodSync(SOCKET,socketMode);process.stdout.write(requested?'Combined evidence, membership and final-submission handlers configured.\n':'Public evidence runtime installed; collection disabled.\n');});
  const stop=()=>server.close(()=>{key.fill(0);db.end().finally(()=>process.exit(0));});
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{key?.fill(0);process.stderr.write('Evidence startup check failed.\n');await db.end();process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createEvidenceRuntime,evidenceSocketMode,SOCKET};
