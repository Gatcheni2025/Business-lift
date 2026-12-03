'use strict';
const crypto=require('node:crypto'),D=require('./domain'),G=require('./acquisition-geography'),Pilot=require('./nbc-pilot-access');
const ROOT='teyzaNbcConsultants',CONTROL='teyzaNbcControl/scope',SENDER_CONTROL='teyzaNbcControl/manualSenders';
const META_NUMBER='+27798261972',MAX_TEAM_SENDERS=Pilot.MAX_TEAM;
const senderNumber=v=>typeof v==='string'&&/^\+27\d{9}$/.test(v)&&v!==META_NUMBER;
const actions=['ops_acquisition_nbc_team','ops_acquisition_nbc_sender','ops_acquisition_nbc_configure','ops_acquisition_nbc_assign','ops_acquisition_nbc_day','ops_acquisition_nbc_pilot_approval','ops_acquisition_nbc_operational_approval'];
const metrics=['businessesAdded','registrationsReferred','listingInvitesIssued','listingClaimSignups','listingSignupWhatsAppOptIns','listingIntroductionsWhatsapp','listingIntroductionsEmail','listingVoucherWhatsapp','listingVoucherEmail','listingPositiveReplies','whatsappStaff','whatsappIntroductions','whatsappAccepted','whatsappCentralIntroductions','emailStaff','emailAccepted','responsesRecorded','manualResponses','centralHandoffOptIns','downloadsConfirmed','registrationsLinked','helpRequested','helpReplied','helpResolved','advertisingInterest','sellingInterest','enquiriesAllocated','whatsappInbound'];
const day=ms=>new Date(ms+7200000).toISOString().slice(0,10);
const validProvinces=p=>Array.isArray(p)&&p.length>=1&&p.length<=9&&new Set(p).size===p.length&&p.every(x=>G.provinces.includes(x));
const staff=u=>Pilot.restricted(u?.customClaims);
function metricFor(type,d={}){
 if(type==='listing_invite_issued')return ['listingInvitesIssued'];
 if(type==='listing_claim_signup')return ['listingClaimSignups',...(d.signupWhatsAppOptIn===true?['listingSignupWhatsAppOptIns']:[])];
 if(type==='manual_whatsapp_sent'){
  const image=d.format==='image_caption'&&d.imageConfirmed===true&&d.evidenceStatus==='staff_confirmed_unverified_delivery';
  return ['whatsappStaff',...(image&&['introduction','listing_offer'].includes(d.purpose)?['whatsappIntroductions']:[]),...(image&&d.purpose==='listing_introduction'?['listingIntroductionsWhatsapp']:[]),...((image||d.format==='text'&&d.sentConfirmed===true&&d.evidenceStatus==='staff_confirmed_unverified_delivery')&&d.purpose==='listing_voucher_followup'?['listingVoucherWhatsapp']:[])];
 }
 if(type==='listing_positive_reply')return ['responsesRecorded',...(d.channel==='whatsapp'?['manualResponses']:[]),'listingPositiveReplies'];
 if(type==='manual_whatsapp_response')return ['responsesRecorded','manualResponses',...(d.newOptIn===true?['centralHandoffOptIns']:[])];
 if(type==='email_sent'&&d.status==='staff_confirmed_in_zoho_sent'&&d.reference)return ['emailStaff',...(d.kind==='listing_introduction'?['listingIntroductionsEmail']:[]),...(d.kind==='listing_voucher_followup'?['listingVoucherEmail']:[])];
 if(type==='message_accepted'&&d.providerId&&['email','whatsapp'].includes(d.channel))return [d.channel+'Accepted',...(d.channel==='whatsapp'&&d.kind==='invitation'&&d.source==='nbc_central_intro'?['whatsappCentralIntroductions']:[])];
 if(type==='created')return d.nbcCreated===true?['businessesAdded']:[];
 const fixed={registration_referred:'registrationsReferred',response:'responsesRecorded',app_download:'downloadsConfirmed',seller_linked:'registrationsLinked',help_requested:'helpRequested',help_replied:'helpReplied',help_resolved:'helpResolved',nbc_enquiry_allocated:'enquiriesAllocated',nbc_whatsapp_inbound:'whatsappInbound'};
 if(Object.hasOwn(fixed,type))return [fixed[type]];
 if(type==='commercial_interest')return [...(['advertising','both'].includes(d.interest)?['advertisingInterest']:[]),...(['selling','both'].includes(d.interest)?['sellingInterest']:[])];
 return [];
}
function reportSnapshot(v){
 if(!v||typeof v!=='object')return null;
 const str=(x,m)=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,m):'';
 return {businessName:str(v.businessName,120),province:G.provinces.includes(v.province)?v.province:'',area:str(v.area,130),category:str(v.category,50),areaSource:v.areaSource==='registered_location'?'registered_location':'staff_confirmed',consultantName:str(v.consultantName,120)};
}
function recordActivity(db,tx,{uid,id,eventId,type,details={},at}){
 for(const metric of metricFor(type,details)){
  const emailMetric=['emailStaff','listingIntroductionsEmail','listingVoucherEmail'].includes(metric),waMetric=['whatsappStaff','whatsappIntroductions','listingIntroductionsWhatsapp','listingVoucherWhatsapp'].includes(metric);
  const stamp=type==='listing_positive_reply'?details.actualResponseAt:emailMetric?details.sentAt:(metric.endsWith('Accepted')||metric==='whatsappCentralIntroductions')?details.acceptedAt:waMetric?(details.actualSentAt??at):metric==='manualResponses'?details.actualResponseAt:at;
  if(!Number.isSafeInteger(stamp)||stamp<=0||stamp>at)continue;
  const date=day(stamp),unique=['responsesRecorded','manualResponses','centralHandoffOptIns','advertisingInterest','sellingInterest','downloadsConfirmed','registrationsLinked'].includes(metric);
  const key=crypto.createHash('sha256').update(JSON.stringify([uid,id,metric,unique?date:(metric.endsWith('Accepted')||metric==='whatsappCentralIntroductions')?details.providerId:emailMetric?details.kind+':'+details.reference:waMetric?details.purpose:eventId])).digest('hex');
  const purpose=type==='listing_positive_reply'?'listing_positive_reply':waMetric?details.purpose:emailMetric?details.kind:null;
  const classified=['listing_introduction','listing_voucher_followup','listing_positive_reply'].includes(purpose)?purpose:null;
  tx.set(db.doc('teyzaNbcActivityDays/'+date+'/items/'+key),{actorUid:uid,prospectId:id,metric,at:stamp,...(details.timestampBasis==='confirmation_time'?{timestampBasis:'confirmation_time'}:{}),...(classified?{communicationPurpose:classified,...(['whatsapp','email'].includes(details.channel)?{communicationChannel:details.channel}:waMetric?{communicationChannel:'whatsapp'}:emailMetric?{communicationChannel:'email'}:{})}:{}),...(reportSnapshot(details.listingReport)?{listingReport:reportSnapshot(details.listingReport)}:{})});
 }
}

function senderEntries(control){
  const entries=control?.entries??[];
  if(!Array.isArray(entries)||entries.length>MAX_TEAM_SENDERS||entries.some(e=>!e||typeof e.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(e.uid)||!senderNumber(e.sender)||typeof e.active!=='boolean')||new Set(entries.map(e=>e.uid)).size!==entries.length||entries.some(e=>entries.filter(v=>v.sender===e.sender).length>1&&e.shared!==true))D.fail(503,'Manual sender directory is invalid. Ask full Admin to review it.');
  return entries;
 }

function parseManualSender(data){
 if(!data||typeof data!=='object'||Array.isArray(data))D.fail(422,'Enter the authorised company WhatsApp sender details.');
 const number=D.text(data.sender??'','company WhatsApp sender',40).replace(/[\s().-]/g,'');
 const sender=/^0\d{9}$/.test(number)?'+27'+number.slice(1):number;
 if(!senderNumber(sender)||data.confirmed!==true)D.fail(422,'Confirm an allocated South African company sender, separate from the official Meta number.');
 if(data.shareConfirmed!==undefined&&typeof data.shareConfirmed!=='boolean')D.fail(422,'Confirm shared linked-device access explicitly.');
 return {sender,shareConfirmed:data.shareConfirmed===true,note:D.text(data.note,'company account ownership verification',300)};
}
function validateSenderSlot(control,target,assignment){
 const entries=senderEntries(control),previous=entries.find(e=>e.uid===target),sharing=entries.filter(e=>e.sender===assignment.sender&&e.uid!==target);
 if(sharing.length&&assignment.shareConfirmed!==true)D.fail(409,'This number is already allocated. Confirm controlled shared-device access before sharing.');
 if(previous&&previous.sender!==assignment.sender)D.fail(409,'Changing an assigned sender requires independent Admin review; its historical attribution is retained.');
 if(!previous&&entries.length>=MAX_TEAM_SENDERS)D.fail(409,'The company WhatsApp reservation directory is full. Ask full Admin to review team capacity.');
 return {entries,previous,sharing};
}
function senderAllocationPlan(control,target,assignment,active,actorUid,at){
 const {entries,previous,sharing}=validateSenderSlot(control,target,assignment);
 const shared=assignment.shareConfirmed||previous?.shared===true,entry={uid:target,sender:assignment.sender,active,...(shared?{shared:true}:{}),updatedAt:at,updatedBy:actorUid};
 return {control:{enabled:control?.enabled===true,entries:[...entries.filter(e=>e.uid!==target).map(e=>e.sender===assignment.sender&&shared?{...e,shared:true}:e),entry]},
  audit:{type:'manual_sender_configured',actorUid,consultantUid:target,previous:previous||null,sender:assignment.sender,active,shared,sharingUids:sharing.map(e=>e.uid),note:assignment.note,at},entry};
}
function manualSenderView(control,uid){
 const entry=senderEntries(control).find(e=>e.uid===uid);
 return entry?{sender:entry.sender,active:entry.active,shared:entry.shared===true,pilotEnabled:control?.enabled===true}:null;
}

function createNbc({db,clock=Date.now,getAuthUser=async()=>null}){
 const doc=p=>db.doc(p),read=async(p,tx)=>{const s=await(tx?tx.get(doc(p)):doc(p).get());return s.exists?s.data():null;};
 function full(auth){if(auth.teyzaAdmin!==true||auth.teyzaAcquisitionAdmin===true||auth.teyzaNbcOnboarding===true)D.fail(403,'Full Admin manages consultant allocations.');}
 async function checkManualSender(auth,sender,tx){
  const control=await read(SENDER_CONTROL,tx),entries=senderEntries(control);
  const entry=entries.find(e=>e.sender===sender&&e.uid===auth.uid);
  if(auth.teyzaAcquisitionAdmin===true){
   const s=await scope(auth,tx);
   if(!s||control?.enabled!==true||!entry||entry.uid!==s.uid||entry.active!==true)D.fail(403,'Your authorised company WhatsApp sender has not been enabled, or this number is not allocated to you.');
  }else if(entries.some(e=>e.sender===sender)){D.fail(403,'This number is allocated to a consultant. The consultant must record their own send.');}
 }

 async function scope(auth,tx=null){
  if(auth?.teyzaNbcOnboarding===true)D.fail(403,'Consultant must use a verified operational workspace.');
  if(auth?.teyzaAcquisitionAdmin!==true)return null;
  const uid=D.id(auth.uid),[row,control]=await Promise.all([read(ROOT+'/'+uid,tx),read(CONTROL,tx)]);
  if(Pilot.adapted(auth)){const provision=await read(Pilot.PROVISION+'/'+uid,tx);if(!Pilot.approved(uid,row,provision,control))D.fail(403,'Operational NBC access is not enabled.');}
  if(!row){const provision=await read('teyzaAdminProvisionedUsers/'+uid,tx);if(control?.enforce===true||provision?.requiresNbcAllocation===true)D.fail(403,'Ask Admin to allocate your province before using Business Acquisition.');return null;}
  if(row.uid!==uid||row.active!==true||!validProvinces(row.provinces))D.fail(403,'Your consultant allocation is inactive or invalid.');
  const senderControl=await read(SENDER_CONTROL,tx),entry=senderEntries(senderControl).find(e=>e.uid===uid);
  return {uid,provinces:row.provinces,primary:row.provinces[0],...(Pilot.adapted(auth)?{reviewedProvinceOnly:true}:{}),...(entry?{manualSender:entry.sender,manualSenderEnabled:entry.active===true&&senderControl?.enabled===true,manualSenderShared:entry.shared===true}:{})};
 }
 function allowed(s,p){return !s||(p.assignedTo===s.uid&&s.provinces.includes(G.projectedGeography(p).province)&&(!s.reviewedProvinceOnly||Pilot.locationReviewed(p,G.projectedGeography(p).province)));}
 function checkProvince(s,province){if(s&&!s.provinces.includes(province))D.fail(403,'This province is not allocated to your account.');}
 async function checkProspect(auth,p,tx){if(!allowed(await scope(auth,tx),p))D.fail(403,'This business is not allocated to your account.');}
 async function execute(auth,action,data={}){
  const uid=D.id(auth.uid);
  if(action==='ops_acquisition_nbc_day'){
   const date=D.text(data.date,'report date',10),ms=Date.parse(date+'T00:00:00+02:00');
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(ms)||day(ms)!==date||date>day(clock()))D.fail(422,'Choose a valid South African reporting date.');
   if(auth.teyzaAcquisitionAdmin===true)await scope(auth);else full(auth);
   let q=db.collection('teyzaNbcActivityDays/'+date+'/items');
   if(auth.teyzaAcquisitionAdmin===true)q=q.where('actorUid','==',uid);
   q=q.orderBy('__name__').limit(301);if(data.after)q=q.startAfter(D.id(data.after));
   const rows=(await q.get()).docs,byActor=Object.create(null),communicationRegister=[];
   for(const row of rows.slice(0,300)){
    const v=row.data();if(!metrics.includes(v.metric)||typeof v.actorUid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(v.actorUid))continue;
    byActor[v.actorUid]??=Object.fromEntries(metrics.map(k=>[k,0]));
    byActor[v.actorUid][v.metric]++;
    if(data.includeRegister===true&&['whatsappStaff','manualResponses','centralHandoffOptIns','whatsappAccepted','whatsappInbound','emailStaff','listingInvitesIssued','listingClaimSignups','listingPositiveReplies'].includes(v.metric)&&!(v.metric==='manualResponses'&&v.communicationPurpose==='listing_positive_reply')&&typeof v.prospectId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v.prospectId)&&Number.isSafeInteger(v.at))communicationRegister.push({id:row.id,actorUid:v.actorUid,prospectId:v.prospectId,metric:v.metric,at:v.at,...(v.timestampBasis==='confirmation_time'?{timestampBasis:'confirmation_time'}:{}),...(['listing_introduction','listing_voucher_followup','listing_positive_reply'].includes(v.communicationPurpose)?{communicationPurpose:v.communicationPurpose,...(['whatsapp','email'].includes(v.communicationChannel)?{communicationChannel:v.communicationChannel}:{})}:{}),...(reportSnapshot(v.listingReport)?{listingReport:reportSnapshot(v.listingReport)}:{})});
   }
   return {date,byActor,next:rows.length>300?rows[299].id:null,scanned:Math.min(rows.length,300),...(data.includeRegister===true?{communicationRegister}:{})};
  }
  full(auth);
  if(action==='ops_acquisition_nbc_team'){
   const rows=(await db.collection(ROOT).orderBy('__name__').limit(101).get()).docs;
   const [senderControl,pilotControl]=await Promise.all([read(SENDER_CONTROL),read(CONTROL)]),entries=senderEntries(senderControl);
   if(rows.length>100)D.fail(409,'Consultant directory requires pagination before expansion.');
   return {pilotAvailable:Pilot.available(pilotControl),operationalAvailable:Pilot.hasTeam(pilotControl)&&Pilot.available(pilotControl),consultants:await Promise.all(rows.map(async s=>{
    const p=s.data(),u=await getAuthUser(s.id).catch(e=>{if(e.code==='auth/user-not-found')return null;throw e;});
    const entry=entries.find(e=>e.uid===s.id);
    const operational=await Pilot.staffEligible(db,u,p);
    return {uid:s.id,displayName:p.displayName,provinces:p.provinces,active:p.active===true&&staff(u)&&!u.disabled,verified:u?.emailVerified===true,operational,onboardingAccount:Pilot.onboarding(u?.customClaims),pilotApproved:Pilot.pilotIds(pilotControl)?.includes(s.id)===true,...(entry?{manualSender:entry.sender,manualSenderActive:entry.active,manualSenderEnabled:entry.active&&senderControl?.enabled===true,manualSenderShared:entry.shared===true}:{})};
   }))};
  }
  if(['ops_acquisition_nbc_pilot_approval','ops_acquisition_nbc_operational_approval'].includes(action)){
   const target=D.id(data.consultantUid),note=D.text(data.note,'operational approval reason',300);
   if(data.confirmed!==true||typeof data.enabled!=='boolean')D.fail(422,'Confirm the operational access decision.');
   // Revocation works even after the global pilot has been disabled. Only
   // explicitly allowlisted new-role UIDs can enter the working workspace.
   const u=data.enabled?await getAuthUser(target):null;
   return db.runTransaction(async tx=>{
    const [control,profile,provision]=await Promise.all([read(CONTROL,tx),read(ROOT+'/'+target,tx),read(Pilot.PROVISION+'/'+target,tx)]);
    const ids=Pilot.pilotIds(control);
    if(action==='ops_acquisition_nbc_operational_approval'&&!Pilot.hasTeam(control))D.fail(409,'Production operational control is not configured.');
    if(!ids)D.fail(409,'Operational access control is not configured. No account was enabled.');
    if(data.enabled&&(!Pilot.available(control)||u?.uid!==target||!Pilot.onboarding(u.customClaims)||u.disabled===true||u.emailVerified!==true||!Pilot.validProfile(target,profile)||!Pilot.profileInPilot(profile,control)||!Pilot.validRegistration(target,provision)))D.fail(409,'A verified restricted registration and enabled operational access control are required.');
    const next=data.enabled?[...new Set([...ids,target])]:ids.filter(id=>id!==target);
    if(next.length>Pilot.approvalLimit(control))D.fail(409,'The operational approval directory is full.');
    if(next.length===ids.length&&next.every((id,i)=>id===ids[i]))return {saved:true,unchanged:true,approved:data.enabled};
    const key=Pilot.approvalKey(control);
    tx.set(doc(CONTROL),{...control,[key]:{...control[key],consultantUids:next}});
    tx.set(doc('teyzaNbcAllocationAudit/'+crypto.randomUUID()),{type:Pilot.hasTeam(control)?'operational_team_approval':'operational_pilot_approval',actorUid:uid,consultantUid:target,enabled:data.enabled,previous:ids.includes(target),note,at:clock()});
    return {saved:true,approved:data.enabled};
   });
  }
  if(action==='ops_acquisition_nbc_sender'){
   const target=D.id(data.consultantUid),assignment=parseManualSender(data),sender=assignment.sender;
   if(typeof data.active!=='boolean')D.fail(422,'Confirm whether to activate this sender.');
   const u=await getAuthUser(target);
   if(!u||u.uid!==target||!staff(u)||(data.active&&(u.disabled||u.emailVerified!==true)))D.fail(409,'Choose a verified restricted consultant before authorising a company sender.');
   return db.runTransaction(async tx=>{
    const [profile,old]=await Promise.all([read(ROOT+'/'+target,tx),read(SENDER_CONTROL,tx)]);
    if(profile?.uid!==target||(data.active&&(!profile.active||!validProvinces(profile.provinces))))D.fail(409,'Allocate this consultant to a province first.');
    if(data.active&&Pilot.onboarding(u.customClaims)&&!await Pilot.staffEligible(db,u,profile,tx))D.fail(409,'This consultant is not approved for operational access.');
    const plan=senderAllocationPlan(old,target,assignment,data.active,uid,clock());
    tx.set(doc(SENDER_CONTROL),plan.control);
    tx.set(doc('teyzaNbcAllocationAudit/'+crypto.randomUUID()),plan.audit);
    return {saved:true,sender,active:data.active,shared:plan.entry.shared===true,pilotEnabled:plan.control.enabled};
   });
  }
  if(action==='ops_acquisition_nbc_configure'){
   const target=D.id(data.consultantUid);
   if(!validProvinces(data.provinces)||typeof data.active!=='boolean'||data.confirmed!==true)D.fail(422,'Confirm the consultant and valid province allocation.');
   const u=await getAuthUser(target);
   if(!u||u.uid!==target||!staff(u))D.fail(409,'Choose an existing restricted Business Acquisition account.');
   const displayName=D.text(u.displayName||u.email||target,'consultant name',254),r=doc(ROOT+'/'+target),at=clock();
   await db.runTransaction(async tx=>{
    const old=await tx.get(r);
    tx.set(r,{uid:target,displayName,provinces:data.provinces,active:data.active,updatedAt:at,updatedBy:uid});
    tx.set(doc('teyzaNbcAllocationAudit/'+crypto.randomUUID()),{actorUid:uid,consultantUid:target,previous:old.exists?old.data():null,provinces:data.provinces,active:data.active,at});
   });return {saved:true};
  }
  if(action==='ops_acquisition_nbc_assign'){
   const target=D.id(data.consultantUid),id=D.id(data.id),note=D.text(data.note,'allocation reason',300);
   if(data.confirmed!==true)D.fail(422,'Confirm the allocation.');
   const u=await getAuthUser(target);
   if(!u||u.uid!==target||!staff(u)||u.disabled)D.fail(409,'Choose an active Business Acquisition consultant.');
   return db.runTransaction(async tx=>{
    const r=doc('teyzaBusinessProspects/'+id),[p,c]=await Promise.all([tx.get(r),tx.get(doc(ROOT+'/'+target))]);
    if(!p.exists)D.fail(404,'Business prospect not found.');
    const old=p.data(),profile=c.data();
    if(old.revision!==data.revision)D.fail(409,'Refresh this business before allocating it.');
    if(profile?.uid!==target||profile.active!==true||!validProvinces(profile.provinces)||!profile.provinces.includes(G.projectedGeography(old).province))D.fail(409,'Consultant is not allocated to this province.');
    if(Pilot.onboarding(u.customClaims)&&!await Pilot.staffEligible(db,u,profile,tx))D.fail(409,'This consultant is not approved for operational access.');
    if(old.manualIntroductionReservation?.status==='reserved')D.fail(409,'Resolve the reserved manual introduction with full Admin before transferring this business.');
    if(Object.values(old.outbound||{}).some(m=>['queued','sending'].includes(m?.status)))D.fail(409,'Resolve queued or sending messages before transferring this business.');
    const at=clock(),revision=old.revision+1;
    let geographyPilotReview;
    if(Pilot.onboarding(u.customClaims)){
     if(data.locationReviewed!==true)D.fail(422,'Confirm the address and province from an independent permitted source and record evidence in the allocation reason.');
     geographyPilotReview=Pilot.reviewLocation(old,G.projectedGeography(old).province,uid,note,at);
    }
    if(old.assignedTo===target&&!geographyPilotReview)return {assigned:true,unchanged:true};
    tx.update(r,{assignedTo:target,revision,updatedAt:at,lastActivityAt:at,lastActivityBy:uid,...(geographyPilotReview?{geographyPilotReview}:{})});
    tx.set(doc(r.path+'/events/'+crypto.randomUUID()),{type:'consultant_assigned',actorUid:uid,previousAssignee:old.assignedTo||null,assignedTo:target,note,...(geographyPilotReview?{geographyPilotReview}:{}),createdAt:at});
    return {assigned:true,revision};
   });
  }
  D.fail(404,'Unknown consultant action.');
 }
 return {execute,scope,allowed,checkProvince,checkProspect,checkManualSender};
}
module.exports={actions,createNbc,recordActivity,metricFor,day,validProvinces,parseManualSender,validateSenderSlot,senderAllocationPlan,manualSenderView,SENDER_CONTROL};
