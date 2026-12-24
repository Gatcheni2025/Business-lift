'use strict';
// Separate staged supplier service. No live mode or real payment activation.
// Existing VPS identity verification and restricted supplier Postgres role only.
const {createRequire}=require('node:module');
const {makeRuntime}=require('../commerce-160/runtime.cjs');
const {makeSocketLookup}=require('./cj-quote-broker.cjs');
const legacyRequire=createRequire('/opt/teyza-approved-location/approved-location-entry.cjs');
const PORT=18799;
const ROLE='teyza_supplier_http';
const verifiedRoleQuery=`SELECT current_user=$1 AS login,
 pg_has_role(current_user,'teyza_supplier_checkout_api','USAGE') AS supplier_role,
 NOT coalesce((SELECT bool_or(rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname=current_user),true) AS safe_role,
 NOT has_schema_privilege(current_user,'teyza_registration','USAGE') AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('teyza_registration','teyza_supplier_commerce') AND NOT(n.nspname='teyza_supplier_commerce' AND c.relname='settings') AND has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS isolated,
 has_table_privilege(current_user,'teyza_supplier_commerce.settings','SELECT') AND NOT has_table_privilege(current_user,'teyza_supplier_commerce.settings','UPDATE,INSERT,DELETE') AS flags_read_only,
 has_function_privilege(current_user,'teyza_supplier_commerce.save_cart_quote(uuid,text,text,text,jsonb,bigint,bigint,bigint,bigint,date,date,timestamptz)','EXECUTE')
 AND has_function_privilege(current_user,'teyza_supplier_commerce.claim_order_payment(text,uuid,uuid,text,jsonb,text,text)','EXECUTE') AS allowed`;
// Staging has no payable offers, no enabled flags and no need to expose
// even a test payment credential to a public listener. Actual test receipt
// was independently verified on the VPS. Reject every payment operation.
function stagingProvider(){
 const disabled=()=>{throw Object.assign(Error('Staging payment operations disabled'),{code:'TEST_PROVIDER_NOT_ENABLED'});};
 return Object.freeze({mode:'test',initialize:disabled,verify:disabled,parseWebhook:disabled});
}
const ROLE_FLAGS=['login','supplier_role','safe_role','isolated','flags_read_only','allowed'];
function roleError(row){
 const e=Object.assign(Error('Supplier role isolation check failed'),{code:'ROLE_ISOLATION'});
 e.checks=Object.fromEntries(ROLE_FLAGS.map(k=>[k,row?.[k]===true]));return e;
}
async function checkRole(db){
 const r=(await db.query(verifiedRoleQuery,[ROLE])).rows?.[0];
 if(!r||!ROLE_FLAGS.every(k=>r[k]===true))throw roleError(r);
 const flags=(await db.query('SELECT checkout_enabled,live_payments_enabled,fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')).rows?.[0];
 if(!flags||!['checkout_enabled','live_payments_enabled','fulfilment_enabled'].every(k=>flags[k]===false))throw Object.assign(Error('Unexpected supplier checkout flags'),{code:'FLAGS_NOT_DISABLED'});
 return true;
}
async function makeStagedSidecar({db,verifyIdentity,provider,cjLookup}){
 if(provider.mode!=='test')throw Error('Staged sidecar permits test mode only');
 await checkRole(db);
 // No payable offer snapshot exists yet. Staging can verify safe routing,
 // authentication, callback, and isolation, but cannot create even a test
 // payment for a public shopper. Subsequent reviewed activation is separate.
 return makeRuntime({db,verifyIdentity,paystack:provider,cjLookup,readReviewedProducts:()=>[],
  readReviewedEvidence:()=>({schema:1,enabled:false,offers:[]}),reviewedImageExists:()=>false,mode:'test',enabled:true});
}
async function main(){
 let db,phase='configuration';
 try{
  if(process.getuid()===0||!process.env.TEYZA_FIREBASE_WEB_API_KEY)throw Error('Missing isolated service configuration');
  phase='dependencies';
  const {Pool}=legacyRequire('pg'),{createVerifier}=legacyRequire('/opt/teyza-commerce/current/owner-auth-compat.cjs');
  phase='database';
  db=new Pool({user:ROLE,host:'/var/run/postgresql',database:'teyza_staff',max:4,connectionTimeoutMillis:4000,statement_timeout:10000});
  db.on('error',()=>process.stderr.write('Supplier checkout database unavailable.\n'));
  phase='identity';
  const verifyIdentity=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  phase='role_and_flags';
  if(process.argv[2]==='check-role'){await checkRole(db);console.log('Supplier role checks passed; live flags disabled.');await db.end();return;}
  const provider=stagingProvider();
  const server=await makeStagedSidecar({db,verifyIdentity,provider,cjLookup:makeSocketLookup()});
  phase='http_listener';
  server.on('error',()=>db.end().finally(()=>process.exit(1)));
  server.listen(PORT,'127.0.0.1',()=>process.stdout.write('Supplier sidecar staged; all checkout flags remain disabled.\n'));
  const stop=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch(e){
  if(db)await db.end().catch(()=>{});
  const safeCode=typeof e?.code==='string'&&/^[A-Z0-9_]{2,50}$/.test(e.code)?e.code:'UNKNOWN';
  process.stderr.write(JSON.stringify({supplierStagingRejected:true,phase,code:safeCode,roleChecks:e?.checks??undefined,liveFlagsUnchanged:true})+'\n');
  process.exitCode=1;
 }
}
if(require.main===module)void main();
module.exports={makeStagedSidecar,verifiedRoleQuery,checkRole,stagingProvider,PORT};
