'use strict';
// One authorized request at a time. No fallback send, automatic retry or bulk API.
const sender='support@teyza.co.za';
const address=/^[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const internetId=v=>typeof v==='string'&&/^<[^<>\s]{1,500}>$/.test(v)&&!/[\x00-\x1f\x7f]/.test(v)&&v.includes('@');
function provider(key,inbox,fetcher=fetch){
 if(typeof key!=='string'||key.length<16||key.length>4096||!/^[\x21-\x7e]+$/.test(key))throw Error('Brevo credential unavailable');
 async function request(endpoint,payload){
  const sending=endpoint==='smtp/email';
  if(!['account','senders','smtp/email'].includes(endpoint)||sending!==Boolean(payload))throw Error('Unexpected provider operation');
  const result=await fetcher('https://api.brevo.com/v3/'+endpoint,{method:sending?'POST':'GET',headers:{'api-key':key,accept:'application/json',...(sending?{'content-type':'application/json'}:{})},...(sending?{body:JSON.stringify(payload)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});
  if(result.status!==(sending?201:200))throw Error('Brevo request not confirmed');
  const raw=await result.text();if(raw.length>1024*1024)throw Error('Unexpected provider response');return JSON.parse(raw);
 }
 return {
  inboxId:inbox.inboxId,list:()=>inbox.list(),header:id=>inbox.header(id),content:id=>inbox.content(id),
  async check(){await request('account');const d=await request('senders');if(!Array.isArray(d.senders)||!d.senders.some(s=>s?.active===true&&String(s.email).toLowerCase()===sender))throw Error('Official Brevo sender unavailable');await inbox.check();},
  async upload(){throw Error('Legacy artwork pilot remains disabled');},
  async send(j,attachment){
   if(!j||!uuid.test(j.id||'')||typeof j.recipient!=='string'||j.recipient.length>254||j.recipient!==j.recipient.toLowerCase()||!address.test(j.recipient)||j.recipient===sender||j.artwork!==false||attachment||typeof j.subject!=='string'||j.subject.length>400||/[\x00-\x1f\x7f]/.test(j.subject)||!j.subject.endsWith('[Teyza '+j.id+']')||typeof j.body!=='string'||!j.body.trim()||j.body.length>6000)throw Error('Invalid reserved email');
   const result=await request('smtp/email',{sender:{name:'Teyza SA',email:sender},to:[{email:j.recipient}],replyTo:{email:sender},subject:j.subject,textContent:j.body,tags:['teyza-requested-email']});
   if(!internetId(result?.messageId))throw Error('Provider outcome uncertain');
   return {messageId:result.messageId,mailId:result.messageId};
  }
 };
}
module.exports={provider,internetId};
