'use strict';
// First-party, explicitly allowlisted pilot for unregistered business prospects.
// Only call routeSignedPayload AFTER the existing Meta raw-body HMAC verifier.
// Separate, disabled-by-default marketing template pilot; no credential sharing or access to desktop chats.
const crypto=require('node:crypto'),D=require('./domain'),G=require('./acquisition-geography'),N=require('./nbc-management');
const {createDeliveryReceipts,receiptKey,deliveryPatch}=require('./whatsapp-delivery-receipts');
const R=require('./acquisition-report');
const NUMBER='27798261972',DAY=86400000;
const CONTROL='teyzaNbcControl/whatsappInbox',PROSPECTS='teyzaBusinessProspects',THREADS='teyzaNbcWhatsAppThreads',
 LINKS='teyzaNbcWhatsAppLinks',INVITES='teyzaNbcWhatsAppInvitations',CONTACTS='teyzaNbcWhatsAppContacts',OUTBOX='teyzaNbcWhatsAppOutbox';
const actions=new Set(['ops_acquisition_nbc_wa_list','ops_acquisition_nbc_wa_link','ops_acquisition_nbc_wa_thread','ops_acquisition_nbc_wa_reply','ops_acquisition_nbc_wa_intro_consent','ops_acquisition_nbc_wa_intro_preview','ops_acquisition_nbc_wa_intro_send']);
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const validPhone=s=>typeof s==='string'&&/^\+27\d{9}$/.test(s)&&s!=='+'+NUMBER;
const validProviderId=s=>typeof s==='string'&&/^wamid[.][A-Za-z0-9_.:=+/-]{1,500}$/.test(s);
const validNumberId=s=>typeof s==='string'&&/^\d{5,25}$/.test(s);
const Pilot=require('./nbc-pilot-access');
const full=a=>a.teyzaAdmin===true&&a.teyzaAcquisitionAdmin!==true&&a.teyzaSupportAgent!==true&&a.teyzaNbcOnboarding!==true;
const validArray=(a,max)=>Array.isArray(a)&&a.length>=1&&a.length<=max&&new Set(a).size===a.length&&a.every(validId);
function configured(c){
 return c?.enabled===true&&c.centralNumber===NUMBER&&validNumberId(c.phoneNumberId)&&Number.isSafeInteger(c.enabledAt)&&c.enabledAt>0&&validArray(c.prospectIds,20)&&validArray(c.consultantUids,Pilot.MAX_TEAM);
}
const INTRO_NAME='teyza_nbc_introduction_v1';
const INTRO_BODY='Welcome to Teyza! We help South African local businesses become easier to discover. Joining and verification are free. Explore advertising and eligible selling opportunities once approved. Would you like help registering your business? Visit https://teyza.co.za. Reply STOP to opt out.';
const INTRO_BUTTONS=['Help me register','Stop messages'];
const INTRO_PAYLOADS=['teyza_nbc_intro_help_v1','teyza_nbc_intro_stop_v1'];
const INTRO_RECIPIENTS='teyzaBusinessIntroductionRecipients';
const INTRO_BUDGET='teyzaNbcIntroductionBudget';
function introConfigured(c,now){
 const v=c?.introduction;
 return configured(c)&&c.consultantUids.length<=4&&v?.enabled===true&&v.templateName===INTRO_NAME&&v.language==='en'&&
  v.approvalStatus==='APPROVED'&&v.category==='MARKETING'&&v.headerFormat==='IMAGE'&&v.body===INTRO_BODY&&
  JSON.stringify(v.buttons)===JSON.stringify(INTRO_BUTTONS)&&Number.isSafeInteger(v.reviewedAt)&&v.reviewedAt>0&&v.reviewedAt<=now&&now-v.reviewedAt<7*DAY&&
  Number.isSafeInteger(v.dailyLimit)&&v.dailyLimit>=1&&v.dailyLimit<=4&&
  Number.isSafeInteger(v.estimatedUnitCents)&&v.estimatedUnitCents>0&&
  Number.isSafeInteger(v.dailyBudgetCents)&&v.dailyBudgetCents>=v.estimatedUnitCents&&v.dailyBudgetCents<=100000;
}
function introductionDraft(c,p,now){
 if(!introConfigured(c,now)||!R.categories.includes(p?.category))return null;
 const v=c.introduction,m=v.media?.[p.category],artworkId='teyza-benefits-'+p.category+'-v1.png';
 if(!m||m.artworkId!==artworkId||!validNumberId(m.mediaId)||!/^([a-f0-9]{64})$/.test(m.sha256||'')||!Number.isSafeInteger(m.verifiedAt)||m.verifiedAt<=0||m.verifiedAt>now||now-m.verifiedAt>=7*DAY||
  !Number.isSafeInteger(m.expiresAt)||m.expiresAt<=now||m.expiresAt>m.verifiedAt+30*DAY)return null;
 return {name:INTRO_NAME,language:'en',body:INTRO_BODY,artworkId,mediaId:m.mediaId,sha256:m.sha256,recipient:p.phone,estimatedUnitCents:v.estimatedUnitCents,reviewedAt:v.reviewedAt,mediaVerifiedAt:m.verifiedAt};
}
function stopText(s){return /^\s*(?:STOP|UNSUBSCRIBE|OPT OUT)\s*$/i.test(s);}
function usable(p){return p&&!p.sellerUid&&validPhone(p.phone)&&p.optedOut!==true&&!['closed','not_interested'].includes(p.stage)&&p.response!=='declined'&&p.permissions?.whatsapp?.granted===true;}
function handoffAllowed(p){const consent=p?.centralHandoffConsent;return !p?.manualWhatsApp?.introduction?.sentAt||Boolean(consent?.granted===true&&validPhone(p.phone)&&consent.phoneHash===hash(p.phone)&&['interested','needs_help'].includes(p.response));}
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
   const buttonPayload=m.type==='button'?m.button?.payload:m.type==='interactive'&&m.interactive?.type==='button_reply'?m.interactive.button_reply?.id:null;
   const introButton=INTRO_PAYLOADS.includes(buttonPayload);
   const raw=introButton?(buttonPayload===INTRO_PAYLOADS[1]?'STOP':'I would like help registering my business.'):m.type==='text'&&typeof m.text?.body==='string'?m.text.body.trim():null;
   if(raw===null||!raw||raw.length>1000)continue;
   const match=/^TEYZA NBC ([a-f0-9]{48})(?:\s+([\s\S]*))?$/i.exec(raw);
   // Do not retain the bearer reference in the conversation. Never treat a
   // malformed reference as chat content or fall back to a different business.
   if(!match&&/^TEYZA NBC\b/i.test(raw))continue;
   out.push({id:m.id,from,at,introButton,token:match?match[1].toLowerCase():null,body:match?(match[2]?.trim()||'I would like assistance from my Teyza consultant.'):raw});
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
     user?.uid!==uid||!await Pilot.staffEligible(db,user,profile,tx)||Pilot.onboarding(user.customClaims)&&!Pilot.locationReviewed(p,G.projectedGeography(p).province))return null;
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
 async function priorIntroduction(p,id,tx,now){
  const history=await R.history(p,async()=>{const rows=await R.allRows(()=>db.collection(PROSPECTS+'/'+id+'/events').where('type','in',['contact','email_sent','message_accepted']),q=>tx.get(q));return rows.map(v=>v.data());},now);
  return R.priorOutreach({...p,...history})||Boolean(p.manualWhatsApp?.introduction?.sentAt||p.lastWhatsAppContactAt);
 }
 function validConsent(p,now){
  const m=p.metaIntroductionConsent;
  return Boolean(m?.granted===true&&m.phoneHash===phoneKey(p.phone)&&m.sender===NUMBER&&m.purpose==='once_off_marketing_introduction'&&Number.isSafeInteger(m.recordedAt)&&m.recordedAt>0&&m.recordedAt<=now&&now-m.recordedAt<30*DAY);
 }
 function consentHash(p,draft){return hash(JSON.stringify([draft,p.metaIntroductionConsent?.recordedAt,p.metaIntroductionConsent?.actorUid]));}
 function budgetState(row,now,c,uid){
  const v=c.introduction,used=row?.reservedCount??0,cents=row?.reservedEstimatedCents??0,byActor=row?.byActor??{};
  if(!Number.isSafeInteger(used)||used<0||!Number.isSafeInteger(cents)||cents<0||!byActor||typeof byActor!=='object'||Array.isArray(byActor))D.fail(503,'Introduction budget requires review.');
  const own=Object.hasOwn(byActor,uid)?byActor[uid]:0;
  if(!Number.isSafeInteger(own)||own<0)D.fail(503,'Introduction budget requires review.');
  return {date:N.day(now),reservedCount:used,reservedEstimatedCents:cents,remainingCount:Math.max(0,v.dailyLimit-used),remainingEstimatedCents:Math.max(0,v.dailyBudgetCents-cents),own,byActor,
   canReserve:used<v.dailyLimit&&own<1&&cents+v.estimatedUnitCents<=v.dailyBudgetCents};
 }
 async function introductionContext(auth,id,tx){
  const x=await context(auth,id,tx,false),{c,p,t,owner}=x,now=clock();
  if(full(auth)||owner!==auth.uid)D.fail(403,'The assigned consultant must prepare and send the introduction from their own account.');
  if(!introConfigured(c,now))D.fail(409,'The approved marketing template pilot is disabled or requires review.');
  if(t||!usable(p)||await suppressed(p,tx)||!await uniqueProspect(id,p,tx)||await priorIntroduction(p,id,tx,now))D.fail(409,'A new, consenting, unregistered business with no prior introduction or conversation is required.');
  const key=phoneKey(p.phone),[contact,reservation]=await Promise.all([read(CONTACTS+'/'+key,tx),read(INTRO_RECIPIENTS+'/'+key,tx)]);
  if(contact||reservation)D.fail(409,'A conversation or introduction already exists for this number. Ask Admin to review.');
  const draft=introductionDraft(c,p,now);
  if(!draft)D.fail(409,'Approved category image or template review is missing or expired.');
  return {...x,draft,now,key};
 }
 async function execute(auth,action,data={}){
  if(!full(auth)&&auth.teyzaAcquisitionAdmin!==true)D.fail(403,'Consultant workspace required.');
  if(Pilot.adapted(auth)&&['ops_acquisition_nbc_wa_intro_consent','ops_acquisition_nbc_wa_intro_preview','ops_acquisition_nbc_wa_intro_send'].includes(action))D.fail(403,'Central marketing introductions are disabled for NBC employee accounts.');
  if(action==='ops_acquisition_nbc_wa_list'){
   const cfg=await read(CONTROL);
   if(!configured(cfg)||!full(auth)&&!cfg.consultantUids.includes(auth.uid))return {enabled:false,items:[],handoffIds:[]};
   const rows=await Promise.all(cfg.prospectIds.map(id=>db.runTransaction(async tx=>{
    const [c,p,t]=await Promise.all([read(CONTROL,tx),read(PROSPECTS+'/'+id,tx),read(threadPath(id),tx)]);
    if(!configured(c)||!c.prospectIds.includes(id)||!p||!await allowed(auth,c,p,tx))return null;
    const owner=await assigned(c,p,tx);
    return {id,canHandoff:Boolean(owner&&usable(p)&&handoffAllowed(p)&&p.manualIntroductionReservation?.status!=='reserved'),canIntroduce:Boolean(!full(auth)&&owner===auth.uid&&!t&&usable(p)&&introConfigured(c,clock())&&introductionDraft(c,p,clock())&&!R.priorOutreach(p)&&!p.manualWhatsApp?.introduction?.sentAt),item:t&&t.prospectId===id&&t.phoneHash===phoneKey(p.phone||'')&&t.phoneNumberId===c.phoneNumberId?
     {id,title:String(p.name||'Business').slice(0,120),province:G.projectedGeography(p).province,assignedTo:owner||null,status:t.optedOut?'opted_out':t.status,unread:t.unread||0,updatedAt:t.updatedAt,lastInboundAt:t.lastInboundAt}:null};
   },{readOnly:true})));
   const visible=rows.filter(Boolean);
   const now=clock(),introductionEnabled=introConfigured(cfg,now);
   let introductionBudget=null;
   if(full(auth)&&introductionEnabled){const b=budgetState(await read(INTRO_BUDGET+'/'+N.day(now)),now,cfg,auth.uid);introductionBudget={date:b.date,reservedCount:b.reservedCount,reservedEstimatedCents:b.reservedEstimatedCents,remainingCount:b.remainingCount,remainingEstimatedCents:b.remainingEstimatedCents,dailyLimit:cfg.introduction.dailyLimit,dailyBudgetCents:cfg.introduction.dailyBudgetCents};}
   return {enabled:true,items:visible.map(v=>v.item).filter(Boolean).sort((a,b)=>Number(b.status==='open')-Number(a.status==='open')||b.updatedAt-a.updatedAt),handoffIds:visible.filter(v=>v.canHandoff).map(v=>v.id),introductionEnabled,introductionIds:visible.filter(v=>v.canIntroduce).map(v=>v.id),...(introductionBudget?{introductionBudget}:{})};
  }
  const id=D.id(data.id);
  if(['ops_acquisition_nbc_wa_intro_consent','ops_acquisition_nbc_wa_intro_preview','ops_acquisition_nbc_wa_intro_send'].includes(action)){
   return db.runTransaction(async tx=>{
    const {c,p,draft,now,key}=await introductionContext(auth,id,tx);
    if(p.revision!==data.revision)D.fail(409,'Refresh this business before preparing an introduction.');
    if(action==='ops_acquisition_nbc_wa_intro_consent'){
     if(data.confirmed!==true)D.fail(422,'Confirm actual owner permission for one marketing image introduction from the official Teyza number.');
     const note=D.text(data.note,'owner marketing opt-in evidence',300);
     const consent={granted:true,phoneHash:key,sender:NUMBER,purpose:'once_off_marketing_introduction',actorUid:auth.uid,recordedAt:now,note};
     tx.update(doc(PROSPECTS+'/'+id),{metaIntroductionConsent:consent,updatedAt:now,lastActivityAt:now,lastActivityBy:auth.uid,revision:p.revision+1});
     tx.set(doc(PROSPECTS+'/'+id+'/events/'+crypto.randomUUID()),{type:'meta_introduction_permission',actorUid:auth.uid,createdAt:now,channel:'whatsapp',purpose:consent.purpose,note});
     return {saved:true,revision:p.revision+1};
    }
    if(!validConsent(p,now))D.fail(409,'Record current explicit permission for the once-off marketing introduction from the official Teyza number.');
    const budgetRef=doc(INTRO_BUDGET+'/'+N.day(now)),budget=budgetState(await read(budgetRef.path,tx),now,c,auth.uid);
    const reviewHash=consentHash(p,draft);
    if(action==='ops_acquisition_nbc_wa_intro_preview')return {reviewHash,recipient:draft.recipient,body:draft.body,artworkId:draft.artworkId,buttons:INTRO_BUTTONS,templateName:INTRO_NAME,estimatedUnitCents:draft.estimatedUnitCents,budget:{date:budget.date,remainingCount:budget.remainingCount,remainingEstimatedCents:budget.remainingEstimatedCents,canReserve:budget.canReserve}};
    if(data.confirmed!==true||data.reviewHash!==reviewHash)D.fail(422,'Review the exact current image, recipient, template and estimated charge before confirming.');
    if(!budget.canReserve)D.fail(409,'The introduction pilot count or estimated daily budget has been reached.');
    const jobId=hash('intro|'+id),mid='out_'+jobId,jobRef=doc(OUTBOX+'/'+jobId);
    if(await read(jobRef.path,tx))D.fail(409,'An introduction request already exists. Do not resend.');
    const log={channel:'whatsapp',kind:'invitation',source:'nbc_central_intro',status:'queued',requestedAt:now,updatedAt:now,requestedBy:auth.uid,body:draft.body,artworkId:draft.artworkId,templateName:INTRO_NAME,mediaSha256:draft.sha256,estimatedUnitCents:draft.estimatedUnitCents};
    tx.set(budgetRef,{reservedCount:budget.reservedCount+1,reservedEstimatedCents:budget.reservedEstimatedCents+draft.estimatedUnitCents,byActor:{...budget.byActor,[auth.uid]:budget.own+1},date:budget.date});
    tx.set(doc(INTRO_RECIPIENTS+'/'+key),{prospectId:id,actorUid:auth.uid,jobId,recordedAt:now,evidenceStatus:'central_introduction_reserved'});
    tx.set(doc(CONTACTS+'/'+key),{prospectId:id,phoneNumberId:c.phoneNumberId,createdAt:now,source:'central_introduction',jobId});
    tx.set(doc(threadPath(id)),{prospectId:id,phoneHash:key,phoneNumberId:c.phoneNumberId,createdAt:now,updatedAt:now,lastInboundAt:null,optedOut:false,status:'introduction_queued',unread:0,pendingJob:jobId,replyReviewRequired:false,revision:1});
    tx.set(doc(msgPath(id,mid)),{direction:'outbound',kind:'introduction',body:draft.body,artworkId:draft.artworkId,templateName:INTRO_NAME,actorUid:auth.uid,receivedAt:now,status:'queued'});
    tx.set(jobRef,{kind:'introduction',prospectId:id,messageId:mid,actorUid:auth.uid,actorRole:'acquisition',reviewHash,phoneHash:key,phoneNumberId:c.phoneNumberId,requestedAt:now,budgetDate:budget.date,estimatedUnitCents:draft.estimatedUnitCents,status:'queued'});
    tx.update(doc(PROSPECTS+'/'+id),{outbound:{...p.outbound,whatsapp_invitation:log},updatedAt:now,lastActivityAt:now,lastActivityBy:auth.uid,revision:p.revision+1});
    tx.set(doc(PROSPECTS+'/'+id+'/events/'+jobId+'_queued'),{type:'message_queued',channel:'whatsapp',kind:'invitation',source:'nbc_central_intro',actorUid:auth.uid,createdAt:now,artworkId:draft.artworkId,estimatedUnitCents:draft.estimatedUnitCents});
    return {queued:true,status:'queued'};
   });
  }
  if(action==='ops_acquisition_nbc_wa_link'){
   if(data.confirmed!==true)D.fail(422,'Confirm permitted WhatsApp contact and the correct business.');
   const token=crypto.randomBytes(24).toString('hex'),key=hash(token);
   return db.runTransaction(async tx=>{
    const x=await context(auth,id,tx,false),{p,c,t,owner}=x;
    if(p.revision!==data.revision)D.fail(409,'Refresh this business first.');
    if(!owner||!usable(p)||!handoffAllowed(p)||p.manualIntroductionReservation?.status==='reserved'||await suppressed(p,tx)||!await uniqueProspect(id,p,tx))D.fail(409,'A unique, consenting, unregistered business and an eligible NBC are required. For manual introductions, record actual owner interest and explicit permission for central assistance first.');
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
     return {id:row.id,direction:v.direction,body:v.body,at:v.receivedAt,actorUid:v.actorUid||null,status:v.status||null,deliveryStatus:delivery.deliveryStatus||v.deliveryStatus||null,...(v.kind==='introduction'?{kind:v.kind,artworkId:v.artworkId,templateName:v.templateName}: {})};
    }));
    const replyAllowed=await canReply(id,x,tx);
    return {id,title:String(p.name||'Business').slice(0,120),province:G.projectedGeography(p).province,assignedTo:owner||null,status:t.optedOut?'opted_out':t.status,revision:t.revision,replyReviewRequired:t.replyReviewRequired===true,windowExpiresAt:Number.isSafeInteger(t.lastInboundAt)&&t.lastInboundAt>0?t.lastInboundAt+DAY:null,canReply:replyAllowed,messages:messages.reverse()};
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
   if(key&&(invite?.activeHash!==key||t||!handoffAllowed(p)||p.manualIntroductionReservation?.status==='reserved'))return;
   if(!key&&(!mapping||!t))return;
   if(event.introButton&&mapping?.source!=='central_introduction')return;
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
    tx.update(doc(PROSPECTS+'/'+id),{optedOut:true,permissions:{},centralHandoffConsent:null,stage:'not_interested',nextFollowUpAt:null,updatedAt:now,lastActivityAt:now,lastActivityBy:'system_nbc_whatsapp',revision:p.revision+1});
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
    (j.actorRole==='admin'?claims.teyzaAdmin===true&&claims.teyzaAcquisitionAdmin!==true&&claims.teyzaSupportAgent!==true&&claims.teyzaNbcOnboarding!==true:j.actorRole==='acquisition'&&owner===j.actorUid);
   const token=getToken(),numberId=getPhoneNumberId(),version=getApiVersion(),now=clock();
   const intro=j.kind==='introduction';
   const draft=intro&&p?introductionDraft(c,p,now):null;
   const marker=intro?await read(INTRO_RECIPIENTS+'/'+j.phoneHash,tx):null;
   const budget=intro?await read(INTRO_BUDGET+'/'+j.budgetDate,tx):null;
   const priorLog=p?.outbound?.whatsapp_invitation;
   const introReady=Boolean(intro&&draft&&p&&validConsent(p,now)&&consentHash(p,draft)===j.reviewHash&&m?.body===draft.body&&m?.artworkId===draft.artworkId&&marker?.jobId===jobId&&marker.prospectId===id&&budget?.reservedCount>0&&budget?.reservedEstimatedCents>=j.estimatedUnitCents&&budget?.byActor?.[j.actorUid]>=1&&j.budgetDate===N.day(now)&&j.estimatedUnitCents===draft.estimatedUnitCents&&budget.reservedEstimatedCents<=c.introduction.dailyBudgetCents&&budget.reservedCount<=c.introduction.dailyLimit&&priorLog?.source==='nbc_central_intro'&&priorLog.status==='queued'&&!p.manualWhatsApp?.introduction?.sentAt&&!p.contactedAt&&!p.response&&!p.outbound?.email_invitation&&!p.emailHistory?.invitation&&t?.lastInboundAt===null);
   const eligible=Boolean(configured(c)&&c.prospectIds.includes(id)&&numberId===c.phoneNumberId&&numberId===j.phoneNumberId&&validNumberId(numberId)&&
    typeof token==='string'&&token.length>=20&&/^v\d+\.\d+$/.test(version)&&authorized&&owner&&usable(p)&&t&&!t.optedOut&&!t.replyReviewRequired&&t.pendingJob===jobId&&
    t.phoneNumberId===numberId&&t.phoneHash===j.phoneHash&&phoneKey(p.phone)===j.phoneHash&&m?.status==='queued'&&typeof m.body==='string'&&(intro?introReady:hash(m.body)===j.bodyHash&&activeWindow(t,now))&&now-j.requestedAt>=0&&now-j.requestedAt<=15*60000&&!await suppressed(p,tx)&&await uniqueProspect(id,p,tx));
   if(!eligible){
    tx.update(jobRef,{status:'cancelled',updatedAt:now,reason:'eligibility_or_configuration_changed'});
    if(m?.status==='queued')tx.update(messageRef,{status:'cancelled'});
    if(t?.pendingJob===jobId)tx.update(threadRef,{pendingJob:null,status:t.optedOut?'opted_out':intro&&!t.lastInboundAt?'introduction_cancelled':'open',updatedAt:now,revision:t.revision+1});
    if(intro&&p&&priorLog?.source==='nbc_central_intro'&&priorLog.status==='queued')tx.update(doc(PROSPECTS+'/'+id),{outbound:{...p.outbound,whatsapp_invitation:{...priorLog,status:'cancelled',updatedAt:now}},revision:p.revision+1,updatedAt:now});
    return null;
   }
   tx.update(jobRef,{status:'sending',attemptedAt:now});
   tx.update(messageRef,{status:'sending'});
   if(intro)tx.update(doc(PROSPECTS+'/'+id),{outbound:{...p.outbound,whatsapp_invitation:{...priorLog,status:'sending',updatedAt:now}},revision:p.revision+1,updatedAt:now});
   return {j,body:m.body,recipient:p.phone.slice(1),token,numberId,version,...(intro?{draft}:{})};
  });
  if(!claim)return;
  let providerId=null,status='review_required';
  try{
   const response=await send('https://graph.facebook.com/'+claim.version+'/'+claim.numberId+'/messages',{
    method:'POST',headers:{Authorization:'Bearer '+claim.token,'Content-Type':'application/json'},
    body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:claim.recipient,...(claim.draft?{type:'template',template:{name:claim.draft.name,language:{code:claim.draft.language},components:[{type:'header',parameters:[{type:'image',image:{id:claim.draft.mediaId}}]},...INTRO_PAYLOADS.map((payload,i)=>({type:'button',sub_type:'quick_reply',index:String(i),parameters:[{type:'payload',payload}]}))]}}:{type:'text',text:{preview_url:false,body:claim.body}})}),
    signal:AbortSignal.timeout(10000)});
   const result=await response.json().catch(()=>null),pid=result?.messages?.[0]?.id;
   if(response.ok&&validProviderId(pid)){providerId=pid;status='accepted';}
  }catch{/* Network uncertainty is not a reason to resend. */}
  await db.runTransaction(async tx=>{
   const j=await read(jobRef.path,tx);
   if(!j||j.status!=='sending')return;
   const id=j.prospectId,threadRef=doc(threadPath(id)),messageRef=doc(msgPath(id,j.messageId));
   const [t,m,p]=await Promise.all([read(threadRef.path,tx),read(messageRef.path,tx),j.kind==='introduction'?read(PROSPECTS+'/'+id,tx):null]);
   const key=providerId?receiptKey(j.phoneNumberId,providerId):null,receipt=key?await read('teyzaWhatsAppDeliveryState/'+key,tx):null;
   const at=clock(),patch={status,updatedAt:at,...(providerId?{providerId,acceptedAt:at,...deliveryPatch(m,receipt)}:{})};
   tx.update(jobRef,patch);
   if(m)tx.update(messageRef,patch);
   if(t?.pendingJob===jobId){
    const fresh=j.kind==='introduction'?t.lastInboundAt===null:t.revision===j.inboundRevision+1;
    tx.update(threadRef,{pendingJob:null,replyReviewRequired:status==='review_required',status:t.optedOut?'opted_out':status==='review_required'?'review_required':status==='accepted'&&fresh?'waiting_for_owner':'open',
     unread:status==='accepted'&&fresh?0:t.unread||0,updatedAt:at,revision:t.revision+1});
   }
   if(j.kind==='introduction'&&p?.outbound?.whatsapp_invitation?.source==='nbc_central_intro'){
    const previous=p.outbound.whatsapp_invitation;
    tx.update(doc(PROSPECTS+'/'+id),{outbound:{...p.outbound,whatsapp_invitation:{...previous,...patch}},updatedAt:at,lastActivityAt:at,lastActivityBy:j.actorUid,revision:p.revision+1});
    tx.set(doc(PROSPECTS+'/'+id+'/events/'+jobId+'_'+status),{type:'message_'+status,source:'nbc_central_intro',kind:'invitation',channel:'whatsapp',actorUid:j.actorUid,createdAt:at,artworkId:previous.artworkId,...patch});
   }
   if(providerId)N.recordActivity(db,tx,{uid:j.actorUid,id,eventId:jobId,type:'message_accepted',details:{channel:'whatsapp',providerId,acceptedAt:at,...(j.kind==='introduction'?{kind:'invitation',source:'nbc_central_intro'}:{})},at});
  });
 }
 return {execute,routeSignedPayload,process};
}
module.exports={actions,createNbcWhatsAppInbox,configured,extract,activeWindow,NUMBER,INTRO_NAME,INTRO_BODY,INTRO_BUTTONS,INTRO_PAYLOADS,introConfigured};
