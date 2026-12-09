'use strict';
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

const regions=new Set(['com','eu','in','com.au','jp','ca']);
const placePattern=/^ovt_[a-f0-9]{64}$/;
const emailPattern=/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+\.[a-z]{2,63}$/i;
const fail=(status,message)=>Object.assign(new Error(message),{status});
const settingKey=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{3,128}$/.test(x);

function credential(){
  const dir=process.env.CREDENTIALS_DIRECTORY;
  if(!dir)throw fail(503,'Connect the Teyza Zoho Campaigns workflow on the server.');
  let c;
  try{c=JSON.parse(fs.readFileSync(path.join(dir,'teyza-campaigns.json'),'utf8'));}catch{}
  if(!c||!regions.has(c.region)||!['workflowKey','triggerKey','listKey','topicId'].every(k=>settingKey(c[k]))||
      !['clientId','clientSecret','refreshToken'].every(k=>typeof c[k]==='string'&&c[k].length>=8)||
      c.templateVersion!=='voucher-introduction-v1')throw fail(503,'The Teyza voucher workflow connection is incomplete.');
  return c;
}

async function post(url,fields,token,fetcher){
  const r=await fetcher(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/x-www-form-urlencoded',...(token?{Authorization:'Zoho-oauthtoken '+token}:{})},
    body:new URLSearchParams(fields)});
  if(!r.ok)throw Error('Campaign service did not confirm the request.');
  return r.json();
}

async function prepareContact(c,email,subject,body,fetcher){
  const accounts=c.region==='ca'?'accounts.zohocloud.ca':'accounts.zoho.'+c.region;
  const base='https://campaigns.zoho.'+c.region+'/api/v1.1/';
  const auth=await post('https://'+accounts+'/oauth/v2/token',{grant_type:'refresh_token',
    client_id:c.clientId,client_secret:c.clientSecret,refresh_token:c.refreshToken},null,fetcher);
  const token=auth?.access_token;
  if(typeof token!=='string'||!token)throw Error('Campaign authorization failed.');
  // The dedicated private list has no signup automation. Only its explicit
  // custom-workflow trigger sends the reviewed voucher email.
  const contact=await post(base+'json/listsubscribe',{resfmt:'JSON',listkey:c.listKey,topic_id:c.topicId,
    contactinfo:JSON.stringify({'Contact Email':email,'Teyza Voucher Subject':subject,'Teyza Voucher Message':body}),
    source:'Teyza Business Acquisition'},token,fetcher);
  if(String(contact?.code)!=='0'||contact?.status!=='success')throw Error('Contact subscription was not confirmed.');
  return async()=>{
    const details={lead_email:email,triggerkey:c.triggerKey,listkey:c.listKey};
    const receipt=await post(base+'workflow/'+c.workflowKey+'/action/trigger',{details:JSON.stringify(details)},token,fetcher);
    if(String(receipt?.code)!=='200'||receipt.status!=='success'||receipt.list_key!==c.listKey||
      !Array.isArray(receipt.triggered_leads)||receipt.triggered_leads.length!==1||
      String(receipt.triggered_leads[0]).toLowerCase()!==email)throw Error('Workflow acceptance was not confirmed.');
  };
}

async function readState(db,token,data,expectedEmail){
  const email=String(data?.recipient??'').trim().toLowerCase();
  if(!placePattern.test(data?.placeId)||email.length>254||!emailPattern.test(email)||email!==String(expectedEmail??'').trim().toLowerCase())
    throw fail(400,'Check the selected business email.');
  const hash=createHash('sha256').update(token).digest();
  const result=(await db.query('SELECT teyza.voucher_campaign_state($1,$2,$3) AS r',[hash,data.placeId,email])).rows[0]?.r;
  if(!['ready','permission_required','accepted','attempting','unconfirmed','blocked','recorded','locked','unavailable'].includes(result?.state))
    throw fail(503,'Email status unavailable.');
  return result;
}

async function dispatch(db,token,data,expectedEmail,{config=credential,fetcher=fetch}={}){
  const c=config();
  if(data?.action==='status')return readState(db,token,data,expectedEmail);
  if(data?.action!==undefined)throw fail(400,'Unknown campaign action.');
  const email=String(data?.recipient??'').trim().toLowerCase();
  if(!placePattern.test(data?.placeId)||email.length>254||!emailPattern.test(email)||email!==String(expectedEmail??'').trim().toLowerCase()||
    typeof data.subject!=='string'||!data.subject.trim()||data.subject.length>300||/[\r\n\x00-\x1f]/.test(data.subject)||
    typeof data.body!=='string'||!data.body.trim()||data.body.length>2000||data.body.includes('\0'))
    throw fail(400,'Check the selected business email, subject and message.');
  const hash=createHash('sha256').update(token).digest();
  const reserve=(await db.query('SELECT teyza.voucher_campaign_reserve_one_click($1,$2,$3,$4,$5) AS r',
    [hash,data.placeId,email,data.subject,data.body])).rows[0]?.r;
  if(reserve?.status!==200)throw fail(reserve?.status===403?403:409,reserve?.status===403?'No active email permission for this business and address, or the contact is not eligible.':'An introduction is already recorded or awaiting confirmation.');
  const args=[hash,reserve.id];
  let status='unconfirmed';
  try{
    const trigger=await prepareContact(c,email,data.subject,data.body,fetcher);
    const allowed=(await db.query('SELECT teyza.voucher_campaign_allowed($1,$2) AS ok',args)).rows[0]?.ok;
    if(allowed){await trigger();status='accepted';}else status='blocked';
  }catch{/* Keep an uncertain attempt reserved for reconciliation. */}
  const done=(await db.query('SELECT teyza.voucher_campaign_finish($1,$2,$3) AS ok',[...args,status])).rows[0]?.ok;
  if(!done||status!=='accepted')throw fail(409,'Sending was not confirmed. Check the Campaigns activity before another attempt.');
  return {state:'accepted',reference:reserve.id};
}

module.exports={dispatch,prepareContact};
