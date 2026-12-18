'use strict';
const {phone}=require('./case-contract.cjs');
// Use the existing private Verify service credentials; never return or log them.
// Enable only after purpose isolation from direct registration has been verified.
function createTwilioVerify({serviceSid,username,password,fetchImpl=fetch,approvedConfiguration=false}={}){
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
  async start({phoneNumber}){
   const number=phone(phoneNumber);
   const x=await post('Verifications',{To:number,Channel:'sms'});
   if(x?.service_sid!==serviceSid||x.to!==number||x.status!=='pending'||!/^VE[0-9a-fA-F]{32}$/.test(x.sid))throw Error('Verification start could not be confirmed.');
   return {sent:true,challengeId:x.sid};
  },
  async check({challengeId,code}){
   if(!/^VE[0-9a-fA-F]{32}$/.test(challengeId)||!/^\d{6}$/.test(code))return {verified:false};
   const x=await post('VerificationCheck',{VerificationSid:challengeId,Code:code});
   if(x?.service_sid!==serviceSid||x.sid!==challengeId||x.status!=='approved')return {verified:false};
   return {verified:true,challengeId,phoneNumber:phone(x.to)};
  }
 };
}
module.exports={createTwilioVerify};
