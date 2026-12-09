// Single-click voucher email with persistent database-backed status.
const refreshTeyzaVoucherSend=(()=>{
 const button=$('send-disabled'), legacy=$('live-send-fields');
 const pending=new Set();
 let revision=0, readyKey='';
 legacy.hidden=true;
 $('campaign-open').hidden=true;
 const labels={ready:'Send',accepted:'Submitted to Zoho',attempting:'Sending…',unconfirmed:'Verification required',blocked:'Dispatch blocked',recorded:'Email sent (recorded)',locked:'Email already recorded',unavailable:'Email unavailable',checking:'Checking…'};
 const selection=()=>{
  const c=currentContact;
  if(!c||composerChannel!=='email')return null;
  const recipient=$('compose-to').value.trim().toLowerCase();
  if(!recipient||recipient!==String(c.info.email||'').trim().toLowerCase()||!$('compose-to').checkValidity())return null;
  return {c,seq:contactGeneration,g:generation,recipient,key:String(c.placeId)+'|'+recipient};
 };
 const current=s=>s.g===generation&&s.seq===contactGeneration&&currentContact===s.c&&composerChannel==='email'&&$('compose-to').value.trim().toLowerCase()===s.recipient;
 function apply(s,state){
  if(!current(s))return;
  legacy.hidden=true;
  $('campaign-open').hidden=true;
  button.textContent=labels[state]||labels.unavailable;
  button.disabled=state!=='ready';
  readyKey=state==='ready'?s.key:'';
 }
 async function refresh(){
  const n=++revision,s=selection();
  readyKey='';
  if(!s){if(composerChannel==='email'){button.disabled=true;button.textContent='Email unavailable';}return;}
  if(pending.has(s.key)){apply(s,'attempting');return;}
  apply(s,'checking');
  try{
   const result=await api('communications/queue',{action:'status',placeId:s.c.placeId,recipient:s.recipient});
   if(n===revision&&current(s))apply(s,result.state);
  }catch(e){
   if(n===revision&&current(s)){apply(s,'unavailable');handleError(e,'compose-status');}
  }
 }
 button.disabled=true;button.textContent='Checking…';
 $('compose-body').maxLength=2000;
 button.onclick=async()=>{
  const s=selection();
  if(!s||button.disabled||readyKey!==s.key||pending.has(s.key))return;
  const subject=$('compose-subject').value,body=$('compose-body').value;
  if(!subject.trim()||subject.length>300||!body.trim()||body.length>2000){
   $('compose-status').textContent='Check the subject and message (maximum 2,000 message characters).';return;
  }
  ++revision;pending.add(s.key);apply(s,'attempting');
  $('compose-status').textContent='Submitting to Zoho Campaigns…';
  try{
   const result=await api('communications/queue',{placeId:s.c.placeId,recipient:s.recipient,subject,body});
   if(result.state!=='accepted')throw Error('Campaigns did not confirm acceptance.');
   if(current(s)){$('compose-status').textContent='Zoho accepted the email for processing. Sending confirmation is pending.';apply(s,'accepted');}
  }catch(e){
   if(current(s)){apply(s,'unconfirmed');handleError(e,'compose-status');}
  }finally{
   pending.delete(s.key);
   if(current(s))await refresh();
  }
 };
 return refresh;
})();
