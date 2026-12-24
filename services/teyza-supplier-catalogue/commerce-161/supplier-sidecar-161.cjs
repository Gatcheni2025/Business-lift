'use strict';
// Separate staged supplier service. No live mode or real payment activation.
// Existing VPS identity verification and restricted supplier Postgres role only.
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const {makeRuntime}=require('../commerce-160/runtime.cjs');
const {createPaystackSupplier}=require('../commerce-159/paystack-supplier-159.cjs');
const {makeSocketLookup}=require('./cj-quote-broker.cjs');
const legacyRequire=createRequire('/opt/teyza-approved-location/approved-location-entry.cjs');
const PORT=18799;
const ROLE='teyza_supplier_http';
const TEST_KEY_NAME='paystack-test-secret';
const verifiedRoleQuery=`SELECT current_user=$1 AS login,
 pg_has_role(current_user,'teyza_supplier_checkout_api','USAGE') AS supplier_role,
 NOT coalesce((SELECT bool_or(rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname=current_user),true) AS safe_role,
 NOT has_schema_privilege(current_user,'teyza_registration','USAGE') AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('teyza_registration','teyza_supplier_commerce') AND NOT(n.nspname='teyza_supplier_commerce' AND c.relname='settings') AND has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS isolated,
 has_table_privilege(current_user,'teyza_supplier_commerce.settings','SELECT') AND NOT has_table_privilege(current_user,'teyza_supplier_commerce.settings','UPDATE,INSERT,DELETE') AS flags_read_only,
 has_function_privilege(current_user,'teyza_supplier_commerce.save_cart_quote(uuid,text,text,text,jsonb,bigint,bigint,bigint,bigint,date,date,timestamptz)','EXECUTE')
 AND has_function_privilege(current_user,'teyza_supplier_commerce.claim_order_payment(text,uuid,uuid,text,jsonb,text,text)','EXECUTE') AS allowed`;
function safeTestSecret(file){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const st=fs.fstatSync(fd);if(!st.isFile()||![0,process.getuid()].includes(st.uid)||(st.mode&0o077)||st.size<12||st.size>4096)throw Error('Unsafe test credential');
  const value=fs.readFileSync(fd,'utf8').trim();
  if(!/^sk_test_[A-Za-z0-9_-]{8,512}$/.test(value))throw Error('Test credential required');
  return value;
 }finally{fs.closeSync(fd);}
}
async function makeStagedSidecar({db,verifyIdentity,provider,cjLookup}){
 if(provider.mode!=='test')throw Error('Staged sidecar permits test mode only');
 const r=(await db.query(verifiedRoleQuery,[ROLE])).rows?.[0];
 if(!r||!['login','supplier_role','safe_role','isolated','flags_read_only','allowed'].every(k=>r[k]===true))throw Error('Supplier role isolation check failed');
 const flags=(await db.query('SELECT checkout_enabled,live_payments_enabled,fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')).rows?.[0];
 if(!flags||!['checkout_enabled','live_payments_enabled','fulfilment_enabled'].every(k=>flags[k]===false))throw Error('Unexpected supplier checkout flags');
 // No payable offer snapshot exists yet. Staging can verify safe routing,
 // authentication, callback, and isolation, but cannot create even a test
 // payment for a public shopper. Subsequent reviewed activation is separate.
 return makeRuntime({db,verifyIdentity,paystack:provider,cjLookup,readReviewedProducts:()=>[],
  readReviewedEvidence:()=>({schema:1,enabled:false,offers:[]}),reviewedImageExists:()=>false,mode:'test',enabled:true});
}
async function main(){
 let db;
 try{
  if(process.getuid()===0||!process.env.TEYZA_FIREBASE_WEB_API_KEY||!process.env.CREDENTIALS_DIRECTORY)throw Error('Missing isolated service configuration');
  const {Pool}=legacyRequire('pg'),{createVerifier}=legacyRequire('/opt/teyza-commerce/current/owner-auth-compat.cjs');
  db=new Pool({user:ROLE,host:'/var/run/postgresql',database:'teyza_staff',max:4,connectionTimeoutMillis:4000,statement_timeout:10000});
  db.on('error',()=>process.stderr.write('Supplier checkout database unavailable.\n'));
  const verifyIdentity=createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY});
  const provider=createPaystackSupplier({mode:'test',apiKey:safeTestSecret(path.join(process.env.CREDENTIALS_DIRECTORY,TEST_KEY_NAME)),callbackUrl:'https://teyza.co.za/api/commerce/v1/supplier-return'});
  const server=await makeStagedSidecar({db,verifyIdentity,provider,cjLookup:makeSocketLookup()});
  server.on('error',()=>db.end().finally(()=>process.exit(1)));
  server.listen(PORT,'127.0.0.1',()=>process.stdout.write('Supplier sidecar staged; all checkout flags remain disabled.\n'));
  const stop=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{if(db)await db.end();process.stderr.write('Supplier checkout staging rejected; live flags unchanged.\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={makeStagedSidecar,verifiedRoleQuery,PORT};
