'use strict';
const {phone}=require('./case-contract.cjs');
const SID=(prefix,x)=>new RegExp('^'+prefix+'[0-9a-fA-F]{32}$').test(x??'');
const inviteBody='You requested to register your business with Teyza through a field agent. Open your private registration link and enter the verification code sent to your own mobile number. Never share the code with anyone.';
const welcomeBody='Welcome to Teyza! Your mobile number has been verified. Return to the registration page where you entered your verification code and create your private password. Next time, use your mobile number and password to sign in. Never share your password or verification code.';
const welcomeLinkBody='Welcome to Teyza! Your mobile number has been verified. Click below to create your private password.';
const welcomeLinkURL='https://teyza.co.za/agent-native-owner.html#setup.{{1}}';
const inviteURL='https://teyza.co.za/agent-native-owner.html#{{1}}';
// Provider templates must match reviewed wording, category and the fixed
// first-party URL. No user-provided text, password, OTP, session or ID data.
function createWhatsAppNotifications({accountSid,username,password,config,fetchImpl=fetch}={}){
 if(!SID('AC',accountSid)||!(/^(AC|SK)[0-9a-fA-F]{32}$/.test(username??''))||
    typeof password!=='string'||!password||!SID('XE',config?.senderSid)||
    typeof config?.sender!=='string'||!/^whatsapp:\+[1-9][0-9]{7,14}$/.test(config.sender)||
    !SID('HX',config?.inviteContentSid)||!SID('HX',config?.welcomeContentSid)||
    config.inviteContentSid===config.welcomeContentSid||config.verifyWhatsAppConfirmed!==true||
    !(config.verifySmsFallbackConfirmed===true||(config.verifySmsFallbackConfirmed===false&&config.verifySmsDeliveryConfirmed===true&&config.fallbackPolicy==='manual_available')))throw Error('Private WhatsApp configuration incomplete.');
 let enabled=false;
 const auth='Basic '+Buffer.from(username+':'+password).toString('base64');
 async function json(url,params){
  const r=await fetchImpl(url,{method:params?'POST':'GET',redirect:'error',headers:{Authorization:auth,...(params?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(params?{body:new URLSearchParams(params)}:{}),signal:AbortSignal.timeout(params?5000:10000)});
  if(!r.ok)throw Error('WhatsApp provider request not confirmed.');
  return r.json();
 }
 async function template(sid,kind){
  const base='https://content.twilio.com/v1/Content/'+sid;
  const [x,a]=await Promise.all([json(base),json(base+'/ApprovalRequests')]);
  if(x?.sid!==sid||x.account_sid!==accountSid||a?.sid!==sid||a.account_sid!==accountSid||
     a.whatsapp?.status!=='approved'||a.whatsapp?.category?.toUpperCase()!=='UTILITY')return false;
  if(kind==='invite'){
   const t=x.types?.['twilio/call-to-action'];
   return t?.body===inviteBody&&Array.isArray(t.actions)&&t.actions.length===1&&
       t.actions[0]?.type==='URL'&&t.actions[0]?.url===inviteURL;
  }
  if(config.welcomeLink===true){
   const t=x.types?.['twilio/call-to-action'];
   return t?.body===welcomeLinkBody&&Object.keys(x.types).length===1&&Array.isArray(t.actions)&&t.actions.length===1&&
    t.actions[0]?.type==='URL'&&t.actions[0]?.title==='Create password'&&t.actions[0]?.url===welcomeLinkURL;
  }
  return x.types?.['twilio/text']?.body===welcomeBody&&
    Object.keys(x.types).length===1;
 }
 async function send(to,sid,variables){
  if(!enabled)throw Error('WhatsApp messaging not ready.');
  const recipient='whatsapp:'+phone(to);
  if(recipient===config.sender)throw Error('Recipient is sender.');
  const x=await json('https://api.twilio.com/2010-04-01/Accounts/'+accountSid+'/Messages.json',{To:recipient,From:config.sender,ContentSid:sid,...(variables?{ContentVariables:JSON.stringify(variables)}:{})});
  return SID('SM',x?.sid)&&x.account_sid===accountSid&&x.to===recipient&&
    ['accepted','queued','sending','sent','delivered'].includes(x.status);
 }
 return {
  ready:()=>enabled,
  welcomeLink:config.welcomeLink===true,
  async preflight(){
   enabled=false;
   try{
    const s=await json('https://messaging.twilio.com/v2/Channels/Senders/'+config.senderSid);
    if(s?.sid!==config.senderSid||s.status!=='ONLINE'||s.sender_id!==config.sender)return false;
    enabled=await template(config.inviteContentSid,'invite')&&await template(config.welcomeContentSid,'welcome');
    return enabled;
   }catch{return false;}
  },
  async invite(to,token){
   if(!/^[A-Za-z0-9_-]{43}$/.test(token??''))throw Error('Invalid invitation.');
   return send(to,config.inviteContentSid,{'1':token});
  },
  async welcome(to,ticket){
   if(config.welcomeLink===true){
    if(!/^[A-Za-z0-9_-]{43}$/.test(ticket??''))throw Error('Invalid setup link.');
    return send(to,config.welcomeContentSid,{'1':ticket});
   }
   return send(to,config.welcomeContentSid);
  }
 };
}
module.exports={createWhatsAppNotifications,inviteBody,welcomeBody,inviteURL,welcomeLinkBody,welcomeLinkURL};
