'use strict';
// Standalone renewal service. The existing R10 refund worker is not imported,
// replaced or restarted. Both explicit activation switches are required.
const fs=require('node:fs'),path=require('node:path');
const {createListingBilling}=require('./listing-billing-worker.cjs');
const DB='postgresql://teyza_registration_payment@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
async function main(){
 if(process.env.TEYZA_LISTING_BILLING_ENABLED!=='true'||process.env.TEYZA_LISTING_BILLING_LIVE_ACCEPTED!=='true'){
  process.stdout.write('LISTING BILLING: DISABLED; NO PROVIDER CALLS\n');return;
 }
 let key,secretBytes,db;
 try{
  const folder=process.env.CREDENTIALS_DIRECTORY;
  if(!folder||!path.isAbsolute(folder))throw Error('Credential directory unavailable');
  key=fs.readFileSync(path.join(folder,'authorization-key'));
  secretBytes=fs.readFileSync(path.join(folder,'paystack-secret'));
  const secret=secretBytes.toString('utf8').trim(),keyVersion=Number(process.env.TEYZA_PAYMENT_KEY_VERSION||'1');
  if(key.length!==32||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret)||!Number.isSafeInteger(keyVersion)||keyVersion<1)throw Error('Credential format invalid');
  const {Pool}=require('pg');
  db=new Pool({connectionString:DB,max:1,connectionTimeoutMillis:4000,statement_timeout:8000});
  db.on('error',()=>process.stderr.write('Listing billing database interrupted.\n'));
  const r=await createListingBilling({db,secret,authorizationKey:key,keyVersion,enabled:true,liveAccepted:true}).sweep();
  process.stdout.write('LISTING_BILLING '+JSON.stringify(r)+'\n');
  if(r.needsReview>0)process.stderr.write('LISTING_BILLING_REVIEW_REQUIRED: '+r.needsReview+'\n');
 }catch{process.stderr.write('Listing billing worker stopped; restricted review required.\n');process.exitCode=1;}
 finally{key?.fill(0);secretBytes?.fill(0);if(db)await db.end();}
}
if(require.main===module)void main();
