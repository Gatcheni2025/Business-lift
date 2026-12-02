'use strict';
// Private work projections only: never ingest raw WhatsApp/Zoho messages here.
// Source documents remain authoritative, including on every scoped thread read.
const crypto=require('node:crypto'),D=require('./domain'),G=require('./acquisition-geography'),N=require('./nbc-management');
const CONTROL='teyzaNbcControl/workRouting',SWEEP='teyzaNbcControl/workSweep',WORK='teyzaNbcWorkItems',TEAM='teyzaNbcConsultants',PROSPECT='teyzaBusinessProspects';
const SOURCES={prospect:PROSPECT,support:'teyzaSupportTickets',interest:'teyzaWhatsAppPilotActions'};
const kinds=Object.keys(SOURCES);
const actions=new Set(['ops_acquisition_nbc_work','ops_acquisition_nbc_route','ops_acquisition_nbc_reviewed','ops_acquisition_nbc_thread','ops_acquisition_nbc_reply','ops_acquisition_nbc_resolve']);
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const taskId=(kind,id)=>kind+'_'+hash(id);
const validProvince=v=>G.provinces.includes(v);
const full=auth=>auth.teyzaAdmin===true&&auth.teyzaAcquisitionAdmin!==true;
const Pilot=require('./nbc-pilot-access');
// Preserve the original consultant while a manual introduction is reserved, just as the full-Admin assignment action does.
const outstanding=p=>p?.manualIntroductionReservation?.status==='reserved'||Object.values(p?.outbound||{}).some(v=>['queued','sending'].includes(v?.status));
const text=v=>typeof v==='string'?v.slice(0,160):'';
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
function prospectWork(p){
 if(!p)return null;
 const reasons=[],blocked=p.optedOut===true||['not_interested','closed'].includes(p.stage)||p.response==='declined';
 if(p.help?.state==='open')reasons.push('Client assistance requested');
 if(!blocked){
  if(['interested','needs_help','other_response'].includes(p.response))reasons.push('Business response');
  if(p.stage==='registration_started'||p.downloadConfirmedAt&&!p.sellerUid)reasons.push('Registration assistance');
  if(['advertising','selling','both'].includes(p.commercialInterest?.kind))reasons.push(p.commercialInterest.kind==='advertising'?'Advertising enquiry':p.commercialInterest.kind==='selling'?'Selling membership enquiry':'Selling and advertising enquiry');
  if(Number.isSafeInteger(p.nextFollowUpAt)&&p.nextFollowUpAt>0)reasons.push('Scheduled follow-up');
 }
 if(!reasons.length)return null;
 const dueAt=!blocked&&Number.isSafeInteger(p.nextFollowUpAt)&&p.nextFollowUpAt>0?p.nextFollowUpAt:null;
 return {reasons,dueAt,priority:p.help?.state==='open'?1:reasons.some(r=>r!=='Scheduled follow-up')?2:3,
  key:hash([p.response,p.responseRecordedAt,p.help?.state,p.help?.updatedAt,p.stage,p.downloadConfirmedAt,p.sellerUid,p.commercialInterest?.kind,p.commercialInterest?.recordedAt,dueAt,blocked])};
}
function supportWork(t){
 if(!t||t.source!=='seller_admin_chat'||t.status==='resolved'||!(t.messageCount>0||t.adminUnread>0))return null;
 const waiting=t.status==='waiting_for_seller';
 const topic=t.growthTopic==='advertising'?'Advertising assistance':t.growthTopic==='membership'?'R99 membership assistance':'Seller support request';
 return {reasons:[topic],priority:waiting?4:1,waiting,dueAt:null,key:hash([t.revision||0,t.messageCount||0,t.lastMessageAt,t.growthRequestedAt,t.status,t.whatsAppLastInboundAt])};
}
function interestWork(a){
 if(!a||a.source!=='signed_meta_whatsapp'||!['advertise','start_selling'].includes(a.action)||!Number.isSafeInteger(a.createdAt))return null;
 return {reasons:[a.action==='advertise'?'WhatsApp advertising enquiry':'WhatsApp selling enquiry'],priority:2,dueAt:null,key:hash([a.sellerUid,a.action,a.createdAt])};
}
function chooseNext(eligible,last){
 const ids=[...new Set(eligible)].sort();return ids.find(v=>v>String(last||''))||ids[0]||null;
}
function createWorkRouting({db,clock=Date.now,getAuthUser=async()=>null,batchSize=20}){
 const doc=p=>db.doc(p),nbc=N.createNbc({db,clock,getAuthUser});
 const read=async(p,tx)=>{const s=await(tx?tx.get(doc(p)):doc(p).get());return s.exists?s.data():null;};
 async function authUser(uid){
  try{return await getAuthUser(uid);}catch(e){if(e.code==='auth/user-not-found')return null;throw e;}
 }
 async function source(kind,id,tx){
  const data=await read(SOURCES[kind]+'/'+id,tx);
  if(!data)return null;
  if(kind==='prospect'){
   return {data,prospect:data,prospectId:id,province:G.projectedGeography(data).province,ownerUid:data.sellerUid||null,title:text(data.name),work:prospectWork(data)};
  }
  const uid=kind==='support'?data.ownerUid:data.sellerUid;
  if(!validId(uid)||kind==='support'&&id!=='seller_'+uid)return null;
  const [seller,link,deletion]=await Promise.all([read('teyzaSellerAccounts/'+uid,tx),read('teyzaBusinessProspectSellerLinks/'+uid,tx),read('teyzaAccountDeletionRequests/'+uid,tx)]);
  if(seller?.uid!==uid||seller.deletionPending===true||deletion&&deletion.status!=='completed')return null;
  const linked=validId(link?.prospectId)?await read(PROSPECT+'/'+link.prospectId,tx):null;
  // Inconsistent reverse links are never treated as a new unlinked owner.
  const linkConflict=Boolean(link&&(!linked||linked.sellerUid!==uid||!norm(linked.name)||norm(linked.name)!==norm(seller.shopName)));
  const p=!linkConflict&&linked?linked:null;
  return {data,prospect:p,prospectId:p?link.prospectId:null,province:p?G.projectedGeography(p).province:null,ownerUid:uid,linkConflict,title:text(seller.shopName||data.shopName||'Business'),work:kind==='support'?supportWork(data):interestWork(data)};
 }
 async function pilotControl(control,tx){
  const s=await read(Pilot.CONTROL,tx);
  const team=Pilot.hasTeam(s),limited=team||control.geographyPolicy===Pilot.TEAM_POLICY||control.geographyPolicy===Pilot.REVIEW_POLICY||s?.operationalPilot!==undefined;
  const ids=Pilot.pilotIds(s)||[];
  return {team,limited,ready:!limited||control.geographyPolicy===(team?Pilot.TEAM_POLICY:Pilot.REVIEW_POLICY)&&Pilot.available(s),province:s?.operationalPilot?.province,ids:team?ids:ids.slice(0,1)};
 }
 const reviewed=(policy,prospect,province)=>!!prospect&&validProvince(province)&&(policy.team||province===policy.province)&&Pilot.locationReviewed(prospect,province);
 async function eligible(uid,province,tx,prospect,pilot){
  if(pilot?.limited&&(!pilot.ready||!pilot.ids.includes(uid)||!reviewed(pilot,prospect,province)))return false;
  if(!validId(uid)||!validProvince(province))return false;
  const profile=await read(TEAM+'/'+uid,tx);
  if(profile?.uid!==uid||profile.active!==true||!N.validProvinces(profile.provinces)||!profile.provinces.includes(province))return false;
  const user=await authUser(uid);return user?.uid===uid&&(!pilot?.team||Pilot.onboarding(user.customClaims))&&await Pilot.staffEligible(db,user,profile,tx)&&(!Pilot.onboarding(user.customClaims)||Pilot.locationReviewed(prospect,province));
 }
 async function reconcile(kind,id,override=null){
  if(!kinds.includes(kind)||!validId(id))return {ignored:true};
  const itemRef=doc(WORK+'/'+taskId(kind,id));
  return db.runTransaction(async tx=>{
   const control=await read(CONTROL,tx);
   if(control?.enabled!==true){if(override)D.fail(503,'Automatic allocation is not enabled.');return {disabled:true};}
   const pilot=await pilotControl(control,tx);
   if(!pilot.ready||pilot.limited&&!pilot.ids.length){if(override)D.fail(503,'Reviewed province routing is not enabled.');return {disabled:true};}
   const [old,info]=await Promise.all([read(itemRef.path,tx),source(kind,id,tx)]);
   // Never mutate another province or an unreviewed/unlinked business in the bounded pilot.
   if(pilot.limited&&(!reviewed(pilot,info?.prospect,info?.province))){if(override)D.fail(409,'Full Admin must independently review the linked business address and province first.');return {held:true};}
   const work=info?.work;
   // Historical Meta menu clicks before activation are not new requests.
   const historical=kind==='interest'&&(!Number.isSafeInteger(control.enabledAt)||info?.data.createdAt<control.enabledAt||info?.data.createdAt>clock());
   if(!work||historical){
    if(override)D.fail(409,'This enquiry is no longer open.');
    if(old&&old.status!=='closed')tx.update(itemRef,{status:'closed',assignedTo:'',updatedAt:clock()});
    return {closed:true};
   }
   if(override&&(old?.sourceKey!==override.sourceKey||work.key!==override.sourceKey))D.fail(409,'Refresh this enquiry before allocating it.');
   if(!override&&old?.status==='reviewed'&&old.sourceKey===work.key)return {unchanged:true};
   let manualProvince=old?.ownerUid===info.ownerUid?old.manualProvince||null:null;
   if(override&&override.province!==undefined){
    if(!validProvince(override.province))D.fail(422,'Confirm a valid province.');
    if(info.prospect&&info.province!==override.province)D.fail(409,'Correct the linked business geography first.');
    if(!info.prospect)manualProvince=override.province;
   }
   const province=(info.prospect?info.province:manualProvince)||'';
   let assignee='',reason='',cursorRef=null;
   if(info.linkConflict)reason='Seller link requires Admin review';
   else if(!validProvince(province))reason='Confirm the business province';
   else {
    const existing=info.prospect?.assignedTo||(!info.prospect&&old?.ownerUid===info.ownerUid?old.assignedTo:null);
    if(override?.consultantUid){
     if(!await eligible(override.consultantUid,province,tx,info.prospect,pilot))D.fail(409,'Choose a verified, active NBC allocated to this province.');
     assignee=override.consultantUid;
    }else if(await eligible(existing,province,tx,info.prospect,pilot))assignee=existing;
    else {
     const rows=(await tx.get(db.collection(TEAM).orderBy('__name__').limit(101))).docs;
     if(rows.length>100)reason='Consultant directory requires review';
     else {
      const candidates=rows.filter(s=>s.data().uid===s.id&&s.data().active===true&&N.validProvinces(s.data().provinces)&&s.data().provinces.includes(province));
      const checked=await Promise.all(candidates.map(async s=>await eligible(s.id,province,tx,info.prospect,pilot)?s.id:null));
      cursorRef=doc('teyzaNbcRoutingCursors/'+hash(province));
      const cursor=await tx.get(cursorRef);
      assignee=chooseNext(checked.filter(Boolean),cursor.data()?.lastUid)||'';
      if(!assignee)reason='No active verified consultant in this province';
     }
    }
    if(assignee&&info.prospect&&assignee!==info.prospect.assignedTo&&outstanding(info.prospect)){
     if(override)D.fail(409,'Resolve reserved manual introductions and queued or sending messages before transferring this business.');
     assignee='';reason='Resolve reserved introduction or queued outreach before transfer';cursorRef=null;
    }
   }
   if(override&&!assignee)D.fail(409,reason||'Allocation is not available.');
   const at=clock();
   const next={kind,sourceId:id,ownerUid:info.ownerUid,prospectId:info.prospectId,
    province,manualProvince,assignedTo:assignee,reason,status:'open',
    sourceKey:work.key,priority:work.priority,dueAt:work.dueAt,createdAt:old?.createdAt||at};
   // Assignment belongs to the business, not a duplicated contact database.
   // Avoid reopening on our own writes, and retain all prior activity attribution.
   if(assignee&&info.prospect&&assignee!==info.prospect.assignedTo){
    const p=info.prospect;
    if(!Number.isSafeInteger(p.revision))D.fail(409,'Business revision requires review.');
    tx.update(doc(PROSPECT+'/'+info.prospectId),{assignedTo:assignee,revision:p.revision+1,updatedAt:at,lastActivityAt:at,lastActivityBy:override?.actorUid||'system_nbc_routing'});
    tx.set(doc(PROSPECT+'/'+info.prospectId+'/events/nbc_route_'+hash([kind,id,p.revision,assignee])),{type:'consultant_assigned',actorUid:override?.actorUid||'system_nbc_routing',previousAssignee:p.assignedTo||null,assignedTo:assignee,createdAt:at,note:override?.note||'Automatic provincial enquiry allocation'});
   }
   if(old&&Object.keys(next).every(k=>old[k]===next[k]))return {unchanged:true,assignedTo:assignee};
   tx.set(itemRef,{...next,updatedAt:at});
   if(cursorRef&&assignee)tx.set(cursorRef,{lastUid:assignee,updatedAt:at});
   // Count a work allocation, not a fabricated number of received messages.
   if(assignee&&(!old||old.assignedTo!==assignee||old.sourceKey!==work.key)&&!work.waiting)N.recordActivity(db,tx,{uid:assignee,id:info.prospectId||itemRef.id,eventId:hash([itemRef.id,work.key,assignee]),type:'nbc_enquiry_allocated',at});
   if(!old||old.assignedTo!==assignee||override)tx.set(doc('teyzaNbcRoutingAudit/'+crypto.randomUUID()),{taskId:itemRef.id,kind,sourceId:id,province,previousAssignee:old?.assignedTo||null,assignedTo:assignee||null,actorUid:override?.actorUid||'system_nbc_routing',reason:override?.note||reason||'Automatic allocation',createdAt:at});
   return {assignedTo:assignee,reason};
  });
 }
 async function verify(auth,item,tx){
  const control=await read(CONTROL,tx);
  if(control?.enabled!==true||!item||!kinds.includes(item.kind)||!validId(item.sourceId)||item.status==='closed')return null;
  const pilot=await pilotControl(control,tx);
  if(!pilot.ready)return null;
  const info=await source(item.kind,item.sourceId,tx);
  if(pilot.limited&&(!pilot.ids.length||((!pilot.team||!full(auth)||item.assignedTo)&&!pilot.ids.includes(item.assignedTo))||!reviewed(pilot,info?.prospect,info?.province)))return null;
  if(!info?.work||info.work.key!==item.sourceKey||info.ownerUid!==item.ownerUid||info.linkConflict&&!full(auth))return null;
  if(item.kind==='interest'&&(!Number.isSafeInteger(control.enabledAt)||info.data.createdAt<control.enabledAt||info.data.createdAt>clock()))return null;
  if(full(auth))return info;
  const scope=await nbc.scope(auth,tx);
  const province=info.prospect?info.province:item.manualProvince;
  if(!scope||item.assignedTo!==scope.uid||!scope.provinces.includes(province)||province!==item.province||scope.reviewedProvinceOnly&&!Pilot.locationReviewed(info.prospect,province))return null;
  if(info.prospect&&(info.prospectId!==item.prospectId||!nbc.allowed(scope,info.prospect)))return null;
  if(!info.prospect&&item.prospectId)return null;
  return info;
 }
 async function authorizeTicket(auth,ticketId,tx){
  const item=await read(WORK+'/'+taskId('support',ticketId),tx);
  const info=await verify(auth,item,tx);
  if(!info||item.kind!=='support'||item.status!=='open')D.fail(403,'This support request is not allocated to you or has changed. Refresh your work queue.');
  return info;
 }
 async function execute(auth,action,data={}){
  if(!full(auth)&&auth.teyzaAcquisitionAdmin!==true)D.fail(403,'Consultant workspace required.');
  if(action==='ops_acquisition_nbc_work'){
   if(!full(auth)&&!await nbc.scope(auth))D.fail(403,'Allocate your province before using the work queue.');
   const control=await read(CONTROL);
   if(control?.enabled!==true)return {enabled:false,items:[],next:null};
   let q=db.collection(WORK);
   if(!full(auth))q=q.where('assignedTo','==',auth.uid);
   else if(data.filter!=='all')q=q.where('assignedTo','==','');
   q=q.where('status','==','open').orderBy('__name__').limit(41);
   if(data.after)q=q.startAfter(D.id(data.after));
   const rows=(await q.get()).docs,items=[];
   for(const row of rows.slice(0,40)){
    const result=await db.runTransaction(async tx=>{
     const item=await read(row.ref.path,tx),info=await verify(auth,item,tx);
     if(!info||item.status!=='open'||full(auth)&&data.filter!=='all'&&item.assignedTo)return null;
     return {id:row.id,kind:item.kind,sourceId:item.sourceId,prospectId:info.prospectId,title:info.title,
      province:item.province,assignedTo:item.assignedTo,reason:item.reason,sourceKey:item.sourceKey,
      reasons:info.work.reasons,priority:info.work.priority,waiting:info.work.waiting===true,dueAt:info.work.dueAt,createdAt:item.createdAt};
    },{readOnly:true});
    if(result)items.push(result);
   }
   return {enabled:true,items,next:rows.length>40?rows[39].id:null};
  }
  if(action==='ops_acquisition_nbc_route'){
   if(!full(auth))D.fail(403,'Full Admin manages allocations.');
   const item=await read(WORK+'/'+D.id(data.id));
   if(!item||!kinds.includes(item.kind)||!validId(item.sourceId))D.fail(404,'Work item not found.');
   if(data.confirmed!==true)D.fail(422,'Confirm the business province and allocation.');
   return reconcile(item.kind,item.sourceId,{sourceKey:D.text(data.sourceKey,'work reference',64),consultantUid:data.consultantUid?D.id(data.consultantUid):null,province:data.province,note:D.text(data.note,'allocation reason',300),actorUid:auth.uid});
  }
  if(action==='ops_acquisition_nbc_reviewed'){
   return db.runTransaction(async tx=>{
    const ref=doc(WORK+'/'+D.id(data.id)),item=await read(ref.path,tx),info=await verify(auth,item,tx);
    if(!info||item.kind==='support'||item.status!=='open'||data.sourceKey!==item.sourceKey)D.fail(409,'Refresh the work item or use the support resolution action.');
    if(!item.assignedTo||data.confirmed!==true)D.fail(422,'Confirm completed review of an allocated work item.');
    // A future scheduled follow-up must not be hidden before its date.
    if(item.dueAt&&item.dueAt>clock())D.fail(409,'The follow-up is scheduled for a future time.');
    tx.update(ref,{status:'reviewed',reviewedAt:clock(),reviewedBy:auth.uid});
    tx.set(doc('teyzaNbcRoutingAudit/'+crypto.randomUUID()),{taskId:ref.id,actorUid:auth.uid,action:'reviewed',createdAt:clock()});
    return {saved:true};
   });
  }
  if(action==='ops_acquisition_nbc_thread'){
   const ticketId=D.id(data.ticketId);
   return db.runTransaction(async tx=>{
    const info=await authorizeTicket(auth,ticketId,tx);
    const rows=(await tx.get(db.collection('teyzaSupportTickets/'+ticketId+'/messages').orderBy('sequence','desc').limit(60))).docs;
    return {ticket:{id:ticketId,shopName:info.title,status:info.data.status,revision:info.data.revision||0,topic:info.work.reasons[0]},
     messages:rows.map(s=>{const m=s.data();return {id:s.id,sender:m.sender,text:m.text,createdAt:m.createdAt};}).reverse()};
   },{readOnly:true});
  }
  if(action==='ops_acquisition_nbc_resolve'){
   if(data.confirmed!==true)D.fail(422,'Confirm the enquiry has been resolved.');
   const id=D.id(data.ticketId),note=D.text(data.note,'resolution note',300);
   return db.runTransaction(async tx=>{
    const info=await authorizeTicket(auth,id,tx);
    if((info.data.revision||0)!==data.revision)D.fail(409,'A new message may have arrived. Refresh before resolving.');
    const at=clock(),ref=doc('teyzaSupportTickets/'+id);
    tx.update(ref,{status:'resolved',revision:data.revision+1,updatedAt:at,adminUnread:0});
    tx.set(doc(ref.path+'/internalNotes/'+crypto.randomUUID()),{note,authorUid:auth.uid,createdAt:at});
    tx.set(doc('teyzaNbcRoutingAudit/'+crypto.randomUUID()),{sourceId:id,actorUid:auth.uid,action:'support_resolved',createdAt:at});
    N.recordActivity(db,tx,{uid:auth.uid,id:info.prospectId||id,eventId:'resolved_'+data.revision,type:'help_resolved',at});
    return {saved:true};
   });
  }
  D.fail(404,'Unknown work action.');
 }
 async function runSweep(){
  const control=await read(CONTROL);
  if(control?.enabled!==true)return {idle:true};
  const pilot=await pilotControl(control);if(!pilot.ready||pilot.limited&&!pilot.ids.length)return {idle:true};
  const state=await read(SWEEP),kind=kinds.includes(state?.kind)?state.kind:kinds[0];
  const cursors={...state?.cursors};
  let q=db.collection(SOURCES[kind]).orderBy('__name__').limit(batchSize);
  if(validId(cursors[kind]))q=q.startAfter(cursors[kind]);
  const rows=(await q.get()).docs;
  for(const row of rows)await reconcile(kind,row.id);
  cursors[kind]=rows.length===batchSize?rows.at(-1).id:null;
  await doc(SWEEP).set({kind:kinds[(kinds.indexOf(kind)+1)%kinds.length],cursors,updatedAt:clock()});
  return {checked:rows.length,kind};
 }
 return {execute,reconcile,runSweep,authorizeTicket};
}
module.exports={actions,createWorkRouting,prospectWork,supportWork,interestWork,chooseNext,taskId};
