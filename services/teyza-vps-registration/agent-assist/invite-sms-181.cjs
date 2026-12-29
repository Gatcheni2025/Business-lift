'use strict';
// Separate from Verify. The provider creates the code and this service never reads it.
function createInvitationSender({accountSid,username,password,invitationMessagingServiceSid:sid},send=fetch){
 if(!/^AC[0-9a-f]{32}$/i.test(accountSid)||! /^(AC|SK)[0-9a-f]{32}$/i.test(username)||
    typeof password!=='string'||!password||!/^MG[0-9a-f]{32}$/i.test(sid))throw Error('SMS invitation configuration missing');
 return async({to,url})=>{
  if(!/^\+27[1-9]\d{8}$/.test(to)||!/^https:\/\/teyza\.co\.za\/agent-native-owner\.html#[A-Za-z0-9_-]{43}$/.test(url))return false;
  const body=new URLSearchParams({MessagingServiceSid:sid,To:to,Body:
   'Teyza: Open '+url+' and enter your SMS code privately. Never share it. Ignore if unsolicited.'});
  const r=await send('https://api.twilio.com/2010-04-01/Accounts/'+accountSid+'/Messages.json',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),body,
   headers:{Authorization:'Basic '+Buffer.from(username+':'+password).toString('base64')}});
  if(!r.ok)return false;
  const x=await r.json();
  return x.account_sid===accountSid&&x.messaging_service_sid===sid&&x.to===to&&
   /^SM[a-f0-9]{32}$/i.test(x.sid)&&['queued','accepted','sending','sent','delivered'].includes(x.status);
 };
}
module.exports={createInvitationSender};
