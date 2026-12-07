'use strict';
// One-shot reconciliation for durable VPS card verification records.
// Refund reconciliation is independent of optional, explicitly enabled
// listing renewals. This timer never initializes R10 checkout or approves a business.
const fs=require('node:fs'),path=require('node:path');
const {createPaystackVerification}=require('./paystack-vps-verification.cjs');
const DB='postgresql://teyza_registration_payment@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
async function reconcile({db,secret,authorizationKey,keyVersion=1,environment='test',enabled=false,liveAccepted=false,fetchImpl,clock,createService=createPaystackVerification}={}){
 if(enabled!==true||(environment==='live'&&liveAccepted!==true))return {enabled:false,examined:0,advanced:0,needsReview:0};
 if(!db||!['test','live'].includes(environment)||typeof createService!=='function')throw Error('Payment reconciliation prerequisites unavailable');
 const result=(await db.query("SELECT current_user AS role,has_function_privilege(current_user,'teyza_registration.card_reconcile_candidates(text)','EXECUTE') AS allowed,NOT has_table_privilege(current_user,'teyza_registration.public_card_verifications','SELECT,INSERT,UPDATE,DELETE') AS isolated")).rows[0];
 if(result?.role!=='teyza_registration_payment'||result.allowed!==true||result.isolated!==true)throw Error('Payment role isolation not confirmed');
 const service=createService({db,secret,authorizationKey,keyVersion,environment,enabled:true,liveAccepted,fetchImpl,clock});
 const counts=await service.sweep();
 if(!counts||!['examined','advanced','needsReview'].every(k=>Number.isSafeInteger(counts[k])&&counts[k]>=0&&counts[k]<=10)||counts.advanced+counts.needsReview>counts.examined)throw Error('Reconciliation result invalid');
 return {enabled:true,examined:counts.examined,advanced:counts.advanced,needsReview:counts.needsReview};
}
async function main(){
 const enabled=process.env.TEYZA_PAYMENT_RECONCILE_ENABLED==='true';
 const environment=process.env.TEYZA_PAYSTACK_ENVIRONMENT;
 const liveAccepted=process.env.TEYZA_PAYSTACK_LIVE_ACCEPTED==='true';
 if(!enabled||!['test','live'].includes(environment)||(environment==='live'&&!liveAccepted)){process.stdout.write('Payment reconciliation not enabled.\n');return;}
 let key,secretBytes,db;
 try{
  const folder=process.env.CREDENTIALS_DIRECTORY;
  if(!folder||!path.isAbsolute(folder))throw Error('Payment credentials unavailable');
  key=fs.readFileSync(path.join(folder,'authorization-key'));
  secretBytes=fs.readFileSync(path.join(folder,'paystack-secret'));
  const secret=secretBytes.toString('utf8').trim();
  const keyVersion=Number(process.env.TEYZA_PAYMENT_KEY_VERSION||'1');
  if(key.length!==32||!new RegExp('^sk_'+environment+'_[A-Za-z0-9]{20,128}$').test(secret)||!Number.isSafeInteger(keyVersion)||keyVersion<1)throw Error('Invalid credential configuration');
  const {Pool}=require('pg');
  db=new Pool({connectionString:DB,max:1,connectionTimeoutMillis:4000,statement_timeout:8000});
  db.on('error',()=>process.stderr.write('Payment reconciliation database interrupted.\n'));
  const r=await reconcile({db,secret,authorizationKey:key,keyVersion,environment,enabled,liveAccepted});
  // Counts only. No token, owner identity, transaction reference, provider
  // response or payment authorization is ever written to the journal.
  process.stdout.write('PAYSTACK_RECONCILE '+JSON.stringify(r)+'\n');
  if(r.needsReview>0)process.stderr.write('PAYSTACK_RECONCILE_REVIEW_REQUIRED: '+r.needsReview+'\n');
  if(process.env.TEYZA_LISTING_BILLING_ENABLED==='true'){
   if(environment!=='live'||process.env.TEYZA_LISTING_BILLING_LIVE_ACCEPTED!=='true')throw Error('Listing billing activation not accepted');
   const {createListingBilling}=require('./listing-billing-worker.cjs');
   const billing=await createListingBilling({db,secret,authorizationKey:key,keyVersion,enabled:true,liveAccepted:true}).sweep();
   process.stdout.write('LISTING_BILLING '+JSON.stringify(billing)+'\n');
   if(billing.needsReview>0)process.stderr.write('LISTING_BILLING_REVIEW_REQUIRED: '+billing.needsReview+'\n');
  }
 }catch{process.stderr.write('Payment reconciliation failed; inspect restricted service configuration.\n');process.exitCode=1;}
 finally{key?.fill(0);secretBytes?.fill(0);if(db)await db.end();}
}
if(require.main===module)void main();
module.exports={reconcile};
