'use strict';
// Public contact service only. No evidence, payment, merchant or approval routes.
// Explicit deployment consent is required before enabling the contact API.
const {createPublicIntake,createServer,PREFIX}=require('./public-contact-gateway.cjs');
const {createVerifier}=require('./owner-auth-compat.cjs');
const {createTwilioVerify}=require('./twilio-phone-service.cjs');
const DB='postgresql://teyza_public_contact@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
async function createRuntime({db,verify,twilio,enabled=false}={}){
 if(!db||typeof verify!=='function'||typeof twilio?.preflight!=='function')throw Error('Contact runtime dependencies required');
 const r=(await db.query("SELECT current_user AS role,teyza_registration.public_contact_admitted($1,$2,$3,$4) AS admitted",['unregistered-test-only','google.com','unregistered-test-only','unregistered@example.invalid'])).rows[0];
 if(r?.role!=='teyza_public_contact'||r.admitted!==false)throw Error('Contact role verification failed');
 if(await twilio.preflight()!==true)throw Error('Twilio configuration not verified');
 const handle=createPublicIntake({db,verify,twilio,enabled});
 return req=>req.method==='GET'&&req.url==='/health'?Promise.resolve({status:200,body:{schema:1,service:'teyza-public-contact',contactReady:enabled===true,phoneProvider:'twilio',publicRegistrationEnabled:false}}):handle(req);
}
async function main(){
 const {Pool}=require('pg');
 const db=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:5000});
 db.on('error',()=>process.stderr.write('Public contact database interrupted.\n'));
 try{
  const verify=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  const twilio=createTwilioVerify({accountSid:process.env.TEYZA_TWILIO_ACCOUNT_SID,serviceSid:process.env.TEYZA_TWILIO_VERIFY_SERVICE_SID,apiKey:process.env.TEYZA_TWILIO_API_KEY_SID,apiSecret:process.env.TEYZA_TWILIO_API_KEY_SECRET});
  const enabled=process.env.TEYZA_PUBLIC_CONTACT_ENABLED==='true';
  if(process.env.TEYZA_PUBLIC_COMBINED_RELEASE_ACCEPTED==='true'){
   const gate=require('./combined-registration-gate.cjs');
   gate.combinedRequested();
   if(!enabled)throw Error('Combined contact intake not enabled');
   await gate.assertHistoryReady(db);
  }
  const handle=await createRuntime({db,verify,twilio,enabled});
  const server=createServer(handle);
  server.on('error',()=>{process.stderr.write('Public contact listener failed.\n');db.end().finally(()=>process.exit(1));});
  server.listen(8793,'127.0.0.1',()=>process.stdout.write('Public contact runtime: loopback only; full registration disabled.\n'));
  const close=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
  process.once('SIGTERM',close);process.once('SIGINT',close);
 }catch{process.stderr.write('Public contact startup check failed.\n');await db.end();process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createRuntime,PREFIX};
