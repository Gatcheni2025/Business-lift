'use strict';
// The pinned legacy Zoho provider already refreshes OAuth and resolves its
// configured account/data centre. No OAuth credentials enter the Admin process.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const numeric=v=>typeof v==='string'&&/^[0-9]{1,30}$/.test(v);
const internet=v=>typeof v==='string'&&v.length<=502&&/^<[^<>\s\x00-\x1f\x7f]+>$/.test(v)&&v.includes('@');
const internal=v=>typeof v==='string'&&v.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_~{}|-]+@teyza\.co\.za$/.test(v);
// Do not log provider response bodies, SQL text, credentials, recipient or tokens.
function errorTag(e){
 const names=['Error','TypeError','ReferenceError','RangeError','SyntaxError','AbortError'];
 const name=names.includes(e?.name)?e.name:'Error';
 const code=typeof e?.code==='string'&&(/^[0-9A-Z]{5}$/.test(e.code)||['ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND','EPIPE','EAI_AGAIN'].includes(e.code))?e.code:'none';
 const status=e?.statusCode??e?.status;
 return 'type='+name+' code='+code+(Number.isInteger(status)&&status>=400&&status<=599?' http='+status:'');
}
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
  let job,stage='claim';
  try{
   job=await value('SELECT teyza.zoho_dashboard_test_claim() AS value',[]);
   if(job===null||job===undefined)return;
   stage='reservation';
   if(!uuid.test(job.id||'')||!internal(job.recipient))throw Error('Invalid internal test reservation');
   let status='blocked',message=null,mailId=null;
   stage='authorization';
   if(await value('SELECT teyza.zoho_dashboard_test_allowed($1) AS value',[job.id])===true){
    // Fixed diagnostic; no directory address, campaign content, or CRM action.
    status='unconfirmed';
    try{
     const d=await zoho.send({id:job.id,recipient:job.recipient,subject:'Teyza Admin Zoho test [Teyza '+job.id+']',body:'This is an authorized internal email delivery test from Teyza Admin. No business outreach or marketing was sent.',artwork:false},null);
     if(!numeric(d?.messageId)||!internet(d?.mailId))throw Error('Uncertain Zoho test');
     status='accepted';message=d.messageId;mailId=d.mailId;
    }catch(e){log('Zoho internal test outcome uncertain; no retry. '+errorTag(e));}
   }
   stage='completion';
   if(await value('SELECT teyza.zoho_dashboard_test_finish($1,$2,$3,$4) AS value',[job.id,status,message,mailId])!==true)throw Error('Internal test completion not confirmed');
  }catch(e){log('Zoho internal test state requires review; no retry. stage='+stage+' '+errorTag(e));}
 }
 return {sendBusiness,runTest};
}
// The legacy business helper is local to the active database operation.
// The scheduled test runs after that operation completes and must lease its own client.
function bindWorker({zoho,brevo,connect,log=()=>{}}){
 const forBusiness=value=>transport({zoho,brevo,value,log});
 async function runTest(){
  let client,stage='connect';
  try{
   client=await connect();
   const value=async(sql,args=[])=>{const {rows}=await client.query(sql,args);return rows[0]?.value??null;};
   stage='role';
   if(await value('SELECT current_user AS value')!=='teyza_mail_live'){
    log('Zoho test database role differs; no claim or send.');return;
   }
   await forBusiness(value).runTest();
  }catch(e){log('Zoho test database binding failed; no retry. stage='+stage+' '+errorTag(e));}
  finally{
   if(client){try{client.release();}catch(e){log('Zoho test database release failed. '+errorTag(e));}}
  }
 }
 return {forBusiness,runTest};
}
module.exports={transport,numeric,internet,bindWorker};
