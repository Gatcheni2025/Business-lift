'use strict';
// Reuse only a selection that the existing directory/contact route has authorized.
// Cache contains search coordinates/filters, never contact credentials or session tokens.
const {createHash}=require('node:crypto');
const {teyzaFirstIntroduction}=require('./first-introduction-email.js');
const {teyzaRequestedIntroduction}=require('./requested-introduction-email.js');
const {teyzaBusinessIntroduction}=require('./business-introduction-email.js');
const fail=(status,message)=>Object.assign(new Error(message),{status});
const place=/^ovt_[a-f0-9]{64}$/;
const address=/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+\.[a-z]{2,63}$/i;
const hash=t=>createHash('sha256').update(t).digest();
const normalized=v=>String(v??'').trim().toLowerCase();
const officialSender='support@teyza.co.za';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const internalAddress=v=>typeof v==='string'&&v.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_~{}|-]+@teyza\.co\.za$/.test(v);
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
   // Internal diagnostics are independent of directory contact selection.
   // The gateway and database both enforce full-admin authorization.
   if(['zoho_test_access','zoho_test_send','zoho_test_status'].includes(data?.action)){
     requireAdmin(id);
     if(!same(await auth.session(token),id))throw fail(403,'Session changed.');
     const allowed=(await db.query('SELECT teyza.zoho_dashboard_test_access($1) AS r',[hash(token)])).rows[0]?.r;
     if(allowed!==true)throw fail(403,'Full Administrator access required for internal tests.');
     if(data.action==='zoho_test_access')return {allowed:true};
     if(data.action==='zoho_test_status'){
       if(typeof data.reference!=='string'||!uuid.test(data.reference))throw fail(400,'Invalid test reference.');
       const result=(await db.query('SELECT teyza.zoho_dashboard_test_status($1,$2) AS r',[hash(token),data.reference])).rows[0]?.r;
       if(!result?.state||result.state==='unavailable')throw fail(403,'Test record unavailable.');
       return result;
     }
     const recipient=normalized(data.recipient);
     if(!internalAddress(recipient))throw fail(400,'Choose an internal @teyza.co.za test mailbox.');
     if(Object.keys(data).some(k=>!['action','recipient'].includes(k)))throw fail(400,'Internal tests use a fixed diagnostic message.');
     const result=(await db.query('SELECT teyza.zoho_dashboard_test_queue($1,$2) AS r',[hash(token),recipient])).rows[0]?.r;
     if(result?.status!==200||result?.state!=='queued')throw fail(result?.status===409?409:403,result?.error||'Internal test could not be queued.');
     return {state:'queued',reference:result.reference};
   }
   if(!data||!place.test(data.placeId)||typeof data.recipient!=='string')
     throw fail(400,'Select the business email first.');
   const email=normalized(data.recipient);
   if(email.length>254||!address.test(email))throw fail(400,'Email missing or invalid.');
   if(!['status','send_requested','send_zoho','send_requested_offer','send_permitted_offer','mark_sent'].includes(data.action))throw fail(403,'Unknown correspondence operation.');
   const isStatus=data.action==='status',isManual=data.action==='mark_sent',isOneClick=data.action==='send_permitted_offer',isOffer=data.action==='send_requested_offer'||isOneClick;
   // Sender is fixed; a staff attestation only records an already-sent message, never changes provider settings.
   if(['from','fromAddress','replyTo','reply_to','replyToAddress','senderAddress'].some(k=>Object.hasOwn(data,k))||(!isManual&&Object.hasOwn(data,'sender')))throw fail(400,'The official sender and reply address cannot be overridden.');
   if(isManual&&data.sender!==officialSender)throw fail(403,'Confirm the actual email was sent from '+officialSender+'.');
   if(data.externalRecipient!==undefined&&(!isManual||data.externalRecipient!==true))throw fail(400,'External recipient is only available for actual sent-email recording.');
   if(data.body!==undefined||data.evidence!==undefined||(!isManual&&data.subject!==undefined))throw fail(400,'Unexpected correspondence payload.');
   if(isManual&&(data.attested!==true||typeof data.subject!=='string'||data.subject.trim().length===0||data.subject.length>300||/[\x00-\x1f\x7f]/.test(data.subject)||data.requestReference!==undefined))throw fail(403,'Confirm the exact email was sent from the support mailbox.');
   if(isOneClick&&(Object.hasOwn(data,'attested')||Object.hasOwn(data,'requestReference')))throw fail(400,'One-click sending uses only the verified permission on record.');
   if(!isStatus&&!isManual&&!isOneClick&&(data.attested!==true||typeof data.requestReference!=='string'||data.requestReference.trim().length<8||data.requestReference.length>160||/[\x00-\x1f\x7f]/.test(data.requestReference)))throw fail(403,'Record where and when the business actually asked for this email.');
   if(email==='support@teyza.co.za')throw fail(400,'Choose the business recipient, not the sender mailbox.');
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
   // Recheck the authenticated selection immediately before any acquisition operation.
   const registration=(await db.query('SELECT teyza.acquisition_view_status_v1($1,$2::jsonb) AS r',[hash(token),JSON.stringify([{placeId:data.placeId,province:state.entry.province}])])).rows[0]?.r?.[data.placeId]?.registrationStatus;
   if(!['unregistered','registered','onboarded'].includes(registration))throw fail(503,'Registration status unavailable.');
   if(registration!=='unregistered'&&!isManual)throw fail(409,'Registered / Onboarded. Acquisition email closed. Use business account support for service correspondence.');
   const directoryEmail=normalized(contact?.contacts?.email);
   const directoryValid=directoryEmail.length<=254&&address.test(directoryEmail)&&directoryEmail!==officialSender;
   if(data.externalRecipient===true){
     if(directoryValid)throw fail(400,'Use the verified directory recipient for this business.');
   }else if(email!==directoryEmail||!directoryValid)throw fail(400,'The directory email has changed. Reopen the contact.');
   const channel={sender:officialSender,replyTo:officialSender,zohoCorrespondence:true};
   const c=contact?.contacts||{};
   // Only an explicit WhatsApp-specific field is authoritative for presence.
   const wa=c.whatsappNumber??c.whatsapp;
   if(typeof wa==='string')channel.whatsappNumber=wa;
   else if(c.whatsappNumber===null||c.whatsapp===null||c.whatsappNumber===''||c.whatsapp==='')channel.whatsappNumber=null;
   if(channel.whatsappNumber&&c.whatsappVerified===true)channel.whatsappVerified=true;
   const draft=teyzaRequestedIntroduction(state),preview=teyzaFirstIntroduction(state);
   if(isStatus){
     const result=(await db.query('SELECT teyza.business_mail_state($1,$2,$3) AS r',[hash(token),data.placeId,email])).rows[0]?.r;
     if(!['ready','recorded','locked','blocked','accepted','attempting','queued','unconfirmed','unavailable','confirmed_sent','pilot_admin','pilot_only','assignment_required','manual_review'].includes(result?.state))
       throw fail(503,'Email status unavailable.');
     // The voucher copy is a separate marketing draft, never the direct-mail body.
     // Existing verified exact-address permission and existing locks must both allow it.
     let copyDraft=preview,previewKind='permission_request';
     if(result.state==='ready'){
       const eligibility=(await db.query('SELECT teyza.voucher_campaign_state($1,$2,$3) AS r',[hash(token),data.placeId,email])).rows[0]?.r;
       if(eligibility?.state==='ready'){
         copyDraft=teyzaBusinessIntroduction(state);previewKind='welcome_offer';
       }
     }
     const manual=(await db.query('SELECT teyza.mailbox_correspondence_state($1,$2,$3) AS r',[hash(token),data.placeId,email])).rows[0]?.r;
     const manualRecordState=manual?.state==='ready'?'ready':manual?.state==='recorded'?'recorded':'locked';
     return {...result,...channel,manualRecordState,oneClickOffer:result.state==='ready'&&previewKind==='welcome_offer',subject:draft.emailSubject,body:draft.emailBody,previewSubject:copyDraft.emailSubject,previewBody:copyDraft.emailBody,previewKind};
   }
   if(isManual){
     // Existing ledger acquires the same place/recipient locks as the sending
     // queue, preserves previous attempts and opt-outs, and never sends mail.
     const result=(await db.query('SELECT teyza.mailbox_correspondence_record($1,$2,$3,$4::jsonb,$5,$6) AS r',
       [hash(token),data.placeId,email,JSON.stringify(state.entry),data.subject.trim(),true])).rows[0]?.r;
     if(result?.status!==200||result?.state!=='recorded')throw fail([403,409].includes(result?.status)?result.status:503,result?.error||'The actual sent-email record could not be saved.');
     return {state:'manual_review',...channel};
   }
   // One-click offers use a separate, stored-permission audit in SQL; the
   // original requested-reply route still requires a genuine individual request.
   // Neither action creates or infers consent. Exact-address eligibility is
   // rechecked by the queue and again by the existing worker.
   let message=draft;
   if(isOffer){
     const eligibility=(await db.query('SELECT teyza.voucher_campaign_state($1,$2,$3) AS r',[hash(token),data.placeId,email])).rows[0]?.r;
     if(eligibility?.state!=='ready')throw fail(403,'Verified permission for this exact email address is required before sending the requested listing offer.');
     message=teyzaBusinessIntroduction(state);
   }
   const params=[hash(token),data.placeId,email,JSON.stringify(state.entry),message.emailSubject,message.emailBody];
   const result=(await db.query(isOffer?'SELECT teyza.business_mail_offer_queue($1,$2,$3,$4::jsonb,$5,$6) AS r':'SELECT teyza.business_mail_queue($1,$2,$3,$4::jsonb,$5,$6,$7,$8) AS r',
       isOffer?params:[...params,data.requestReference.trim(),true])).rows[0]?.r;
   if(result?.status!==200||result?.result?.status!=='queued')throw fail(result?.status===403?403:result?.status===409?409:503,result?.error||'The existing mail queue did not accept this correspondence.');
   return {state:'queued',reference:result.result.id,...channel};
 }
 return {remember,run};
}
module.exports={createRoute,...createRoute()};
