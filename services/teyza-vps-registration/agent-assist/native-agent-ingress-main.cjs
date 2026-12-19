'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createRequire}=require('node:module');
const {createNativePendingRuntime}=require('./native-pending-runtime.cjs');
const port=18425;
async function main(){
 if(process.env.TEYZA_NATIVE_STAGE!=='loopback-only')throw Error('Stage required');
 const root=process.env.TEYZA_PG_MODULE_ROOT;
 if(typeof root!=='string'||!path.isAbsolute(root)||!root.startsWith('/opt/teyza-staff-'))throw Error('Existing pg dependency required');
 const {Pool}=createRequire(path.join(root,'gateway.cjs'))('pg');
 const creds=process.env.CREDENTIALS_DIRECTORY;
 if(!creds||!path.isAbsolute(creds))throw Error('Private credentials required');
 const secret=fs.readFileSync(path.join(creds,'phone-hmac'),'utf8').trim();
 const twilio=JSON.parse(fs.readFileSync(path.join(creds,'twilio.json'),'utf8'));
 const pool=new Pool({host:'/var/run/postgresql',database:'teyza_staff',user:'teyza_agent_native',max:4,
  connectionTimeoutMillis:5000,statement_timeout:5000,application_name:'teyza-agent-native-125'});
 const c=await pool.query('SELECT current_user AS role');
 if(c.rows[0]?.role!=='teyza_agent_native')throw Error('Unexpected database role');
 const ingressEnabled=process.env.TEYZA_NATIVE_AGENT_INGRESS==='agent-only';
 if(ingressEnabled&&process.env.TEYZA_NATIVE_PENDING_PILOT==='private-test')throw Error('Separate public agent and private owner pilot stages required');
 const runtime=await createNativePendingRuntime({pool,secret,twilio,agentEnabled:()=>true,pendingPilotReady:()=>process.env.TEYZA_NATIVE_PENDING_PILOT==='private-test',
  // Only a private loopback listener. Do not trust any proxy header or
  // expose it via nginx until separately reviewed trusted ingress exists.
  requestSource:async req=>req.socket.remoteAddress==='127.0.0.1'?'private-loopback':null});
 runtime.server.on('error',()=>{console.error('Native agent listener failed.');process.exit(1);});
 runtime.server.listen(port,'127.0.0.1',()=>console.log('Native agent authentication ready on private loopback; pending-owner pilot separately gated.'));
 let ingress=null;
 if(ingressEnabled){
  const {createAgentIngress}=require('./native-agent-ingress.cjs');
  const ingressSecret=fs.readFileSync(path.join(creds,'agent-ingress-hmac'),'utf8').trim();
  ingress=createAgentIngress({handle:runtime.handle,ingressSecret});
  ingress.server.on('error',()=>{console.error('Restricted agent ingress failed.');process.exit(1);});
  ingress.server.listen(18426,'127.0.0.1',()=>console.log('Restricted agent sign-in ingress ready. Owner registration disabled.'));
 }
 const stop=()=>{const servers=[runtime.server,...(ingress?[ingress.server]:[])];Promise.all(servers.map(s=>new Promise(resolve=>s.close(resolve)))).then(()=>pool.end()).finally(()=>process.exit(0));};
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
main().catch(()=>{console.error('Native agent startup preflight failed. No private values displayed.');process.exit(1);});
