'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const REG='https://teyza.co.za/business-registration-public.html';
const regions=Object.freeze({us:['https://accounts.zoho.com','https://mail.zoho.com'],eu:['https://accounts.zoho.eu','https://mail.zoho.eu'],in:['https://accounts.zoho.in','https://mail.zoho.in'],au:['https://accounts.zoho.com.au','https://mail.zoho.com.au'],jp:['https://accounts.zoho.jp','https://mail.zoho.jp'],ca:['https://accounts.zohocloud.ca','https://mail.zohocloud.ca']});
const variants=['approved_live','approved_pending','needs_correction','rejected'];
const clean=(value,max)=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max):'';
function config(c){
 if(!c||typeof c!=='object'||c.enabled!==true||typeof c.rolloutStart!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(c.rolloutStart)||!Number.isFinite(Date.parse(c.rolloutStart))||Date.parse(c.rolloutStart)>Date.now())throw Error('notification_config_required');
 if(!c.email&&!c.whatsapp)throw Error('notification_channel_required');
 if(c.email&&(!Object.hasOwn(regions,c.email.region)||!/^\d{5,30}$/.test(c.email.accountId||'')||!['clientId','clientSecret','refreshToken'].every(k=>typeof c.email[k]==='string'&&c.email[k].length>0)))throw Error('email_config_required');
 if(c.whatsapp&&(!/^\d{5,25}$/.test(c.whatsapp.phoneNumberId||'')||!/^v\d+\.\d+$/.test(c.whatsapp.apiVersion||'')||typeof c.whatsapp.token!=='string'||c.whatsapp.token.length<20||!variants.every(k=>{
  const t=c.whatsapp.templates?.[k];return t?.approvedContract===true&&/^[a-z0-9_]{1,512}$/.test(t.name||'')&&/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(t.language||'')&&t.bodyFields==='businessName,detail';
 })))throw Error('approved_whatsapp_contract_required');
 return c;
}
async function json(fetchImpl,url,opts){
 const r=await fetchImpl(url,{...opts,redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('provider_request_not_accepted');
 const b=await r.json();if(!b||typeof b!=='object')throw Error('invalid_provider_response');return b;
}
async function listingLive(fetchImpl,job){
 const p=job.probe;
 if(job.decision!=='approved'||job.active!==true||!p||typeof p.id!=='string'||!/^[a-f0-9-]{36}$/.test(p.id)||!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||p.lat< -35||p.lat> -22||p.lon<16||p.lon>34||!['spaza','variety','wholesale'].includes(p.category))return false;
 try{
  const u=new URL('https://teyza.co.za/api/registration/v1/approved-listings');
  u.search=new URLSearchParams({lat:String(p.lat),lon:String(p.lon),radius:'1000',category:p.category}).toString();
  const b=await json(fetchImpl,u,{method:'GET',headers:{Accept:'application/json'}});
  return b.schema===1&&b.provider==='teyza_verified'&&Array.isArray(b.entries)&&b.entries.some(e=>e.id===p.id&&e.teyzaVerified===true);
 }catch{return false;}
}
function message(job,live){
 const name=clean(job.businessName,120)||'Your business',reason=clean(job.reason,500);
 let key,subject,detail;
 if(job.decision==='approved'){
  key=live?'approved_live':'approved_pending';subject='Welcome to Teyza — business approved';
  detail=live?'Your business listing is live on Teyza.':job.active?'Your listing membership is active; map publication has not yet been confirmed.':'Your business is approved; listing activation has not yet been confirmed.';
  if(['listing','plus'].includes(job.tier)){
   const rate=job.tier==='plus'?'R99':'R59';
   detail='Your first payment of R59 is due on approval. Open the Teyza app to check your payment status and receipt. Your membership renews at '+rate+' per month until cancelled.';
  }
  if(job.freeActive===true)detail+=' Your free listing membership has been activated.';
 }else if(job.decision==='needs_correction'&&reason){key='needs_correction';subject='Teyza registration — information required';detail=reason;}
 else if(job.decision==='rejected'&&reason){key='rejected';subject='Teyza registration — decision';detail=reason;}
 else throw Error('decision_not_supported');
 const action=key==='needs_correction'?'Sign in with your original account to correct the requested information and resubmit.':key==='rejected'?'Sign in with your original account to review the decision and contact support if needed.':'Sign in with your original account to view your business registration and membership.';
 return {key,name,detail,subject,body:(job.decision==='approved'?'Welcome to Teyza! '+name+' has been approved.':job.decision==='needs_correction'?name+' requires additional registration information.':name+' has not been approved.')+'\n\n'+detail+'\n\n'+action+'\n'+REG+'\n'+(job.decision==='approved'?'\nAndroid: https://teyza.co.za/a.html\n iPhone: https://teyza.co.za/i.html\n':'')+'\nTEYZA SA (PTY) LTD'};
}
async function sendEmail(fetchImpl,c,recipient,m){
 if(!/^[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+$/.test(recipient)||recipient.length>254)throw Error('invalid_recipient');
 const [accounts,mail]=regions[c.region];
 const token=await json(fetchImpl,accounts+'/oauth/v2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:c.clientId,client_secret:c.clientSecret,refresh_token:c.refreshToken})});
 if(typeof token.access_token!=='string'||!token.access_token||token.error)throw Error('email_auth_not_accepted');
 const r=await json(fetchImpl,mail+'/api/accounts/'+c.accountId+'/messages',{method:'POST',headers:{Authorization:'Zoho-oauthtoken '+token.access_token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({fromAddress:'support@teyza.co.za',toAddress:recipient,subject:m.subject,content:m.body,mailFormat:'plaintext',encoding:'UTF-8'})});
 const id=r?.data?.messageId;
 if(Number(r?.status?.code)!==200||!(typeof id==='string'&&/^\d{1,40}$/.test(id)||Number.isSafeInteger(id)&&id>0))throw Error('email_acceptance_uncertain');
 return String(id);
}
async function sendWhatsApp(fetchImpl,c,recipient,m){
 if(!/^\+27[1-9]\d{8}$/.test(recipient))throw Error('invalid_recipient');
 const t=c.templates[m.key];
 const r=await json(fetchImpl,'https://graph.facebook.com/'+c.apiVersion+'/'+c.phoneNumberId+'/messages',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:recipient.slice(1),type:'template',template:{name:t.name,language:{code:t.language},components:[{type:'body',parameters:[{type:'text',text:m.name},{type:'text',text:m.detail}]}]}})});
 const id=r?.messages?.[0]?.id;
 if(typeof id!=='string'||!/^wamid\.[A-Za-z0-9_+/=.-]{1,490}$/.test(id))throw Error('whatsapp_acceptance_uncertain');
 return id;
}
async function run({db,settings,fetchImpl=globalThis.fetch,maxPerChannel=4,membershipOnly=false}){
 const c=config(settings);
 const role=(await db.query('SELECT current_user AS role')).rows[0]?.role;
 if(role!==(membershipOnly?'teyza_member_mail':'teyza_registration_notifier'))throw Error('notification_role_mismatch');
 if(!Number.isSafeInteger(maxPerChannel)||maxPerChannel<1||maxPerChannel>10)throw Error('invalid_limit');
 const counts={accepted:0,needs_review:0,skipped:0};
 for(const channel of ['email','whatsapp']){
  if(!c[channel]||(membershipOnly&&channel!=='email'))continue;
  for(let i=0;i<maxPerChannel;i++){
   const attempt=crypto.randomUUID();
   const j=(await db.query(membershipOnly?'SELECT teyza_registration.member_claim_mail($1,$2,$3) AS job':'SELECT teyza_registration.claim_registration_decision($1,$2,$3) AS job',[channel,c.rolloutStart,attempt])).rows[0]?.job;
   if(j?.status==='empty')break;
   if(j?.status==='skipped'){counts.skipped++;continue;}
   if(j?.status!=='claimed'||j.attempt!==attempt||j.channel!==channel)throw Error('claim_not_confirmed');
   let accepted=null;
   try{
    const m=message(j,await listingLive(fetchImpl,j));
    accepted=await (channel==='email'?sendEmail:sendWhatsApp)(fetchImpl,c[channel],j.recipient,m);
   }catch{/* Provider may have accepted before a network failure. Never retry. */}
   const status=accepted?'accepted':'needs_review';
   const settled=(await db.query('SELECT teyza_registration.settle_registration_decision($1,$2,$3) AS settled',[attempt,status,accepted])).rows[0]?.settled;
   if(settled!==true)throw Error('notification_settlement_uncertain');
   counts[status]++;
  }
 }
 return counts;
}
async function main(){
 if(process.env.TEYZA_DECISION_NOTIFICATIONS_ENABLED!=='true'){process.stdout.write('Decision notifications disabled.\n');return;}
 let db;
 try{
  const folder=process.env.CREDENTIALS_DIRECTORY;
  if(!folder||!path.isAbsolute(folder))throw Error('notification_credential_required');
  const settings=config(JSON.parse(fs.readFileSync(path.join(folder,'notification-config'),'utf8')));
  const {Pool}=require('pg');
  const membershipOnly=process.env.TEYZA_MEMBERSHIP_MAIL==='true';
  db=new Pool({database:'teyza_staff',host:'/var/run/postgresql',user:membershipOnly?'teyza_member_mail':'teyza_registration_notifier',max:1,connectionTimeoutMillis:4000,statement_timeout:8000});
  const result=await run({db,settings,membershipOnly});process.stdout.write(JSON.stringify(result)+'\n');
 }catch{process.stderr.write('Decision notification worker stopped; inspect held or uncertain attempts without replaying them.\n');process.exitCode=1;}
 finally{await db?.end();}
}
if(require.main===module)void main();
module.exports={run,message,listingLive,config};
