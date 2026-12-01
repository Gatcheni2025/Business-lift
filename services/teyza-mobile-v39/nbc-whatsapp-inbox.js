'use strict';
// First-party, explicitly allowlisted pilot for unregistered business prospects.
// Only call routeSignedPayload AFTER the existing Meta raw-body HMAC verifier.
// No marketing/template sender, credential sharing, or access to desktop chats.
const crypto=require('node:crypto'),D=require('./domain'),G=require('./acquisition-geography'),N=require('./nbc-management');
const {createDeliveryReceipts,receiptKey,deliveryPatch}=require('./whatsapp-delivery-receipts');
const NUMBER='27798261972',DAY=86400000;
const CONTROL='teyzaNbcControl/whatsappInbox',PROSPECTS='teyzaBusinessProspects',THREADS='teyzaNbcWhatsAppThreads',
 LINKS='teyzaNbcWhatsAppLinks',INVITES='teyzaNbcWhatsAppInvitations',CONTACTS='teyzaNbcWhatsAppContacts',OUTBOX='teyzaNbcWhatsAppOutbox';
const actions=new Set(['ops_acquisition_nbc_wa_list','ops_acquisition_nbc_wa_link','ops_acquisition_nbc_wa_thread','ops_acquisition_nbc_wa_reply']);
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const validPhone=s=>typeof s==='string'&&/^\+27\d{9}$/.test(s)&&s!=='+'+NUMBER;
const validProviderId=s=>typeof s==='string'&&/^wamid[.][A-Za-z0-9_.:=+/-]{1,500}$/.test(s);
const validNumberId=s=>typeof s==='string'&&/^\d{5,25}$/.test(s);
const full=a=>a.teyzaAdmin===true&&a.teyzaAcquisitionAdmin!==true&&a.teyzaSupportAgent!==true;
const validArray=(a,max)=>Array.isArray(a)&&a.length>=1&&a.length<=max&&new Set(a).size===a.length&&a.every(validId);
function configured(c){
 return c?.enabled===true&&c.centralNumber===NUMBER&&validNumberId(c.phoneNumberId)&&Number.isSafeInteger(c.enabledAt)&&c.enabledAt>0&&validArray(c.prospectIds,20)&&validArray(c.consultantUids,10);
}
function stopText(s){return /^\s*(?:STOP|UNSUBSCRIBE|OPT OUT)\s*$/i.test(s);}
function usable(p){return p&&!p.sellerUid&&validPhone(p.phone)&&p.optedOut!==true&&!['closed','not_interested'].includes(p.stage)&&p.response!=='declined'&&p.permissions?.whatsapp?.granted===true;}
function activeWindow(t,now){return Number.isSafeInteger(t?.lastInboundAt)&&t.lastInboundAt<=now&&now-t.lastInboundAt<DAY;}
function cleanReply(value){
 const body=D.text(value,'service reply',1000);
 if(body.length<2||/https?:\/\/|www\.|wa\.me\/|paystack\.com|teyza\.co\.za/i.test(body)||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(body))D.fail(422,'Send plain-text service assistance, without payment or external links.');
 return body;
}
function extract(payload,numberId){
 const out=[],statuses=[];
 if(payload?.object!=='whatsapp_business_account'||!validNumberId(numberId))return {out,statuses};
 for(const e of Array.isArray(payload.entry)?payload.entry.slice(0,50):[])
 for(const change of Array.isArray(e.changes)?e.changes.slice(0,50):[]){
  const v=change.value;
  if(change.field!=='messages'||v?.metadata?.phone_number_id!==numberId)continue;
  for(const m of Array.isArray(v.messages)?v.messages.slice(0,100):[]){
   if(!validProviderId(m?.id)||!/^[1-9]\d{7,14}$/.test(m.from||'')||!/^\d{1,13}$/.test(String(m.timestamp||'')))continue;
   const from='+'+m.from,at=Number(m.timestamp)*1000;
   if(!validPhone(from)||!Number.isSafeInteger(at))continue;
   const raw=m.type==='text'&&typeof m.text?.body==='string'?m.text.body.trim():null;
   if(raw===null||!raw||raw.length>1000)continue;
   const match=/^TEYZA NBC ([a-f0-9]{48})(?:\s+([\s\S]*))?$/i.exec(raw);
   // Do not retain the bearer reference in the conversation. Never treat a
   // malformed reference as chat content or fall back to a different business.
   if(!match&&/^TEYZA NBC\b/i.test(raw))continue;
   out.push({id:m.id,from,at,token:match?match[1].toLowerCase():null,body:match?(match[2]?.trim()||'I would like assistance from my Teyza consultant.'):raw});
  }
  for(const s of Array.isArray(v.statuses)?v.statuses.slice(0,100):[])if(validProviderId(s?.id))statuses.push(s);
 }
 return {out:out.slice(0,100),statuses:statuses.slice(0,200)};
}
function createNbcWhatsAppInbox({db,clock=Date.now,getAuthUser=async()=>null,getPhoneNumberId=()=>'',getToken=()=>'',getApiVersion=()=> 'v26.0',send=fetch}){
 const doc=p=>db.doc(p),read=async(p,tx)=>{const s=await(tx?tx.get(doc(p)):doc(p).get());return s.exists?s.data():null;};
 const nbc=N.createNbc({db,clock,getAuthUser}),receipts=createDeliveryReceipts({db,clock});
 const phoneKey=phone=>hash(phone);
 const threadPath=id=>THREADS+'/'+id;
 const msgPath=(id,mid)=>threadPath(id)+'/messages/'+mid;
 const actorUser=async uid=>{try{return await getAuthUser(uid);}catch(e){if(e.code==='auth/user-not-found')return null;throw e;}};
 async function assigned(c,p,tx){
  const uid=p?.assignedTo;
  if(!validId(uid)||!c.consultantUids.includes(uid))return null;
  const [profile,user]=await Promise.all([read('teyzaNbcConsultants/'+uid,tx),actorUser(uid)]);
  if(profile?.uid!==uid||profile.active!==true||!N.validProvinces(profile.provinces)||!profile.provinces.includes(G.projectedGeography(p).province)||
     user?.uid!==uid||user.disabled===true||user.emailVerified!==true||user.customClaims?.teyzaAcquisitionAdmin!==true||user.customClaims?.teyzaAdmin===true||user.customClaims?.teyzaSupportAgent===true)return null;
  return uid;
 }
 async function allowed(auth,c,p,tx){
  if(full(auth))return true;
  if(auth.teyzaAcquisitionAdmin!==true||!c.consultantUids.includes(auth.uid))return false;
  const scope=await nbc.scope(auth,tx);
  return Boolean(scope&&nbc.allowed(scope,p)&&await assigned(c,p,tx)===auth.uid);
 }
 async function suppressed(p,tx){
  const keys=[p.phone?'phone:'+hash(p.phone):null,p.email?'email:'+hash(p.email):null].filter(Boolean);
  const rows=await Promise.all(keys.map(k=>read('teyzaBusinessContactSuppression/'+k,tx)));
  return rows.some(Boolean);
 }
 async function uniqueProspect(id,p,tx){
  if(!validPhone(p?.phone))return false;
  // The pilot does not compete with the approved seller support router. Check
  // both canonical and historical local-format account numbers, plus opt-ins.
  const phone=p.phone,local='0'+phone.slice(3);
  const [prospects,registered,legacy,prefs]=await Promise.all([
   tx.get(db.collection(PROSPECTS).where('phone','==',phone).limit(2)),
   tx.get(db.collection('teyzaSellerAccounts').where('phone','==',phone).limit(1)),
   tx.get(db.collection('teyzaSellerAccounts').where('phone','==',local).limit(1)),
   tx.get(db.collection('teyzaWhatsAppPreferences').where('phone','==',phone).limit(1))]);
  return prospects.docs.length===1&&prospects.docs[0].id===id&&!registered.docs.length&&!legacy.docs.length&&!prefs.docs.length;
 }
 async function context(auth,id,tx,needsThread=true){
  const [c,p,t]=await Promise.all([read(CONTROL,tx),read(PROSPECTS+'/'+id,tx),read(threadPath(id),tx)]);
  if(!configured(c)||!c.prospectIds.includes(id))D.fail(403,'This business is not in the enabled WhatsApp pilot.');
  if(!p||!await allowed(auth,c,p,tx))D.fail(403,'This WhatsApp conversation is not allocated to you.');
  if(needsThread&&(!t||t.prospectId!==id||t.phoneHash!==phoneKey(p.phone||'')||t.phoneNumberId!==c.phoneNumberId))D.fail(404,'No matching WhatsApp conversation. Review the current contact details.');
  const owner=await assigned(c,p,tx);
  return {c,p,t,owner};
 }
 async function canReply(id,x,tx){
  return Boolean(x.t&&!x.t.optedOut&&!x.t.pendingJob&&!x.t.replyReviewRequired&&x.owner&&usable(x.p)&&activeWindow(x.t,clock())&&!await suppressed(x.p,tx)&&await uniqueProspect(id,x.p,tx));
 }
 async function execute(auth,action,data={}){
  if(!full(auth)&&auth.teyzaAcquisitionAdmin!==true)D.fail(403,'Consultant workspace required.');
  if(action==='ops_acquisition_nbc_wa_list'){
   const cfg=await read(CONTROL);
   if(!configured(cfg)||!full(auth)&&!cfg.consultantUids.includes(auth.uid))return {enabled:false,items:[],handoffIds:[]};
   const rows=await Promise.all(cfg.prospectIds.map(id=>db.runTransaction(async tx=>{
    const [c,p,t]=await Promise.all([read(CONTROL,tx),read(PROSPECTS+'/'+id,tx),read(threadPath(id),tx)]);
    if(!configured(c)||!c.prospectIds.includes(id)||!p||!await allowed(auth,c,p,tx))return null;
    const owner=await assigned(c,p,tx);
    return {id,canHandoff:Boolean(owner&&usable(p)),item:t&&t.prospectId===id&&t.phoneHash===phoneKey(p.phone||'')&&t.phoneNumberId===c.phoneNumberId?
     {id,title:String(p.name||'Business').slice(0,120),province:G.projectedGeography(p).province,assignedTo:owner||null,status:t.optedOut?'opted_out':t.status,unread:t.unread||0,updatedAt:t.updatedAt,lastInboundAt:t.lastInboundAt}:null};
   },{readOnly:true})));
   const visible=rows.filter(Boolean);
   return {enabled:true,items:visible.map(v=>v.item).filter(Boolean).sort((a,b)=>Number(b.status==='open')-Number(a.status==='open')||b.updatedAt-a.updatedAt),handoffIds:visible.filter(v=>v.canHandoff).map(v=>v.id)};
  }
  const id=D.id(data.id);
  if(action==='ops_acquisition_nbc_wa_link'){
   if(data.confirmed!==true)D.fail(422,'Confirm permitted WhatsApp contact and the correct business.');
   const token=crypto.randomBytes(24).toString('hex'),key=hash(token);
   return db.runTransaction(async tx=>{
    const x=await context(auth,id,tx,false),{p,c,t,owner}=x;
    if(p.revision!==data.revision)D.fail(409,'Refresh this business first.');
    if(!owner||!usable(p)||await suppressed(p,tx)||!await uniqueProspect(id,p,tx))D.fail(409,'A unique, consenting, unregistered business and an eligible NBC are required.');
    const contact=await read(CONTACTS+'/'+phoneKey(p.phone),tx);
    if(contact&&contact.prospectId!==id)D.fail(409,'This phone already has a different conversation. Ask Admin to review.');
    if(t)D.fail(409,'This business already has a WhatsApp conversation. Open its inbox instead.');
    const now=clock(),expiresAt=now+7*DAY;
    tx.set(doc(LINKS+'/'+key),{prospectId:id,phoneHash:phoneKey(p.phone),phoneNumberId:c.phoneNumberId,issuedAt:now,expiresAt,issuedBy:auth.uid});
    tx.set(doc(INVITES+'/'+id),{activeHash:key,expiresAt,issuedAt:now,issuedBy:auth.uid});
    return {url:'https://wa.me/'+NUMBER+'?text='+encodeURIComponent('TEYZA NBC '+token),expiresAt};
   });
  }
  if(action==='ops_acquisition_nbc_wa_thread'){
   return db.runTransaction(async tx=>{
    const x=await context(auth,id,tx),{p,t,owner}=x;
    const rows=(await tx.get(db.collection(threadPath(id)+'/messages').orderBy('receivedAt','desc').limit(60))).docs;
    const messages=await Promise.all(rows.map(async row=>{
     const v=row.data(),key=v.providerId?receiptKey(t.phoneNumberId,v.providerId):null;
     const receipt=key?await read('teyzaWhatsAppDeliveryState/'+key,tx):null;
     const delivery=deliveryPatch(v,receipt);
     return {id:row.id,direction:v.direction,body:v.body,at:v.receivedAt,actorUid:v.actorUid||null,status:v.status||null,deliveryStatus:delivery.deliveryStatus||v.deliveryStatus||null};
    }));
    const replyAllowed=await canReply(id,x,tx);
    return {id,title:String(p.name||'Business').slice(0,120),province:G.projectedGeography(p).province,assignedTo:owner||null,status:t.optedOut?'opted_out':t.status,revision:t.revision,replyReviewRequired:t.replyReviewRequired===true,windowExpiresAt:t.lastInboundAt+DAY,canReply:replyAllowed,messages:messages.reverse()};
   },{readOnly:true});
  }
  if(action==='ops_acquisition_nbc_wa_reply'){
   if(data.confirmed!==true)D.fail(422,'Confirm sending this service reply.');
   const body=cleanReply(data.message),request=D.id(data.requestId),jobId=hash(JSON.stringify([id,request])),jobRef=doc(OUTBOX+'/'+jobId);
   return db.runTransaction(async tx=>{
    const x=await context(auth,id,tx),old=await read(jobRef.path,tx);
    if(old){
     if(old.actorUid!==auth.uid||old.prospectId!==id||old.bodyHash!==hash(body))D.fail(409,'This message reference is already used.');
     return {queued:old.status==='queued',status:old.status};
    }
    if(x.t.revision!==data.revision)D.fail(409,'A newer message or assignment may exist. Refresh the conversation.');
    if(!await canReply(id,x,tx))D.fail(409,'The service window is closed, the business is unavailable, or a reply is already pending.');
    const now=clock(),mid='out_'+jobId;
    tx.set(doc(msgPath(id,mid)),{direction:'outbound',body,actorUid:auth.uid,receivedAt:now,status:'queued'});
    tx.set(jobRef,{prospectId:id,messageId:mid,actorUid:auth.uid,actorRole:full(auth)?'admin':'acquisition',bodyHash:hash(body),phoneHash:x.t.phoneHash,phoneNumberId:x.c.phoneNumberId,requestedAt:now,inboundAt:x.t.lastInboundAt,inboundRevision:x.t.revision,status:'queued'});
    tx.update(doc(threadPath(id)),{pendingJob:jobId,status:'reply_queued',updatedAt:now,revision:x.t.revision+1});
    return {queued:true,status:'queued'};
   });
  }
  D.fail(404,'Unknown WhatsApp inbox action.');
 }
 async function receive(event,numberId){
  return db.runTransaction(async tx=>{
   const c=await read(CONTROL,tx),now=clock();
   if(!configured(c)||c.phoneNumberId!==numberId||numberId!==getPhoneNumberId()||event.at<Math.floor(c.enabledAt/1000)*1000||event.at>now+300000||event.at<now-7*DAY)return;
   const phoneHash=phoneKey(event.from),mapping=await read(CONTACTS+'/'+phoneHash,tx);
   const key=event.token?hash(event.token):null,link=key?await read(LINKS+'/'+key,tx):null;
   if(key&&(!link||link.phoneHash!==phoneHash||link.phoneNumberId!==numberId||link.expiresAt<=now||event.at<link.issuedAt-1000))return;
   const id=key?link.prospectId:mapping?.prospectId;
   if(!validId(id)||!c.prospectIds.includes(id)||mapping&&mapping.prospectId!==id)return;
   const [p,t,invite,old]=await Promise.all([read(PROSPECTS+'/'+id,tx),read(threadPath(id),tx),key?read(INVITES+'/'+id,tx):null,read(msgPath(id,'in_'+hash(event.id)),tx)]);
   if(old||!p||p.phone!==event.from||p.sellerUid||t&&(t.prospectId!==id||t.phoneHash!==phoneHash||t.phoneNumberId!==numberId))return;
   if(key&&(invite?.activeHash!==key||t))return;
   if(!key&&(!mapping||!t))return;
   if(!await uniqueProspect(id,p,tx))return;
   const stop=stopText(event.body);
   if(!stop&&(!usable(p)||t?.optedOut||await suppressed(p,tx)))return;
   const owner=await assigned(c,p,tx),at=Math.min(event.at,now),receivedAt=now,revision=(t?.revision||0)+1;
   const previousInbound=t?.lastInboundAt||0;
   // One durable message ID per Meta message, even if the webhook is redelivered.
   tx.set(doc(msgPath(id,'in_'+hash(event.id))),{direction:'inbound',body:stop?'STOP':event.body,receivedAt,providerTimestamp:at,status:'received'});
   if(!mapping)tx.set(doc(CONTACTS+'/'+phoneHash),{prospectId:id,phoneNumberId:numberId,createdAt:now});
   tx.set(doc(threadPath(id)),{prospectId:id,phoneHash,phoneNumberId:numberId,createdAt:t?.createdAt||now,updatedAt:now,lastInboundAt:Math.max(at,previousInbound),
    optedOut:stop||t?.optedOut===true,status:stop?'opted_out':'open',unread:(t?.unread||0)+1,pendingJob:t?.pendingJob||null,replyReviewRequired:t?.replyReviewRequired===true,revision});
   if(!Number.isSafeInteger(p.revision))D.fail(409,'Business record requires review.');
   if(stop){
    tx.update(doc(PROSPECTS+'/'+id),{optedOut:true,permissions:{},stage:'not_interested',nextFollowUpAt:null,updatedAt:now,lastActivityAt:now,lastActivityBy:'system_nbc_whatsapp',revision:p.revision+1});
    for(const k of [p.phone?'phone:'+hash(p.phone):null,p.email?'email:'+hash(p.email):null].filter(Boolean))tx.set(doc('teyzaBusinessContactSuppression/'+k),{recordedAt:now,recordedBy:'system_nbc_whatsapp'});
   }else{
    tx.update(doc(PROSPECTS+'/'+id),{response:p.response||'needs_help',responseRecordedAt:now,updatedAt:now,lastActivityAt:now,lastActivityBy:'system_nbc_whatsapp',revision:p.revision+1});
    if(owner)N.recordActivity(db,tx,{uid:owner,id,eventId:hash(event.id),type:'nbc_whatsapp_inbound',at:now});
   }
   tx.set(doc(PROSPECTS+'/'+id+'/events/wa_'+hash(event.id)),{type:stop?'opt_out':'whatsapp_inbound',actorUid:'system_nbc_whatsapp',channel:'whatsapp',source:'signed_meta_nbc_inbox',createdAt:now});
  });
 }
 async function routeSignedPayload(payload){
  const c=await read(CONTROL),numberId=getPhoneNumberId();
  if(!configured(c)||numberId!==c.phoneNumberId)return;
  const {out,statuses}=extract(payload,numberId);
  for(const s of statuses)await receipts.record(numberId,s);
  for(const e of out)await receive(e,numberId);
 }
 async function process(jobId){
  if(!validId(jobId))return;
  const jobRef=doc(OUTBOX+'/'+jobId);
  const claim=await db.runTransaction(async tx=>{
   const j=await read(jobRef.path,tx);
   if(!j||j.status!=='queued'||!validId(j.prospectId)||!validId(j.messageId)||!validId(j.actorUid))return null;
   const id=j.prospectId,threadRef=doc(threadPath(id)),messageRef=doc(msgPath(id,j.messageId));
   const [c,p,t,m,user]=await Promise.all([read(CONTROL,tx),read(PROSPECTS+'/'+id,tx),read(threadRef.path,tx),read(messageRef.path,tx),actorUser(j.actorUid)]);
   const owner=configured(c)&&p?await assigned(c,p,tx):null,claims=user?.customClaims||{};
   const authorized=user?.uid===j.actorUid&&user.disabled!==true&&user.emailVerified===true&&
    (j.actorRole==='admin'?claims.teyzaAdmin===true&&claims.teyzaAcquisitionAdmin!==true&&claims.teyzaSupportAgent!==true:j.actorRole==='acquisition'&&owner===j.actorUid);
   const token=getToken(),numberId=getPhoneNumberId(),version=getApiVersion(),now=clock();
   const eligible=Boolean(configured(c)&&c.prospectIds.includes(id)&&numberId===c.phoneNumberId&&numberId===j.phoneNumberId&&validNumberId(numberId)&&
    typeof token==='string'&&token.length>=20&&/^v\d+\.\d+$/.test(version)&&authorized&&owner&&usable(p)&&t&&!t.optedOut&&!t.replyReviewRequired&&t.pendingJob===jobId&&
    t.phoneNumberId===numberId&&t.phoneHash===j.phoneHash&&phoneKey(p.phone)===j.phoneHash&&m?.status==='queued'&&typeof m.body==='string'&&hash(m.body)===j.bodyHash&&
    activeWindow(t,now)&&now-j.requestedAt<=15*60000&&!await suppressed(p,tx)&&await uniqueProspect(id,p,tx));
   if(!eligible){
    tx.update(jobRef,{status:'cancelled',updatedAt:now,reason:'eligibility_or_configuration_changed'});
    if(m?.status==='queued')tx.update(messageRef,{status:'cancelled'});
    if(t?.pendingJob===jobId)tx.update(threadRef,{pendingJob:null,status:t.optedOut?'opted_out':'open',updatedAt:now,revision:t.revision+1});
    return null;
   }
   tx.update(jobRef,{status:'sending',attemptedAt:now});
   tx.update(messageRef,{status:'sending'});
   return {j,body:m.body,recipient:p.phone.slice(1),token,numberId,version};
  });
  if(!claim)return;
  let providerId=null,status='review_required';
  try{
   const response=await send('https://graph.facebook.com/'+claim.version+'/'+claim.numberId+'/messages',{
    method:'POST',headers:{Authorization:'Bearer '+claim.token,'Content-Type':'application/json'},
    body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:claim.recipient,type:'text',text:{preview_url:false,body:claim.body}}),
    signal:AbortSignal.timeout(10000)});
   const result=await response.json().catch(()=>null),pid=result?.messages?.[0]?.id;
   if(response.ok&&validProviderId(pid)){providerId=pid;status='accepted';}
  }catch{/* Network uncertainty is not a reason to resend. */}
  await db.runTransaction(async tx=>{
   const j=await read(jobRef.path,tx);
   if(!j||j.status!=='sending')return;
   const id=j.prospectId,threadRef=doc(threadPath(id)),messageRef=doc(msgPath(id,j.messageId));
   const [t,m]=await Promise.all([read(threadRef.path,tx),read(messageRef.path,tx)]);
   const key=providerId?receiptKey(j.phoneNumberId,providerId):null,receipt=key?await read('teyzaWhatsAppDeliveryState/'+key,tx):null;
   const at=clock(),patch={status,updatedAt:at,...(providerId?{providerId,acceptedAt:at,...deliveryPatch(m,receipt)}:{})};
   tx.update(jobRef,patch);
   if(m)tx.update(messageRef,patch);
   if(t?.pendingJob===jobId){
    const fresh=t.revision===j.inboundRevision+1;
    tx.update(threadRef,{pendingJob:null,replyReviewRequired:status==='review_required',status:t.optedOut?'opted_out':status==='review_required'?'review_required':status==='accepted'&&fresh?'waiting_for_owner':'open',
     unread:status==='accepted'&&fresh?0:t.unread||0,updatedAt:at,revision:t.revision+1});
   }
   if(providerId)N.recordActivity(db,tx,{uid:j.actorUid,id,eventId:jobId,type:'message_accepted',details:{channel:'whatsapp',providerId,acceptedAt:at},at});
  });
 }
 return {execute,routeSignedPayload,process};
}
module.exports={actions,createNbcWhatsAppInbox,configured,extract,activeWindow,NUMBER};
