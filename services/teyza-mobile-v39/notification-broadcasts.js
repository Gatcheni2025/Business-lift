'use strict';
const crypto=require('node:crypto'),D=require('./domain'),{recentAdmin}=require('./seller-experience');
const actions=new Set(['ops_broadcast_list','ops_broadcast_create']);
const CONTROL='teyzaNotificationBroadcastControl/control',JOBS='teyzaNotificationBroadcasts';
const audiences=new Set(['all','shoppers','sellers']);
const phases=audience=>audience==='all'?['shoppers','sellers']:[audience];
const sources={shoppers:'teyzaShopperProfiles',sellers:'teyzaSellerAccounts'};
const validUid=uid=>typeof uid==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(uid);
function content(data){
 if(!audiences.has(data.audience)||data.confirmed!==true||data.kind!=='service')
  D.fail(422,'Choose the audience and confirm a non-promotional service announcement.');
 const title=D.text(data.title,'announcement title',70),body=D.text(data.body,'announcement message',180);
 // Service notices only: no external links or control characters.
 if(/[\u0000-\u001f\u007f]/.test(title+body)||/(?:https?:|www\.|wa\.me\/)/i.test(title+body))
  D.fail(422,'Use plain text with no links or control characters.');
 return {title,body,audience:data.audience,kind:'service'};
}
function createBroadcasts({db,clock=Date.now,rate=async()=>{},getAuthUser=async()=>null,batchSize=40}){
 const control=db.doc(CONTROL),jobRef=id=>db.doc(JOBS+'/'+id);
 async function execute(auth,action,data={}){
  recentAdmin(auth,clock);
  if(action==='ops_broadcast_list'){
   const [c,rows]=await Promise.all([control.get(),db.collection(JOBS).orderBy('createdAt','desc').limit(30).get()]);
   return {enabled:c.data()?.enabled===true,broadcasts:rows.docs.map(row=>({id:row.id,...row.data()}))};
  }
  if(action!=='ops_broadcast_create')D.fail(404,'Unknown broadcast action.');
  const value=content(data),requestId=D.id(data.requestId);
  const id=crypto.createHash('sha256').update(auth.uid+':'+requestId).digest('hex'),ref=jobRef(id);
  await rate(auth.uid,'notification-broadcast',6,86400000);
  return db.runTransaction(async tx=>{
   const [c,old]=await Promise.all([tx.get(control),tx.get(ref)]);
   if(old.exists){
    const r=old.data();
    if(Object.keys(value).some(k=>r[k]!==value[k]))D.fail(409,'This request already exists with different wording.');
    return {id,status:r.status,alreadyQueued:true};
   }
   if(c.data()?.enabled!==true)D.fail(503,'Broadcast sending is not enabled.');
   if(c.data().activeId)D.fail(409,'A broadcast is already being queued.');
   const now=clock();
   if(c.data().lastCreatedAt&&now-c.data().lastCreatedAt<600000)
    D.fail(429,'Wait at least ten minutes between service announcements.');
   tx.set(ref,{...value,createdBy:auth.uid,createdAt:now,status:'queued',
    phase:0,cursor:null,scanned:0,queued:0,providerAccepted:0,skipped:0,failed:0});
   tx.set(control,{activeId:id,lastCreatedAt:now},{merge:true});
   return {id,status:'queued'};
  });
 }
 async function enqueue(id,uid,phase,cursor){
  if(!validUid(uid))return;
  let user;
  try{user=await getAuthUser(uid);}catch(e){if(e.code==='auth/user-not-found')return;throw e;}
  if(!user||user.uid!==uid||user.disabled||user.customClaims?.teyzaAdmin||
    user.customClaims?.teyzaAcquisitionAdmin||user.customClaims?.teyzaSupportAgent)return;
  const ref=jobRef(id),item=db.doc('teyzaSellerNotifications/'+uid+'/items/'+
    crypto.createHash('sha256').update('broadcast:'+id).digest('hex'));
  await db.runTransaction(async tx=>{
   const [c,j,existing,profile,deletion]=await Promise.all([
    tx.get(control),tx.get(ref),tx.get(item),
    tx.get(db.doc(sources[phase]+'/'+uid)),
    tx.get(db.doc('teyzaAccountDeletionRequests/'+uid))]);
   const job=j.data(),person=profile.data();
   if(c.data()?.enabled!==true||c.data()?.activeId!==id||job?.status!=='queued'||
     phases(job.audience)[job.phase]!==phase||job.cursor!==cursor||
     existing.exists||!profile.exists||person?.deletionPending===true||
     (phase==='shoppers'?person?.ownerUid!==uid:person?.uid!==uid)||
     (deletion.exists&&deletion.data().status!=='completed'))return;
   tx.set(item,{ownerUid:uid,category:'announcements',target:'notifications',
     reference:id,broadcastId:id,title:job.title,body:job.body,createdAt:clock(),read:false,pushStatus:'pending'});
   tx.update(ref,{queued:job.queued+1});
  });
 }
 async function runBatch(){
  const c=await control.get(),id=c.data()?.activeId;
  if(c.data()?.enabled!==true||!validUid(id))return {idle:true};
  const ref=jobRef(id),snap=await ref.get(),job=snap.data();
  if(!snap.exists||job.status!=='queued'||!audiences.has(job.audience))return {idle:true};
  const phase=phases(job.audience)[job.phase];
  if(!phase)return {idle:true};
  let q=db.collection(sources[phase]).orderBy('__name__').limit(batchSize);
  if(job.cursor)q=q.startAfter(job.cursor);
  const rows=await q.get();
  for(const row of rows.docs)await enqueue(id,row.id,phase,job.cursor);
  await db.runTransaction(async tx=>{
   const [latestControl,latest]=await Promise.all([tx.get(control),tx.get(ref)]);
   const now=latest.data();
   if(latestControl.data()?.enabled!==true||latestControl.data()?.activeId!==id||
      now?.status!=='queued'||now.phase!==job.phase||now.cursor!==job.cursor)return;
   const done=rows.docs.length<batchSize,final=done&&job.phase+1>=phases(job.audience).length;
   tx.update(ref,{scanned:now.scanned+rows.docs.length,
     phase:done?job.phase+1:job.phase,cursor:done?null:rows.docs.at(-1).id,
     ...(final?{status:'queued_complete',queuedCompletedAt:clock()}: {})});
   if(final)tx.set(control,{activeId:null},{merge:true});
  });
  return {processed:rows.docs.length};
 }
 return {execute,runBatch};
}
module.exports={actions,createBroadcasts,content};
