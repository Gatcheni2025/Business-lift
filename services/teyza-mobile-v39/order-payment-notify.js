'use strict';
const crypto=require('node:crypto');
const {createNotifications}=require('./notifications');
const {createZohoSmtp}=require('./zoho-smtp');

function paymentNotice(order,reference){
 const paid=order.paymentStatus==='paid'||order.paymentStatus==='test_paid';
 if(!paid||!order.ownerUid)return null;
 const test=order.paymentStatus==='test_paid';
 return {ownerUid:order.ownerUid,category:'orders',target:'orders',reference,
  title:test?'Teyza test payment received':'Teyza payment received',
  body:test
   ?'A shopper completed a Paystack test payment. Open Orders to see the booking details.'
   :'A shopper payment was verified by Paystack. Open Orders to see the booking details.'};
}

function validEmail(value){
 const email=String(value||'').trim().toLowerCase();
 return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)?email:'';
}

function bookingText(order,audience){
 const amount='R'+(((order.totalCents||0)/100).toFixed(2));
 const lines=[
  audience==='seller'?'A Teyza booking payment was verified.':'Your Teyza booking payment was verified.',
  'Shop: '+(order.shopName||'Teyza shop'),
  'Borrower: '+(order.shopperName||'Shopper'),
  'Items: '+((order.items||[]).map(item=>item.name+' x'+item.quantity).join(', ')||'See the app'),
  'Needed on: '+(order.neededOn||order.period||''),
  'Fulfilment: '+(order.mode==='delivery'?'Delivery':'Collection'),
  order.mode==='delivery'?'Delivery address: '+(order.address||''):'',
  order.mode==='delivery'?'Delivery fee: R'+(((order.deliveryFeeCents||0)/100).toFixed(2)):'Collection fee: R0.00',
  Number.isFinite(order.distanceKm)?'Distance: '+order.distanceKm+' km':'',
  'Amount: '+amount,
  'Paystack reference: '+(order.paymentReference||''),
  'Payment status: '+(order.paymentStatus||''),
  order.paymentStatus==='test_paid'?'This was a Paystack test payment. No real funds were collected.':''
 ];
 return lines.filter(Boolean).join('\n');
}

function createOrderPaymentNotify({db,clock=Date.now,sendEmail=null,smtp=createZohoSmtp()}={}){
 const notifications=createNotifications({db,messaging:{sendEachForMulticast:async()=>({responses:[]})},clock});
 const deliver=sendEmail|| (smtp?message=>smtp.send(message):null);
 async function sendOne(id,payload){
  const ref=db.doc('teyzaSellerPaymentEmails/'+id);
  if(!payload.to){await ref.set({...payload,status:'no_recipient',updatedAt:clock()},{merge:true});return 'no_recipient';}
  if(typeof deliver!=='function'){await ref.set({...payload,status:'not_configured',updatedAt:clock()},{merge:true});return 'not_configured';}
  try{
   await deliver({to:payload.to,subject:payload.subject,text:payload.text});
   await ref.set({...payload,status:'sent',sentAt:clock(),updatedAt:clock(),lastError:''},{merge:true});
   return 'sent';
  }catch(error){
   const attempts=(payload.attempts||0)+1;
   await ref.set({...payload,status:'failed',attempts,lastError:String(error.code||error.message||'send_failed').slice(0,80),updatedAt:clock()},{merge:true});
   console.error('TEYZA_ORDER_EMAIL_FAILED',payload.kind,payload.orderId,attempts);
   return 'failed';
  }
 }
 async function notify(orderId,order){
  const notice=paymentNotice(order,orderId);
  if(!notice)return {notified:false};
  await notifications.queue('payment:'+orderId+':'+order.paymentReference,notice);
  try{await retryFailed();}catch(error){console.error('TEYZA_ORDER_EMAIL_RETRY_FAILED',error.code||error.message);}
  const accountSnap=await db.doc('teyzaSellerAccounts/'+order.ownerUid).get();
  const account=accountSnap.exists?accountSnap.data():null;
  const sellerTo=validEmail(account?.ownerEmail||account?.email);
  const borrowerTo=validEmail(order.shopperEmail);
  const jobs=[
   {kind:'seller_payment',to:sellerTo,subject:'Teyza payment received',text:bookingText(order,'seller')},
   {kind:'borrower_confirmation',to:borrowerTo,subject:'Teyza booking confirmation',text:bookingText(order,'borrower')}
  ];
  const results={};
  for(const job of jobs){
   const id=crypto.createHash('sha256').update(job.kind+':'+orderId+':'+order.paymentReference).digest('hex');
   const existing=await db.doc('teyzaSellerPaymentEmails/'+id).get();
   if(existing.exists&&existing.data().status==='sent'){results[job.kind]='sent';continue;}
   results[job.kind]=await sendOne(id,{...job,ownerUid:order.ownerUid,orderId,reference:order.paymentReference||'',
    amountCents:order.totalCents||0,paymentStatus:order.paymentStatus,attempts:existing.exists?existing.data().attempts||0:0,createdAt:existing.exists?existing.data().createdAt:clock()});
  }
  return {notified:true,email:results};
 }
 async function retryFailed(limit=20){
  const rows=await db.collection('teyzaSellerPaymentEmails').where('status','==','failed').limit(limit).get();
  const retried=[];
  for(const row of rows.docs){
   const data=row.data();
   if((data.attempts||0)>=5)continue;
   retried.push(await sendOne(row.id,data));
  }
  return {retried:retried.length};
 }
 return {notify,retryFailed,paymentNotice};
}
module.exports={createOrderPaymentNotify,paymentNotice};
