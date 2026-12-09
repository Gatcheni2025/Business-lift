// Staff-confirmed WhatsApp activity. Reuses the existing operations/event ledger.
// This control never sends, opens WhatsApp, creates permission or claims delivery.
const refreshTeyzaWhatsAppSent=(()=>{
 const box=document.createElement('div');box.id='teyza-whatsapp-manual-actions';box.style.cssText='display:none;margin:12px 0;padding:12px;border:1px solid #d1d5db;border-radius:8px';
 const title=document.createElement('strong');title.textContent='Manual WhatsApp tracking';
 const help=document.createElement('p');help.setAttribute('role','status');
 const mark=document.createElement('button');mark.id='teyza-mark-whatsapp-sent';mark.type='button';mark.className='primary';mark.textContent='Mark WhatsApp as sent';mark.disabled=true;
 box.append(title,help,mark);$('compose-status').before(box);
 const pending=new Set();
 const uncertain=new WeakSet();
 const actions=c=>new Set(c?.state?.actions||[]);
 const isCurrent=(c,seq,g)=>c===currentContact&&seq===contactGeneration&&g===generation;
 function refresh(){
  const c=currentContact,a=actions(c),visible=!!c&&composerChannel==='whatsapp';
  const sent=a.has('whatsapp_sent'),blocked=a.has('opt_out')||c?.state?.trackedByOther===true;
  box.style.display=visible?'block':'none';
  mark.disabled=!visible||blocked||sent||!a.has('whatsapp_consent')||pending.has(c?.placeId)||uncertain.has(c);
  mark.textContent=sent?'WhatsApp sent (recorded)':pending.has(c?.placeId)?'Saving…':'Mark WhatsApp as sent';
  help.textContent=sent?'WhatsApp introduction recorded by staff. No provider delivery confirmation.':blocked?'Further outreach is blocked.':uncertain.has(c)?'Record status could not be verified. Reopen this business before recording again.':pending.has(c?.placeId)?'Saving the actual sent-chat reference…':!a.has('whatsapp_consent')?'Use Record outcome to record actual WhatsApp permission before recording a sent message.':'After sending a permitted message manually, check the actual WhatsApp chat and record it here.';
 }
 mark.onclick=async()=>{
  refresh();
  const c=currentContact,seq=contactGeneration,g=generation;
  if(!c||mark.disabled||composerChannel!=='whatsapp')return;
  const name=String(c.state?.entry?.name||c.entry?.name||'this business');
  const value=globalThis.prompt?.('Check the actual sent WhatsApp chat for '+name+'. Enter the sent message date/time or reference (not the message body). Click OK only if the permitted message was actually sent; Cancel otherwise.');
  if(typeof value!=='string')return;
  const evidence=value.trim();
  if(evidence.length<3||evidence.length>160||/[\x00-\x1f\x7f]/.test(evidence)){help.textContent='Enter the actual sent message date/time or reference (3–160 characters).';return;}
  if(!isCurrent(c,seq,g)||composerChannel!=='whatsapp')return;
  refresh();if(mark.disabled)return;
  pending.add(c.placeId);refresh();
  let saved=false;
  try{
   const result=await api('operations/event',{placeId:c.placeId,action:'whatsapp_sent',evidence,attested:true});
   if(result?.recorded!==true)throw Error('WhatsApp record not confirmed.');
   saved=true;
   if(isCurrent(c,seq,g))c.state={...c.state,actions:[...new Set([...(c.state?.actions||[]),'whatsapp_sent'])]};
  }catch(e){
   // An ambiguous response must be checked against the authoritative ledger,
   // not counted as a send or automatically retried.
   if(isCurrent(c,seq,g))uncertain.add(c);
  }
  if(isCurrent(c,seq,g)){
   try{
    const state=await api('operations/details',{placeId:c.placeId});
    if(isCurrent(c,seq,g)){
     if(!state||!Array.isArray(state.actions)||state.entry?.placeId!==c.placeId)throw Error('Unexpected activity status.');
     // Preserve a confirmed record even if a stale read follows the save.
     c.state=saved?{...state,actions:[...new Set([...state.actions,'whatsapp_sent'])]}:state;
     uncertain.delete(c);
     renderContactState();
    }
   }catch(e){
    if(isCurrent(c,seq,g)&&!saved)uncertain.add(c);
   }
  }
  pending.delete(c.placeId);
  if(isCurrent(c,seq,g)){
   refresh();
   if(composerChannel==='whatsapp'){
    await refreshTeyzaVoucherSend();
    if(actions(c).has('whatsapp_sent'))$('compose-status').textContent='WhatsApp sent (recorded). No message was sent by Teyza.';
    else if(uncertain.has(c))$('compose-status').textContent='Could not verify the record. Reopen this business before trying again.';
    else $('compose-status').textContent='WhatsApp record not saved. Check actual permission and the sent chat.';
   }
  }else refresh();
 };
 return refresh;
})();
