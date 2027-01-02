'use strict';
// Sends queued booking mail. The Zoho secret stays on the dedicated worker.
const COLLECTION='teyzaBookingOutboundEmail';
function createBookingMailWorker({db,send,clock=Date.now}){
 async function process(id){
  if(!/^[a-f0-9]{64}$/.test(id))return {status:'ignored'};
  const ref=db.doc(COLLECTION+'/'+id);
  const claimed=await db.runTransaction(async tx=>{
   const snap=await tx.get(ref);
   if(!snap.exists)return null;
   const job=snap.data();
   if(!['queued','failed'].includes(job.status)||(job.attempts||0)>=5)return null;
   tx.update(ref,{status:'sending',attempts:(job.attempts||0)+1,updatedAt:clock()});
   return job;
  });
  if(!claimed)return {status:'skipped'};
  try{
   const messageId=await send({recipient:claimed.recipient,subject:claimed.subject,body:claimed.body});
   await ref.set({status:'sent',providerMessageId:String(messageId),sentAt:clock(),updatedAt:clock(),lastError:''},{merge:true});
   return {status:'sent',messageId:String(messageId)};
  }catch(error){
   await ref.set({status:'failed',lastError:String(error.code||error.message||'send_failed').slice(0,80),updatedAt:clock()},{merge:true});
   console.error('TEYZA_BOOKING_EMAIL_FAILED',claimed.kind,claimed.orderId);
   return {status:'failed'};
  }
 }
 async function retryFailed(limit=20){
  const rows=await db.collection(COLLECTION).where('status','==','failed').limit(limit).get();
  const results=[];
  for(const row of rows.docs)results.push(await process(row.id));
  return {retried:results.length};
 }
 return {process,retryFailed};
}
module.exports={createBookingMailWorker,COLLECTION};
