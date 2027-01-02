'use strict';
const crypto=require('node:crypto');
const {createNotifications}=require('./notifications');
const {ensureInvoice,invoiceText}=require('./booking-invoice');

function paymentNotice(order,reference){
 const paid=order.paymentStatus==='paid'||order.paymentStatus==='test_paid';
 if(!paid||!order.ownerUid)return null;
 const test=order.paymentStatus==='test_paid';
 return {ownerUid:order.ownerUid,category:'orders',target:'orders',reference,
  title:test?'Teyza test payment received':'Teyza payment received',
  body:test
   ?'A shopper completed a Paystack test payment. Open Orders to see the booking and invoice.'
   :'A shopper payment was verified by Paystack. Open Orders to see the booking and invoice.'};
}

function validEmail(value){
 const email=String(value||'').trim().toLowerCase();
 return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)?email:'';
}

function createOrderPaymentNotify({db,clock=Date.now}={}){
 const notifications=createNotifications({db,messaging:{sendEachForMulticast:async()=>({responses:[]})},clock});
 async function queue(id,payload){
  const ref=db.doc('teyzaBookingOutboundEmail/'+id);
  const existing=await ref.get();
  if(existing.exists&&['queued','sending','sent'].includes(existing.data().status))return existing.data().status;
  if(!payload.recipient){
   await ref.set({...payload,status:'no_recipient',updatedAt:clock()});
   return 'no_recipient';
  }
  await ref.set({...payload,status:'queued',attempts:existing.exists?existing.data().attempts||0:0,createdAt:existing.exists?existing.data().createdAt:clock(),updatedAt:clock()});
  return 'queued';
 }
 async function notify(orderId,order){
  const notice=paymentNotice(order,orderId);
  if(!notice)return {notified:false};
  await notifications.queue('payment:'+orderId+':'+order.paymentReference,notice);
  let invoice=null;
  try{invoice=await ensureInvoice({db,orderId,order,clock});}
  catch(error){console.error('TEYZA_INVOICE_FAILED',orderId,error.code||error.message);}
  const accountSnap=await db.doc('teyzaSellerAccounts/'+order.ownerUid).get();
  const account=accountSnap.exists?accountSnap.data():null;
  const body=invoice?invoiceText(invoice):'Your Teyza booking payment was verified. Open the app to see the booking.';
  const jobs=[
   {kind:'borrower_invoice',recipient:validEmail(order.shopperEmail),subject:invoice?'Teyza invoice '+invoice.invoiceNumber:'Teyza booking confirmation',body},
   {kind:'seller_invoice',recipient:validEmail(account?.ownerEmail||account?.email),subject:invoice?'Teyza invoice copy '+invoice.invoiceNumber:'Teyza payment received',body:(invoice?'A borrower payment was verified. Invoice copy:\n\n':'A borrower payment was verified.\n\n')+body}
  ];
  const results={};
  for(const job of jobs){
   const id=crypto.createHash('sha256').update(job.kind+':'+orderId+':'+order.paymentReference).digest('hex');
   results[job.kind]=await queue(id,{...job,ownerUid:order.ownerUid,shopperUid:order.shopperUid,orderId,invoiceNumber:invoice?.invoiceNumber||'',reference:order.paymentReference||''});
  }
  return {notified:true,invoiceNumber:invoice?.invoiceNumber||null,email:results};
 }
 return {notify,paymentNotice};
}
module.exports={createOrderPaymentNotify,paymentNotice};
