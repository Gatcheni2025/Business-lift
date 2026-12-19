'use strict';
const {phone}=require('./case-contract.cjs');
// Use the existing private Verify service credentials; never return or log them.
// Enable only after purpose isolation from direct registration has been verified.
function createTwilioVerify({accountSid,serviceSid,username,password,fetchImpl=fetch,approvedConfiguration=false}={}){
 const configured=/^VA[0-9a-fA-F]{32}$/.test(serviceSid??'')&&/^(AC|SK)[0-9a-fA-F]{32}$/.test(username??'')&&typeof password==='string'&&password.length>0;
 const ready=()=>configured&&approvedConfiguration===true;
 async function post(action,params){
  if(!ready())throw Error('Twilio Verify integration not enabled.');
  const r=await fetchImpl('https://verify.twilio.com/v2/Services/'+serviceSid+'/'+action,{
   method:'POST',redirect:'error',headers:{Authorization:'Basic '+Buffer.from(username+':'+password).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params),signal:AbortSignal.timeout(10000)});
  if(r.status===404&&action==='VerificationCheck')return null;
  if(!r.ok)throw Error('Twilio Verify response unavailable.');
  return r.json();
 }
 return {
  ready,
  async preflight(){
   if(!ready())return false;
   const r=await fetchImpl('https://verify.twilio.com/v2/Services/'+serviceSid,{
    method:'GET',redirect:'error',headers:{Authorization:'Basic '+Buffer.from(username+':'+password).toString('base64')},
    signal:AbortSignal.timeout(10000)});
   if(!r.ok)return false;
   const x=await r.json();
   return x?.sid===serviceSid&&(!accountSid||x.account_sid===accountSid)&&x.code_length===6&&x.psd2_enabled!==true&&x.custom_code_enabled!==true;
  },
  async start({phoneNumber,channel='sms'}){
   const number=phone(phoneNumber);
   if(!['sms','whatsapp'].includes(channel))throw Error('Unsupported delivery channel.');
   // Verify owns failover; never initiate a second verification after an uncertain result.
   const x=await post('Verifications',{To:number,Channel:channel});
   if(x?.service_sid!==serviceSid||(accountSid&&x.account_sid!==accountSid)||x.to!==number||x.status!=='pending'||!/^VE[0-9a-fA-F]{32}$/.test(x.sid))throw Error('Verification start could not be confirmed.');
   return {sent:true,challengeId:x.sid};
  },
  async check({challengeId,code}){
   if(!/^VE[0-9a-fA-F]{32}$/.test(challengeId)||!/^\d{6}$/.test(code))return {verified:false};
   const x=await post('VerificationCheck',{VerificationSid:challengeId,Code:code});
   if(x?.service_sid!==serviceSid||(accountSid&&x.account_sid!==accountSid)||x.sid!==challengeId||x.status!=='approved')return {verified:false};
   return {verified:true,challengeId,phoneNumber:phone(x.to)};
  }
 };
}
module.exports={createTwilioVerify};
