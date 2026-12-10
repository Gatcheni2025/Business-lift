// Staff-confirmed WhatsApp activity. Reuses the existing operations/event ledger.
// Never sends or claims delivery. Only records explicitly attested actual permission and actual sent activity.
function teyzaWhatsAppWelcome(state={}){
 const clean=(v,fallback,n)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069*_~`]/g,' ').replace(/\s+/g,' ').trim().slice(0,n)||fallback:fallback;
 const name=clean(state.entry?.name,'Business Owner',120),area=clean(state.entry?.area,'your area',80),consultant=clean(state.consultantName,'Teyza Business Development Team',100);
 const greeting=name==='Business Owner'?'Hello Business Owner 👋':'Hello '+name+' Team 👋';
 const intro=consultant==='Teyza Business Development Team'?'We represent Teyza SA.':'My name is '+consultant+' from Teyza SA.';
 return [greeting,'',intro+' We connect South African businesses with their communities.',
  'Your business is already discoverable on the Teyza business directory. We would love to help you reach more customers in '+area+'.','',
  '🎁 *WELCOME OFFER: 12 MONTHS FREE BUSINESS LISTING*',
  'Claim a *R1,188 voucher* (normally R99 per month), subject to eligibility, approval and redemption.','',
  '*With Teyza, you can:*','✅ Increase your visibility within your community.','✅ Connect directly with local customers.',
  '✅ Explore online selling and wholesale opportunities.','✅ Support local trade and small-business growth.','',
  '📲 *Download the Teyza App:*','Android: https://teyza.co.za/a.html','iPhone: https://teyza.co.za/i.html','',
  'Reply *YES* for assistance or *NO* if you prefer not to receive further marketing communications.','',
  'Kind regards,',consultant,'Business Development Team','*TEYZA SA (PTY) LTD*','☎️ 031 566 1165','📧 support@teyza.co.za'].join('\n');
}
const refreshTeyzaWhatsAppSent=(()=>{
 const box=document.createElement('div');box.id='teyza-whatsapp-manual-actions';box.style.cssText='display:none;margin:12px 0;padding:12px;border:1px solid #d1d5db;border-radius:8px';
 const title=document.createElement('strong');title.textContent='Manual WhatsApp tracking';
 const help=document.createElement('p');help.setAttribute('role','status');
 const mark=document.createElement('button');mark.id='teyza-mark-whatsapp-sent';mark.type='button';mark.className='primary';mark.textContent='Mark WhatsApp as sent';mark.disabled=true;
 const copy=document.createElement('button');copy.id='teyza-copy-whatsapp';copy.type='button';copy.textContent='Copy WhatsApp message';copy.disabled=true;
 const preview=document.createElement('textarea');preview.id='teyza-whatsapp-preview';preview.readOnly=true;preview.rows=7;preview.style.cssText='width:100%;resize:vertical';preview.setAttribute('aria-label','WhatsApp message preview');
 const openChat=document.createElement('button');openChat.id='teyza-open-whatsapp';openChat.type='button';openChat.textContent='Send via WhatsApp Desktop';openChat.disabled=true;
 const webChat=document.createElement('button');webChat.id='teyza-open-whatsapp-web';webChat.type='button';webChat.textContent='WhatsApp Web';webChat.disabled=true;
 box.append(title,help,preview,copy,openChat,webChat,mark);$('compose-status').before(box);
 const pending=new Set();
 const uncertain=new WeakSet();
 const actions=c=>new Set(Array.isArray(c?.state?.actions)?c.state.actions:[]);
 const waNumber=c=>{
  // A generic telephone number is never evidence of a WhatsApp account.
  const info=c?.info||{},raw=info.whatsappNumber??info.whatsapp;
  if(info.whatsappVerified!==true||typeof raw!=='string')return '';
  let n=raw.trim().replace(/[\s().-]/g,'');
  if(/^0[1-9]\d{8}$/.test(n))n='27'+n.slice(1);
  else if(n.startsWith('+'))n=n.slice(1);
  else if(n.startsWith('00'))n=n.slice(2);
  return /^[1-9]\d{6,14}$/.test(n)?n:'';
 };
 const draft=c=>teyzaWhatsAppWelcome({...c.state,entry:c.state?.entry||c.entry});
 const isCurrent=(c,seq,g)=>c===currentContact&&seq===contactGeneration&&g===generation;
 function refresh(){
  const c=currentContact,a=actions(c),visible=!!c;
  const sent=a.has('whatsapp_sent')||c?.state?.channelStatus?.whatsappSent===true,blocked=a.has('opt_out')||c?.state?.channelStatus?.optOut===true||c?.state?.trackedByOther===true;
  box.style.display=visible?'block':'none';
  mark.disabled=!visible||!c?.placeId||blocked||sent||pending.has(c?.placeId)||uncertain.has(c);
  copy.disabled=!visible||!c.placeId||blocked||sent||pending.has(c?.placeId)||uncertain.has(c);
  openChat.disabled=webChat.disabled=mark.disabled||!a.has('whatsapp_consent')||!waNumber(c);
  preview.value=visible?draft(c):'';preview.hidden=!visible||composerChannel==='whatsapp';
  if(visible&&composerChannel==='whatsapp'){
   const body=$('compose-body'),main=$('send-disabled');
   if(body){body.readOnly=true;body.value=draft(c);}
   if(main){main.textContent='Send via WhatsApp Desktop';main.disabled=openChat.disabled;}
  }
  mark.textContent=sent?'WhatsApp sent (recorded)':pending.has(c?.placeId)?'Saving…':'Mark WhatsApp as sent';
  help.textContent=sent?'WhatsApp introduction recorded by staff. No provider delivery confirmation.':blocked?(c?.state?.trackedByOther?'Another staff member is tracking this business.':'Business opted out; further outreach is blocked.'):uncertain.has(c)?'Record status could not be verified. Reopen this business before recording again.':pending.has(c?.placeId)?'Saving the actual sent-chat reference…':!a.has('whatsapp_consent')?'Mark WhatsApp as sent is available. If the permitted message was already sent, enter the genuine prior permission reference and actual sent-chat reference. To open a prepared chat, record actual permission first using Record outcome.':'Use the official Teyza WhatsApp account. '+(waNumber(c)?'Open the verified business chat or copy the draft.':'No verified WhatsApp number; copy the draft only for an independently verified recipient.')+' After sending a permitted message manually, check the actual chat and record it here.';
 }
 copy.onclick=async()=>{
  refresh();const c=currentContact,seq=contactGeneration,g=generation;
  if(!c||copy.disabled)return;
  const internalOnly=!actions(c).has('whatsapp_consent')||!waNumber(c);
  if(internalOnly&&(typeof globalThis.confirm!=='function'||!globalThis.confirm('Copy the WhatsApp draft for internal preparation only? Verify the recipient and marketing permission before sending.')))return;
  if(!isCurrent(c,seq,g))return;refresh();if(copy.disabled)return;
  try{
   if(!globalThis.navigator?.clipboard?.writeText)throw Error('Clipboard unavailable');
   await globalThis.navigator.clipboard.writeText(draft(c));
   if(isCurrent(c,seq,g))help.textContent=internalOnly?'Internal WhatsApp draft copied. No message or permission recorded.':'WhatsApp draft copied. Use the official Teyza account. No message has been sent.';
  }catch{
   if(isCurrent(c,seq,g))help.textContent='Clipboard unavailable. Copy the displayed message manually.';
  }
 };
 function open(web=false){
  refresh();const c=currentContact;
  if(!c||openChat.disabled)return;
  const number=waNumber(c);if(!number)return;
  if(typeof globalThis.open!=='function'){help.textContent='Use the verified recipient in the official Teyza WhatsApp account.';return;}
  const text=encodeURIComponent(draft(c));
  const url=web===true?'https://wa.me/'+number+'?text='+text:'whatsapp://send?phone='+number+'&text='+text;
  globalThis.open(url,'_blank','noopener,noreferrer');
  help.textContent=web===true?'Review the prepared chat and send manually from the official Teyza account.':'Allow the browser to open WhatsApp Desktop. Review the prepared chat and press Send yourself. If Desktop does not open, use WhatsApp Web or paste the copied draft into the verified chat.';
 }
 openChat.onclick=()=>open(false);
 webChat.onclick=()=>open(true);
 mark.onclick=async()=>{
  refresh();
  const c=currentContact,seq=contactGeneration,g=generation;
  if(!c||mark.disabled)return;
  const name=String(c.state?.entry?.name||c.entry?.name||'this business');
  let permissionEvidence=null;
  if(!actions(c).has('whatsapp_consent')){
   const actual=globalThis.prompt?.('For '+name+', enter the reference or date/time of genuine WhatsApp marketing permission obtained BEFORE the message was sent. Do not enter private message contents. Cancel if permission was not obtained.');
   if(typeof actual!=='string')return;
   permissionEvidence=actual.trim();
   if(permissionEvidence.length<3||permissionEvidence.length>160||/[\x00-\x1f\x7f]/.test(permissionEvidence)){help.textContent='Enter a valid reference for genuine prior WhatsApp permission.';return;}
   if(typeof globalThis.confirm!=='function'||!globalThis.confirm('Confirm this business gave genuine WhatsApp permission before the message was sent, and that the permission evidence is retained securely. A listed phone number alone is not permission.'))return;
  }
  const value=globalThis.prompt?.('Check the actual sent chat from the official Teyza WhatsApp account for '+name+'. Enter the sent message date/time or reference (not the message body). Click OK only if the permitted message was actually sent; Cancel otherwise.');
  if(typeof value!=='string')return;
  const evidence=value.trim();
  if(evidence.length<3||evidence.length>160||/[\x00-\x1f\x7f]/.test(evidence)){help.textContent='Enter the actual sent message date/time or reference (3–160 characters).';return;}
  if(!isCurrent(c,seq,g))return;
  refresh();if(mark.disabled)return;
  pending.add(c.placeId);refresh();
  let saved=false,stage='sent';
  try{
   if(permissionEvidence!==null){
    stage='permission';
    // The existing authenticated server action independently enforces ownership,
    // opt-outs, duplicate records and actual activity evidence.
    const permission=await api('operations/event',{placeId:c.placeId,action:'whatsapp_consent',evidence:permissionEvidence,attested:true});
    if(permission?.recorded!==true)throw Error('WhatsApp permission record not confirmed.');
    if(!isCurrent(c,seq,g)){pending.delete(c.placeId);refresh();return;}
    const state=await api('operations/details',{placeId:c.placeId});
    if(!isCurrent(c,seq,g)){pending.delete(c.placeId);refresh();return;}
    if(state?.entry?.placeId!==c.placeId||!Array.isArray(state.actions))throw Error('Unexpected permission status.');
    c.state={...state,channelStatus:c.state?.channelStatus};
    const a=actions(c);
    if(!a.has('whatsapp_consent')||a.has('opt_out')||a.has('whatsapp_sent')||state.trackedByOther===true||c.state?.channelStatus?.optOut===true||c.state?.channelStatus?.whatsappSent===true)throw Error('Permission unavailable or activity already recorded.');
   }
   stage='sent';
   const result=await api('operations/event',{placeId:c.placeId,action:'whatsapp_sent',evidence,attested:true});
   if(result?.recorded!==true)throw Error('WhatsApp record not confirmed.');
   saved=true;
   if(isCurrent(c,seq,g))c.state={...c.state,actions:[...new Set([...(c.state?.actions||[]),'whatsapp_sent'])]};
   if(isCurrent(c,seq,g)&&typeof teyzaSyncAcquisitionStatus==='function')teyzaSyncAcquisitionStatus(c.placeId,{whatsappSent:true});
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
     if(actions(c).has('whatsapp_sent')&&typeof teyzaSyncAcquisitionStatus==='function')teyzaSyncAcquisitionStatus(c.placeId,{whatsappSent:true});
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
    else $('compose-status').textContent=stage==='permission'?'WhatsApp sent record not saved. Check the genuine permission record and reopen the business.':'WhatsApp record not saved. Check actual permission and the sent chat.';
   }
  }else refresh();
 };
 refresh.open=open;
 return refresh;
})();
