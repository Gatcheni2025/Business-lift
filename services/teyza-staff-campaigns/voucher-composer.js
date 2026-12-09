// Single-click voucher email. The server binds the selected directory address,
// checks recorded permission and reserves each place/address before submission.
// Provider acceptance is not a delivery or confirmed-sent receipt.
(function installVoucherSend(){
 const button=$('send-disabled'), legacy=$('live-send-fields');
 const pending=new Set(), submitted=new Set();
 legacy.hidden=true;
 $('campaign-open').hidden=true;
 button.textContent='Send';
 button.onclick=async()=>{
  const c=currentContact,seq=contactGeneration,g=generation;
  if(!c||composerChannel!=='email'||button.disabled)return;
  legacy.hidden=true;
  const recipient=$('compose-to').value.trim(),subject=$('compose-subject').value,body=$('compose-body').value;
  if(!recipient||recipient.toLowerCase()!==String(c.info.email||'').trim().toLowerCase()||
     !$('compose-to').checkValidity()||!subject.trim()||!body.trim()){
   $('compose-status').textContent='Check the selected business email, subject and message.';return;
  }
  const key=String(c.placeId)+'|'+recipient.toLowerCase();
  if(pending.has(key)||submitted.has(key))return;
  const current=()=>g===generation&&seq===contactGeneration&&currentContact===c;
  pending.add(key);button.disabled=true;button.textContent='Sending…';
  $('compose-status').textContent='Submitting to Zoho Campaigns…';
  try{
   const result=await api('communications/queue',{placeId:c.placeId,recipient,subject,body});
   if(result.state!=='accepted')throw Error('Campaigns did not confirm acceptance.');
   submitted.add(key);
   if(!current())return;
   button.textContent='Submitted to Zoho';
   $('compose-status').textContent='Zoho accepted the email for processing. Reference '+result.reference+'. Sending confirmation is pending.';
  }catch(e){
   if(current()){button.textContent='Send';handleError(e,'compose-status');}
  }finally{
   pending.delete(key);
   if(current())button.disabled=submitted.has(key);
  }
 };
})();
