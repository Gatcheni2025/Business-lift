'use strict';
const crypto=require('node:crypto');
const defaults=require('./seller-experience').defaults;
function notificationFor(kind,before,after,reference){
 if(kind==='listing'&&after?.status==='active'&&after.approvalStatus==='approved'&&after.identityVerified===true&&(!before||before.status!=='active'||before.approvalStatus!=='approved'||!before.identityVerified))return {
  ownerUid:after.sellerUid,category:'reviews',target:'verification',reference,title:after.identityVerified?'Your verified shop is live':'Your shop is live',
  body:'Shoppers can now find your shop on Teyza. Keep your shop photo, services and stock up to date.'};
 if(kind==='order'&&after&&(!before||before.status!==after.status))return {ownerUid:after.ownerUid,category:'orders',target:'orders',workspace:'seller',reference,
  title:before?'Order updated':'New order request',body:before?'An order status changed. Open your orders to see the latest details.':'A shopper has sent an order request. Open your orders to respond.'};
 if(kind==='shopper_order'&&before&&after&&before.status!==after.status&&after.shopperUid&&after.shopperUid!==after.ownerUid)
  return {ownerUid:after.shopperUid,category:'orders',target:'orders',workspace:'shopper',reference,
   title:'Your Teyza order has been updated',body:'Open your orders to see the latest status.'};
 if(kind==='message'&&after&&['shopper','owner'].includes(after.sender))return {
  category:'messages',target:'chat',reference,
  title:'New Teyza message',body:'A new message has arrived. Open Teyza to reply.'};
 if(kind==='stock'&&after?.status==='draft'&&Number.isInteger(after.stockQty)&&after.stockQty<=5&&
   (!before||before.stockQty>5||(after.stockQty===0&&before.stockQty>0)))return {ownerUid:after.ownerUid,category:'stock',target:'products',reference,
  title:after.stockQty===0?'Product sold out':'Stock running low',body:'Check your product stock and update your available quantities.'};
 if(kind==='verification'&&after&&(!before||before.status!==after.status||before.submissionId!==after.submissionId))return {
  ownerUid:after.ownerUid,category:'reviews',target:'verification',reference,title:({pending_review:'Selfie received',approved:'Owner verification approved',needs_new_photo:'New selfie needed',rejected:'Seller review update'})[after.status]||'Verification update',
  body:after.status==='pending_review'?'Your private selfie is awaiting an administrator’s review.':after.reviewNote||'Open owner verification for your review outcome.'};
 if(kind==='account'&&after&&(!before||before.approvalStatus!==after.approvalStatus||before.listingStatus!==after.listingStatus))return {
  ownerUid:after.uid,category:'reviews',target:'verification',reference,title:'Shop registration update',
  body:after.approvalStatus==='approved'?'Your owner account is approved. Your shop’s listing status is shown in your workspace.':'Open your workspace to check your shop registration status.'};
 return null;
}
function createNotifications({db,messaging,clock=Date.now}){
 async function queue(eventId,value){
  if(!value||!value.ownerUid||!Object.hasOwn(defaults,value.category))return;
  const uid=value.ownerUid;
  const ref=db.doc('teyzaSellerNotifications/'+uid+'/items/'+crypto.createHash('sha256').update(eventId).digest('hex'));
  await db.runTransaction(async tx=>{
   const [old,account,buyer,prefs]=await Promise.all([
     tx.get(ref),tx.get(db.doc('teyzaSellerAccounts/'+uid)),
     tx.get(db.doc('teyzaShopperProfiles/'+uid)),
     tx.get(db.doc('teyzaSellerNotificationPreferences/'+uid))]);
   if(old.exists||(!(account.exists&&account.data().uid===uid)&&
       !(['messages','orders','announcements'].includes(value.category)&&buyer.exists&&buyer.data().ownerUid===uid)))return;
   // Every order has a durable inbox entry. Preferences control its phone alert.
   if(!['orders','announcements'].includes(value.category)&&prefs.exists&&prefs.data().preferences?.[value.category]===false)return;
   tx.set(ref,{...value,read:false,createdAt:clock(),pushStatus:'pending'});
  });
 }
 async function finish(ref,n,status){
  await db.runTransaction(async tx=>{
   const row=await tx.get(ref);
   if(!row.exists||['sent','disabled','no_device','failed'].includes(row.data().pushStatus))return;
   const campaign=n.broadcastId?await tx.get(db.doc('teyzaNotificationBroadcasts/'+n.broadcastId)):null;
   tx.update(ref,{pushStatus:status,pushAt:clock()});
   if(campaign?.exists){
    const key=status==='sent'?'providerAccepted':status==='failed'?'failed':'skipped';
    tx.update(campaign.ref,{[key]:(campaign.data()[key]||0)+1});
   }
  });
 }
 async function deliver(ref){
  const snapshot=await ref.get();if(!snapshot.exists)return;
  const n=snapshot.data();if(['sent','disabled','no_device','failed'].includes(n.pushStatus))return;
  if(n.broadcastId){const control=await db.doc('teyzaNotificationBroadcastControl/control').get();if(control.data()?.enabled!==true){await finish(ref,n,'disabled');return;}}
  const prefs=await db.doc('teyzaSellerNotificationPreferences/'+n.ownerUid).get();
  if(prefs.exists&&prefs.data().preferences?.[n.category]===false){await finish(ref,n,'disabled');return;}
  const result=await db.collection('teyzaMobileDevices').where('ownerUid','==',n.ownerUid).limit(20).get();
  const devices=result.docs.filter(d=>d.data().token&&d.data().expiresAt>clock());
  if(!devices.length){await finish(ref,n,'no_device');return;}
  // Lock-screen text deliberately excludes shop names, messages, selfie results and customer details.
  const title=n.category==='announcements'?'Teyza announcement':n.category==='orders'?(n.title==='New order request'?'New Teyza order':'Teyza order update'):n.category==='messages'?'New Teyza message':'Teyza update';
  const response=await messaging.sendEachForMulticast({tokens:devices.map(d=>d.data().token),notification:{title,body:n.category==='announcements'?n.title+': '+n.body:n.category==='orders'?'Open Teyza to view your order.':'Open Teyza to read the new message or update.'},
   data:{target:n.target,ownerUid:n.ownerUid,notificationId:ref.id,...(n.workspace?{workspace:n.workspace}:{})},android:{priority:'high',notification:{tag:ref.id,sound:'default',defaultVibrateTimings:true}},
   apns:{headers:{'apns-collapse-id':ref.id},payload:{aps:{sound:'default'}}}});
  let retry=false;
  for(let i=0;i<response.responses.length;i++){
   const r=response.responses[i];if(r.success)continue;
   if(['messaging/invalid-registration-token','messaging/registration-token-not-registered'].includes(r.error?.code)){
    // Don't invalidate a token that was reassigned/refreshed while the send was in flight.
    await db.runTransaction(async tx=>{const current=await tx.get(devices[i].ref);
     if(current.exists&&current.data().ownerUid===n.ownerUid&&current.data().token===devices[i].data().token)
      tx.update(devices[i].ref,{ownerUid:'',token:'',expiresAt:0});});
   }else retry=true;
  }
  if(retry)throw new Error('TEYZA_NOTIFICATION_RETRY');
  await finish(ref,n,response.responses.some(r=>r.success)?'sent':'failed');
 }
 return {queue,deliver};
}
module.exports={notificationFor,createNotifications};
