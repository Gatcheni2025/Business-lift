'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const {createNativePendingRuntime}=require('./native-pending-runtime.cjs');
const {createOwnerPilotGate}=require('./native-owner-pilot-gate.cjs');
const {createOwnerPilotIngress}=require('./native-owner-pilot-ingress.cjs');
const {createNativeHttp}=require('./native-http.cjs');
async function main(){
 if(process.env.TEYZA_NATIVE_STAGE!=='loopback-only'||process.env.TEYZA_NATIVE_AGENT_INGRESS!=='agent-only'||process.env.TEYZA_NATIVE_PENDING_PILOT!=='restricted-owner-test')throw Error('Controlled pilot stage required');
 const root=process.env.TEYZA_PG_MODULE_ROOT;
 if(typeof root!=='string'||!path.isAbsolute(root)||!root.startsWith('/opt/teyza-staff-'))throw Error('Existing pg dependency required');
 const {Pool}=createRequire(path.join(root,'gateway.cjs'))('pg');
 const creds=process.env.CREDENTIALS_DIRECTORY;
 if(!creds||!path.isAbsolute(creds))throw Error('Private credentials required');
 const read=n=>fs.readFileSync(path.join(creds,n),'utf8');
 const secret=read('phone-hmac').trim(),twilio=JSON.parse(read('twilio.json')),config=JSON.parse(read('owner-pilot.json'));
 const pool=new Pool({host:'/var/run/postgresql',database:'teyza_staff',user:'teyza_agent_native',max:4,connectionTimeoutMillis:5000,statement_timeout:5000,application_name:'teyza-agent-native-125'});
 if((await pool.query('SELECT current_user AS role')).rows[0]?.role!=='teyza_agent_native')throw Error('Unexpected database role');
 const r=await createNativePendingRuntime({pool,secret,twilio,agentEnabled:()=>true,pendingPilotReady:()=>Date.now()<config.expiresAt,requestSource:async()=>null});
 const g=createOwnerPilotGate({handle:r.handle,pool,secret,config});
 // Never listen on the unwrapped runtime.server. Both listeners use the
 // same restricted gate and independently verified request-source binding.
 const local=createNativeHttp({handle:g.handle,requestSource:async req=>req.socket.remoteAddress==='127.0.0.1'?'private-loopback':null});
 const ingress=createOwnerPilotIngress({handle:g.handle,ingressSecret:read('agent-ingress-hmac').trim()});
 for(const s of [local,ingress])s.on('error',()=>{console.error('Controlled pilot listener failed.');process.exit(1);});
 local.listen(18425,'127.0.0.1');ingress.listen(18426,'127.0.0.1',()=>console.log('Agent login plus restricted time-limited owner test ready; full registration disabled.'));
 const stop=()=>Promise.all([local,ingress].map(s=>new Promise(resolve=>s.close(resolve)))).then(()=>pool.end()).finally(()=>process.exit(0));
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
main().catch(()=>{console.error('Restricted owner pilot startup failed.');process.exit(1);});
