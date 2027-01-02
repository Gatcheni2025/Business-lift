'use strict';
// Sends queued lender booking emails through the existing Zoho Mail sender.
// A mail failure is recorded and does not change the booking or the chat.
function createLenderMailWorker({db,send,clock=Date.now}){
  async function process(id){
    if(!/^[A-Za-z0-9]{1,60}$/.test(id))return;
    const ref=db.doc('teyzaLenderOutboundEmail/'+id);
    const snap=await ref.get();
    if(!snap.exists||snap.data().status!=='queued')return;
    const job=snap.data();
    try{
      const providerId=await send({recipient:job.recipient,subject:job.subject,body:job.body});
      await ref.update({status:'sent',providerId:String(providerId||''),sentAt:clock()});
    }catch(error){
      await ref.update({status:'retry',error:String(error&&error.message||'send_failed').slice(0,180),updatedAt:clock()});
    }
  }
  return {process};
}
module.exports={createLenderMailWorker};
