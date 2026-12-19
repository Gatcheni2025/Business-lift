'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{createRequire}=require('node:module');
const {createPgAgentMailRepository,createNativeAgentMail,createNativeAgentMailServer}=require('./native-agent-mail.cjs');
const SOCKET='/run/teyza-agent-mail-125/mail.sock';
let stage='configuration';
async function main(){
 const providerPath=process.env.TEYZA_ZOHO_PROVIDER;
 const staff=process.env.TEYZA_PG_MODULE_ROOT,dir=process.env.CREDENTIALS_DIRECTORY,name=process.env.TEYZA_ZOHO_CRED_NAME;
 if(!/^\/opt\/teyza-staff-v6-communications-[a-f0-9]+\/live-mail\.cjs$/.test(providerPath||'')||
 !/^\/opt\/teyza-staff-[A-Za-z0-9-]+$/.test(staff||'')||!dir||!path.isAbsolute(dir)||!(/^[A-Za-z0-9_.-]{1,100}$/.test(name||''))||['.','..'].includes(name))throw Error('Private mail configuration unavailable');
 stage='provider-module';
 const p=require(providerPath),config=p.validate(JSON.parse(fs.readFileSync(path.join(dir,name),'utf8')));
 // Existing live Zoho provider's send contract; no CRM queue and no artwork.
 const mail=p.provider(config,null);
 if(typeof mail.check!=='function'||typeof mail.send!=='function')throw Error('Unexpected existing provider interface');
 stage='provider-oauth';await mail.check(); // OAuth preflight only; do not send any email.
 stage='database-module';
 const {Pool}=createRequire(path.join(staff,'gateway.cjs'))('pg');
 const db=new Pool({host:'/var/run/postgresql',database:'teyza_staff',user:'teyza_agent_mail_native',max:2,connectionTimeoutMillis:5000,statement_timeout:6000,application_name:'teyza-native-agent-mail'});
 stage='database-role';const r=await db.query('SELECT current_user AS role');
 if(r.rows[0]?.role!=='teyza_agent_mail_native')throw Error('Unexpected private mail role');
 const deliver=createNativeAgentMail({repository:createPgAgentMailRepository(db),send:async msg=>{
  const id=randomUUID();
  // Existing provider requires reserved UUID suffix and plaintext body.
  // Independent SQL delivery reservation is already committed.
  await mail.send({id,recipient:msg.to,subject:msg.subject+' [Teyza '+id+']',body:msg.text},null);
  return true;
 }});
 const server=createNativeAgentMailServer({deliver});server.requestTimeout=25000;server.headersTimeout=5000;server.maxRequestsPerSocket=1;
 stage='systemd-socket';
 if(process.env.LISTEN_FDS!=='1'||process.env.LISTEN_PID!==String(process.pid)||!fs.statSync(SOCKET).isSocket())throw Error('Protected systemd socket required');
 server.on('error',()=>{console.error('Private agent mail relay failed.');db.end().finally(()=>process.exit(1));});
 server.listen({fd:3},()=>{console.log('Private agent invitation mail relay ready; no emails sent by startup.');});
 const stop=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
main().catch(()=>{console.error('Private agent mail relay startup failed at '+stage+'; no credentials displayed.');process.exit(1);});
