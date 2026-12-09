'use strict';
// Reuse only a selection that the existing directory/contact route has authorized.
// Cache contains search coordinates/filters, never contact credentials or session tokens.
const {createHash}=require('node:crypto');
const {teyzaFirstIntroduction}=require('./first-introduction-email.js');
const fail=(status,message)=>Object.assign(new Error(message),{status});
const place=/^ovt_[a-f0-9]{64}$/;
const address=/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+\.[a-z]{2,63}$/i;
const hash=t=>createHash('sha256').update(t).digest();
const normalized=v=>String(v??'').trim().toLowerCase();
function createRoute({clock=Date.now}={}){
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
   if(!['status','pilot_send'].includes(data.action))throw fail(403,'Only the approved internal introduction pilot is available.');
   const isStatus=data.action==='status';
   if(data.evidence!==undefined||data.subject!==undefined||data.body!==undefined)throw fail(400,'The pilot uses the approved first-introduction template.');
   if(!isStatus){requireAdmin(id);if(data.attested!==true)throw fail(403,'Confirm genuine authorization of this internal test.');}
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
   const channel={};
   const c=contact.contacts;
   // Only an explicit WhatsApp-specific field is authoritative for presence.
   const wa=c.whatsappNumber??c.whatsapp;
   if(typeof wa==='string')channel.whatsappNumber=wa;
   else if(c.whatsappNumber===null||c.whatsapp===null||c.whatsappNumber===''||c.whatsapp==='')channel.whatsappNumber=null;
   if(channel.whatsappNumber&&c.whatsappVerified===true)channel.whatsappVerified=true;
   const draft=teyzaFirstIntroduction(state);
   if(isStatus){
     const result=(await db.query('SELECT teyza.introduction_pilot_state($1,$2,$3) AS r',[hash(token),data.placeId,email])).rows[0]?.r;
     if(!['ready','recorded','locked','blocked','accepted','attempting','queued','unconfirmed','unavailable','confirmed_sent','pilot_admin','pilot_only','assignment_required','manual_review'].includes(result?.state))
       throw fail(503,'Email status unavailable.');
     if(result.state==='ready'){try{requireAdmin(id);}catch{result.state='pilot_admin';}}
     return {...result,...channel,subject:draft.emailSubject,body:draft.emailBody};
   }
   const result=(await db.query('SELECT teyza.introduction_pilot_queue($1,$2,$3,$4::jsonb,$5,$6,$7) AS r',
       [hash(token),data.placeId,email,JSON.stringify(state.entry),draft.emailSubject,draft.emailBody,true])).rows[0]?.r;
   if(result?.status!==200||result?.result?.status!=='queued')throw fail(result?.status===403?403:result?.status===409?409:503,result?.error||'The existing mail queue did not accept this test.');
   return {state:'queued',reference:result.result.id,...channel};
 }
 return {remember,run};
}
module.exports={createRoute,...createRoute()};
