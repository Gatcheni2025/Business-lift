'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{createRequire}=require('node:module');
const {createEvidenceHandler,createEvidenceServer}=require('./native-owner-pilot-evidence.cjs');
const {createProcessor}=require('./real-evidence-worker-client.cjs');
const {sealNormalizedImage,openEvidence}=require('./real-evidence-crypto.cjs');
async function main(){
 const root=process.env.TEYZA_PG_MODULE_ROOT,cred=process.env.CREDENTIALS_DIRECTORY;
 if(!root?.startsWith('/opt/teyza-staff-')||!path.isAbsolute(cred||''))throw Error('Missing private setup');
 const {Pool}=createRequire(path.join(root,'gateway.cjs'))('pg');
 const key=fs.readFileSync(path.join(cred,'evidence-key')),ingress=fs.readFileSync(path.join(cred,'agent-ingress-hmac'),'utf8').trim();
 const pool=new Pool({host:'/var/run/postgresql',database:'teyza_staff',user:'teyza_agent_evidence_125',max:2,connectionTimeoutMillis:5000,statement_timeout:10000});
 pool.on('error',()=>console.error('Evidence database disconnected.'));
 try{
 const guard=(await pool.query("SELECT current_user AS role,teyza_agent_assist.native_pilot_evidence_context(repeat('0',64)) AS denied,has_table_privilege(current_user,(SELECT c.oid FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='teyza_registration' AND c.relname='real_evidence_assets'),'SELECT,INSERT,UPDATE,DELETE') AS direct")).rows[0];
 if(guard.role!=='teyza_agent_evidence_125'||guard.denied!==null||guard.direct!==false)throw Error('Evidence role isolation failed');
 const processImage=createProcessor('/run/teyza-real-evidence/image.sock');
 // Synthetic image only, never stored. Confirm actual scanner, normalized JPEG and encryption boundary before accepting HTTPS.
 const raw=fs.readFileSync(path.join(__dirname,'scanner-fixture.png')),clean=await processImage(raw,'image/png');
 const c={intakeId:crypto.randomUUID(),assetId:crypto.randomUUID(),contextHash:'a'.repeat(64),kind:'selfie',keyVersion:1};
 const e=sealNormalizedImage(clean,c,key),opened=openEvidence(e,c,key);if(!opened.equals(clean))throw Error('Encryption check failed');raw.fill(0);clean.fill(0);opened.fill(0);e.ciphertext.fill(0);
 const server=createEvidenceServer({handle:createEvidenceHandler({pool,processImage,seal:sealNormalizedImage,encryptionKey:key}),ingressSecret:ingress});
 server.on('error',()=>{console.error('Private evidence listener failed.');process.exit(1);});
 server.listen(18427,'127.0.0.1',()=>console.log('Private native evidence ready; scanner and encrypted roundtrip passed.'));
 const stop=()=>server.close(()=>{key.fill(0);pool.end().finally(()=>process.exit(0));});
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
 }catch{key.fill(0);await pool.end();console.error('Private evidence startup checks failed.');process.exitCode=1;}
}
main().catch(()=>{console.error('Private evidence startup checks failed.');process.exit(1);});
