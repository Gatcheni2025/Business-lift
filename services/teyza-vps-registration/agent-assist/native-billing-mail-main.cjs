'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{createRequire}=require('node:module');
const {createBillingMail,createBillingMailServer,SOCKET}=require('./native-billing-mail.cjs');
async function main(){
 const env=process.env,providerPath=env.TEYZA_ZOHO_PROVIDER,staff=env.TEYZA_PG_MODULE_ROOT,dir=env.CREDENTIALS_DIRECTORY,name=env.TEYZA_ZOHO_CRED_NAME;
 if(!/^\/opt\/teyza-staff-v6-communications-[a-f0-9]+\/live-mail\.cjs$/.test(providerPath||'')||
 !/^\/opt\/teyza-staff-[A-Za-z0-9-]+$/.test(staff||'')||!path.isAbsolute(dir||'')||!(/^[A-Za-z0-9_.-]{1,100}$/.test(name||''))||['.','..'].includes(name))throw Error('Private mail configuration unavailable');
 const p=require(providerPath),config=p.validate(JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'))),mail=p.provider(config,null);
 await mail.check();
 const {Pool}=createRequire(path.join(staff,'gateway.cjs'))('pg');
 const db=new Pool({host:'/var/run/postgresql',database:'teyza_staff',user:'teyza_agent_mail_native',max:2,connectionTimeoutMillis:5000,statement_timeout:6000});
 try{
  const r=(await db.query("SELECT current_user AS role,teyza_agent_assist.native_billing_mail_claim(repeat('0',64),'fixture@example.invalid') AS denied")).rows[0];
  if(r?.role!=='teyza_agent_mail_native'||r.denied!==false)throw Error('Mail role check failed');
  const deliver=createBillingMail({db,send:async m=>{const id=randomUUID();await mail.send({id,recipient:m.to,subject:m.subject+' [Teyza '+id+']',body:m.text},null);return true;}});
  const server=createBillingMailServer({deliver});
  if(env.LISTEN_FDS!=='1'||env.LISTEN_PID!==String(process.pid)||!fs.statSync(SOCKET).isSocket())throw Error('Dedicated protected socket required');
  server.on('error',()=>db.end().finally(()=>process.exit(1)));
  server.listen({fd:3},()=>console.log('Dedicated native billing email relay ready; no email sent at startup.'));
  const stop=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
  process.on('SIGTERM',stop);process.on('SIGINT',stop);
 }catch(e){await db.end();throw e;}
}
main().catch(()=>{console.error('Private billing relay startup rejected.');process.exit(1);});
