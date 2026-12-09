// Installed after the ordinary composer. The server binds the recipient again
// to the chosen directory contact and reserves each place and address once.
$('send-disabled').onclick=()=>{
 if(!currentContact||composerChannel!=='email')return;
 $('live-send-fields').hidden=false;$('campaign-open').hidden=true;
 $('send-artwork').checked=false;
 $('send-artwork').closest('label').hidden=true;
 $('campaign-handoff').textContent='Send voucher email via Zoho Campaigns';
 $('compose-preview').textContent=draftText();$('compose-preview').hidden=false;
 $('compose-status').textContent='Review the recipient and message, then confirm permission to send.';
 $('live-send-fields').scrollIntoView({block:'nearest'});
};
$('campaign-handoff').onclick=async()=>{
 const c=currentContact,seq=contactGeneration,g=generation,button=$('campaign-handoff');
 if(!c||composerChannel!=='email'||button.disabled)return;
 const recipient=$('compose-to').value.trim(),subject=$('compose-subject').value,body=$('compose-body').value;
 const evidence=$('send-evidence').value.trim();
 if(!recipient||recipient.toLowerCase()!==String(c.info.email||'').trim().toLowerCase()||
    !$('compose-to').checkValidity()||!subject.trim()||!body.trim()||!$('send-attest').checked||evidence.length<3){
  $('compose-status').textContent='Use the selected business email, review the message and confirm the permission reference.';return;
 }
 const current=()=>g===generation&&seq===contactGeneration&&currentContact===c;
 button.disabled=true;
 try{
  const result=await api('communications/queue',{placeId:c.placeId,recipient,subject,body,evidence,attested:true,artwork:false});
  if(!current())return;
  if(result.state!=='accepted')throw Error('Campaigns did not confirm acceptance.');
  $('compose-status').textContent='Zoho Campaigns accepted this email for processing. Reference '+result.reference+'.';
  $('live-send-fields').hidden=true;
 }catch(e){if(current())handleError(e,'compose-status');}
 finally{button.disabled=false;}
};
