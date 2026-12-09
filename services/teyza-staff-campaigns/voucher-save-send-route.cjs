'use strict';
// Reuse only a selection that the existing directory/contact route has authorized.
// Cache contains search coordinates/filters, never contact credentials or session tokens.
const {createHash}=require('node:crypto');
const {dispatch}=require('./voucher-dispatch.cjs');
const fail=(status,message)=>Object.assign(new Error(message),{status});
const place=/^ovt_[a-f0-9]{64}$/;
const address=/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+\.[a-z]{2,63}$/i;
const hash=t=>createHash('sha256').update(t).digest();
const normalized=v=>String(v??'').trim().toLowerCase();
function createRoute({send=dispatch,clock=Date.now}={}){
 const selections=new Map();
 const key=(token,id)=>hash(token).toString('hex')+'|'+id;
 function remember(token,id,data){
   if(!place.test(id)||!data||typeof data!=='object'||Array.isArray(data)||data.placeId!==id)return;
   const now=clock();
   for(const [k,v] of selections)if(v.until<=now)selections.delete(k);
   const k=key(token,id);
   selections.delete(k);
   while(selections.size>=1000)selections.delete(selections.keys().next().value);
   selections.set(k,{data:JSON.parse(JSON.stringify(data)),until:now+300000});
 }
 async function run({db,token,id,data,ops,contacts,auth,same,requireAdmin}){
   if(!data||!place.test(data.placeId)||typeof data.recipient!=='string')
     throw fail(400,'Select the business email first.');
   const email=normalized(data.recipient);
   if(email.length>254||!address.test(email))throw fail(400,'Email missing or invalid.');
   if(!['status','save_send',undefined].includes(data.action))throw fail(400,'Unknown email action.');
   const isStatus=data.action==='status';
   if(!isStatus){
     if(typeof data.subject!=='string'||!data.subject.trim()||data.subject.length>300||/[\r\n\x00-\x1f]/.test(data.subject)||
        typeof data.body!=='string'||!data.body.trim()||data.body.length>2000||data.body.includes('\0'))
       throw fail(400,'Check the subject and message (maximum 2,000 characters).');
     if(data.evidence!==undefined||data.attested!==undefined){
       requireAdmin(id);
       if(data.attested!==true||typeof data.evidence!=='string'||data.evidence.trim().length<3||data.evidence.trim().length>160||/[\x00-\x1f\x7f]/.test(data.evidence))
         throw fail(400,'Record genuine email permission and its evidence reference.');
     }
   }else if(data.evidence!==undefined||data.attested!==undefined)throw fail(400,'Status does not record permission.');
   const saved=selections.get(key(token,data.placeId));
   const d=saved&&saved.until>clock()?saved.data:null;
   let state,contact;
   if(d){
     state=await ops.run(id,token,'inspect',d);
     contact=await contacts.lookup(id,token,d);
   }else{
     // The existing saved-business route is the only fallback. Unsaved entries
     // must be reopened in the authorized directory, not supplied by the client.
     state=await ops.run(id,token,'saved_details',{placeId:data.placeId});
     contact=await contacts.lookup(id,token,{placeId:data.placeId},true);
   }
   if(!same(await auth.session(token),id))throw fail(403,'Session changed.');
   if(state?.trackedByOther===true||state?.entry?.placeId!==data.placeId)
     throw fail(403,'Business is unavailable in this workspace. Reopen the contact.');
   if(email!==normalized(contact?.contacts?.email))throw fail(400,'The directory email has changed. Reopen the contact.');
   const providerData={placeId:data.placeId,recipient:email};
   const channel={};
   const c=contact.contacts;
   // Only an explicit WhatsApp-specific field is authoritative for presence.
   const wa=c.whatsappNumber??c.whatsapp;
   if(typeof wa==='string')channel.whatsappNumber=wa;
   else if(c.whatsappNumber===null||c.whatsapp===null||c.whatsappNumber===''||c.whatsapp==='')channel.whatsappNumber=null;
   if(channel.whatsappNumber&&c.whatsappVerified===true)channel.whatsappVerified=true;
   if(isStatus){
     const result=await send(db,token,{...providerData,action:'status'},c.email);
     // The SQL role check is supplemented by the gateway's full-admin check.
     if(result.canRecordPermission){try{requireAdmin(id);}catch{result.canRecordPermission=false;}}
     return {...result,...channel};
   }
   const prepared=(await db.query('SELECT teyza.voucher_campaign_prepare($1,$2,$3,$4::jsonb,$5) AS r',
      [hash(token),data.placeId,email,JSON.stringify(state.entry),data.evidence===undefined?null:data.evidence.trim()])).rows[0]?.r;
   if(prepared?.status!==200)throw fail(prepared?.status===403?403:prepared?.status===409?409:503,prepared?.error||'Business could not be saved for sending.');
   if(!same(await auth.session(token),id))throw fail(403,'Session changed.');
   return {...await send(db,token,{...providerData,subject:data.subject,body:data.body},c.email),...channel};
 }
 return {remember,run};
}
module.exports={createRoute,...createRoute()};
