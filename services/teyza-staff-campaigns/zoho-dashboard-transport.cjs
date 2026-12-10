'use strict';
// The pinned legacy Zoho provider already refreshes OAuth and resolves its
// configured account/data centre. No OAuth credentials enter the Admin process.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const numeric=v=>typeof v==='string'&&/^[0-9]{1,30}$/.test(v);
const internet=v=>typeof v==='string'&&v.length<=502&&/^<[^<>\s\x00-\x1f\x7f]+>$/.test(v)&&v.includes('@');
const internal=v=>typeof v==='string'&&v.length<=254&&v!=='support@teyza.co.za'&&/^[a-z0-9.!#$%&'*+/=?^_~{}|-]+@teyza\.co\.za$/.test(v);
function transport({zoho,brevo,value,log=()=>{}}){
 async function sendBusiness(job,attachment){
  if(!job||!uuid.test(job.id||'')||job.artwork!==false||attachment)throw Error('Invalid dashboard reservation');
  const route=await value('SELECT teyza.mail_v6_dashboard_transport($1) AS value',[job.id]);
  // The existing live worker checks mail_v6_allowed before reaching dispatch.
  if(route==='zoho'){
   const d=await zoho.send(job,attachment);
   if(!numeric(d?.messageId)||!internet(d?.mailId))throw Error('Zoho outcome uncertain');
   return {providerId:d.messageId,mailId:d.mailId};
  }
  if(route==='brevo'){
   const d=await brevo.send(job,attachment);
   if(!internet(d?.messageId)||d.messageId!==d.mailId)throw Error('Brevo outcome uncertain');
   return {providerId:d.messageId,mailId:d.mailId};
  }
  throw Error('Dashboard provider authorization unavailable');
 }
 async function runTest(){
  let job;
  try{
   job=await value('SELECT teyza.zoho_dashboard_test_claim() AS value',[]);
   if(job===null||job===undefined)return;
   if(!uuid.test(job.id||'')||!internal(job.recipient))throw Error('Invalid internal test reservation');
   let status='blocked',message=null,mailId=null;
   if(await value('SELECT teyza.zoho_dashboard_test_allowed($1) AS value',[job.id])===true){
    // Fixed diagnostic; no directory address, campaign content, or CRM action.
    status='unconfirmed';
    try{
     const d=await zoho.send({id:job.id,recipient:job.recipient,subject:'Teyza Admin Zoho test [Teyza '+job.id+']',body:'This is an authorized internal email delivery test from Teyza Admin. No business outreach or marketing was sent.',artwork:false},null);
     if(!numeric(d?.messageId)||!internet(d?.mailId))throw Error('Uncertain Zoho test');
     status='accepted';message=d.messageId;mailId=d.mailId;
    }catch{log('Zoho internal test outcome uncertain; no retry.');}
   }
   if(await value('SELECT teyza.zoho_dashboard_test_finish($1,$2,$3,$4) AS value',[job.id,status,message,mailId])!==true)throw Error('Internal test completion not confirmed');
  }catch{log('Zoho internal test state requires review; no retry.');}
 }
 return {sendBusiness,runTest};
}
module.exports={transport,numeric,internet};
