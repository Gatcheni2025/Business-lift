// Acquisition rows are projections of durable, authorized status; no local storage.
function teyzaChannelFlags(base={},patch={}){
 return {emailSent:base?.emailSent===true||patch?.emailSent===true,whatsappSent:base?.whatsappSent===true||patch?.whatsappSent===true,optOut:base?.optOut===true||patch?.optOut===true};
}
function teyzaAcquisitionCount(){
 const results=$('results'),next=$('next');
 if(results&&$('search-status'))$('search-status').textContent=results.querySelectorAll('tr').length+' listings on this page. '+(next&&!next.hidden?'More available.':'End of results.');
}
function teyzaAcquisitionRow(e,tr,td,btn){
 let status=teyzaChannelFlags(e.channelStatus);
 tr.dataset.teyzaPlaceId=e.placeId;
 const mail=document.createElement('button'),wa=document.createElement('button');
 function mark(patch={}){
  status=teyzaChannelFlags(status,patch);
  e.channelStatus={...status};
  const seen=viewedContacts.has(e.placeId),done=status.emailSent&&status.whatsappSent;
  tr.classList.toggle('contact-viewed',seen||status.emailSent||status.whatsappSent);
  btn.textContent=done?'Email and WhatsApp sent':status.emailSent?'Email sent':status.whatsappSent?'WhatsApp only sent':seen?'Contact viewed':'View contact';
  // Both shortcuts are independent of the shared viewed/contact flag.
  mail.hidden=status.emailSent||status.optOut;mail.disabled=mail.hidden;
  wa.hidden=status.whatsappSent||status.optOut;wa.disabled=wa.hidden;
  if(done||status.optOut){const attached=!!tr.parentNode;tr.remove();if(attached)teyzaAcquisitionCount();}
  return status;
 }
 tr.teyzaUpdateChannels=mark;
 btn.type='button';btn.onclick=()=>openContact(e,mark,false,status.emailSent&&!status.whatsappSent?'whatsapp':status.whatsappSent&&!status.emailSent?'email':null);
 mail.type='button';mail.className='row-email';mail.textContent='Send email';mail.onclick=()=>{if(!mail.disabled)openContact(e,mark,false,'email');};
 wa.type='button';wa.className='row-email';wa.textContent='Send WhatsApp';wa.onclick=()=>{if(!wa.disabled)openContact(e,mark,false,'whatsapp');};
 td.append(btn,mail,wa);tr.append(td);
 const st=mark();
 if(!st.optOut&&!(st.emailSent&&st.whatsappSent))$('results').append(tr);
}
function teyzaSyncAcquisitionStatus(placeId,patch){
 let merged=teyzaChannelFlags({},patch);
 const rows=$('results')?.querySelectorAll('tr')||[];
 for(const row of rows)if(row.dataset.teyzaPlaceId===placeId&&typeof row.teyzaUpdateChannels==='function')merged=teyzaChannelFlags(merged,row.teyzaUpdateChannels(merged));
 if(currentContact?.placeId===placeId&&currentContact.state){
  currentContact.state.channelStatus=teyzaChannelFlags(currentContact.state.channelStatus,merged);
  if(currentContact.state.channelStatus.emailSent)currentContact.teyzaEmailRecorded=true;
 }
}
function teyzaSyncAcquisitionContact(c){
 if(!c?.state)return;
 const actions=new Set(Array.isArray(c.state.actions)?c.state.actions:[]);
 teyzaSyncAcquisitionStatus(c.placeId,teyzaChannelFlags(c.state.channelStatus,{
  emailSent:c.teyzaEmailRecorded===true||actions.has('email_sent'),whatsappSent:actions.has('whatsapp_sent'),optOut:actions.has('opt_out')
 }));
}
