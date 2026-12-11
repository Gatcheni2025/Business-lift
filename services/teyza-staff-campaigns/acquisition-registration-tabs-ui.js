// Acquisition rows are projections of durable, authorized status; no local storage.
function teyzaChannelFlags(base={},patch={}){
 const emailSent=base?.emailSent===true||patch?.emailSent===true,whatsappSent=base?.whatsappSent===true||patch?.whatsappSent===true,optOut=base?.optOut===true||patch?.optOut===true;
 const registrationStatus=['onboarded','registered'].includes(patch?.registrationStatus)?patch.registrationStatus:(base?.registrationStatus||'unregistered');
 return {registrationStatus,emailSent,whatsappSent,optOut,noContact:!emailSent&&!whatsappSent&&!optOut&&(typeof patch?.noContact==='boolean'?patch.noContact:base?.noContact===true),viewed:base?.viewed===true||patch?.viewed===true||emailSent||whatsappSent||optOut||base?.noContact===true||patch?.noContact===true};
}
// Group only the loaded directory page, preserving the existing search and cursor.
let teyzaViewGroupingPending=false,teyzaEmailTab='all',teyzaEmailTabPanel=null,teyzaEmailTabResults=null,teyzaEmailTabObserver=null;
const teyzaEmailTabLabels=[['all','All contacts'],['untouched','Untouched Emails'],['unviewed','Not yet viewed'],['viewed','Viewed contacts'],['registered','Registered / Onboarded']];
function teyzaEmailRows(results){return Array.from(results.querySelectorAll('tr')).filter(r=>r.dataset.teyzaPlaceId);}
function teyzaEmailTabMatch(row,tab){
 const d=row.dataset;
 if(tab==='registered')return d.teyzaRegistered==='true';
 if(d.teyzaRegistered==='true')return false;
 if(tab==='untouched')return d.teyzaEmailPending==='true';
 if(tab==='unviewed')return d.teyzaViewed!=='true';
 if(tab==='viewed')return d.teyzaViewed==='true';
 return true;
}
function teyzaEnsureEmailTabs(results){
 if(!results||typeof results.closest!=='function')return null;
 const table=results.closest('table');if(!table)return null;
 if(teyzaEmailTabPanel&&teyzaEmailTabResults===results&&teyzaEmailTabPanel.parentNode)return teyzaEmailTabPanel;
 if(teyzaEmailTabObserver)teyzaEmailTabObserver.disconnect();
 if(teyzaEmailTabPanel?.parentNode)teyzaEmailTabPanel.remove();
 teyzaEmailTabResults=results;
 const panel=document.createElement('div');panel.id='teyza-email-tabs';panel.className='teyza-email-tabs';
 const buttons=document.createElement('div');buttons.className='teyza-email-tab-actions';buttons.setAttribute('role','group');buttons.setAttribute('aria-label','Business acquisition views');
 panel.teyzaButtons=new Map();
 for(const [key,label] of teyzaEmailTabLabels){
  const b=document.createElement('button');b.type='button';b.textContent=label;
  b.onclick=()=>{teyzaEmailTab=key;teyzaGroupViewedContacts();};buttons.append(b);panel.teyzaButtons.set(key,b);
 }
 const note=document.createElement('p');note.className='small muted';note.textContent='Untouched Emails: no email sent record; excludes No Contact and opt-outs. Open each contact to verify its email address and permission. Counts are for the current search page.';
 const summary=document.createElement('p');summary.className='small';summary.setAttribute('role','status');panel.teyzaSummary=summary;
 panel.append(buttons,note,summary);table.before(panel);teyzaEmailTabPanel=panel;
 if(typeof MutationObserver==='function'){
  // A search can return no rows, in which case the row renderer is not called.
  teyzaEmailTabObserver=new MutationObserver(()=>{if(!teyzaEmailRows(results).length)teyzaUpdateEmailTabs(results,[]);});
  teyzaEmailTabObserver.observe(results,{childList:true});
 }
 return panel;
}
function teyzaUpdateEmailTabs(results,rows){
 const panel=teyzaEnsureEmailTabs(results);if(!panel)return;
 for(const [key,label] of teyzaEmailTabLabels){
  const b=panel.teyzaButtons.get(key),n=rows.filter(r=>teyzaEmailTabMatch(r,key)).length;
  b.textContent=label+' ('+n+')';b.setAttribute('aria-pressed',String(key===teyzaEmailTab));
 }
 const count=rows.filter(r=>teyzaEmailTabMatch(r,teyzaEmailTab)).length;
 panel.teyzaSummary.textContent=count?count+' matching listings on this page.':'No matching listings on this page. Use Next for more results if available.';
}

function teyzaScheduleViewGroups(){
 if(teyzaViewGroupingPending)return;teyzaViewGroupingPending=true;
 queueMicrotask(()=>{teyzaViewGroupingPending=false;teyzaGroupViewedContacts();});
}
function teyzaGroupViewedContacts(){
 const results=$('results');if(!results)return;
 const all=teyzaEmailRows(results);
 for(const row of all)row.hidden=!teyzaEmailTabMatch(row,teyzaEmailTab);
 const rows=all.filter(r=>!r.hidden);
 teyzaUpdateEmailTabs(results,all);
 for(const row of Array.from(results.querySelectorAll('tr')))if(row.dataset.teyzaViewGroup==='true')row.remove();
 if(!rows.length)return;
 const groups=new Map();
 for(const row of rows){
  const key=JSON.stringify([row.dataset.teyzaViewed==='true',row.dataset.teyzaProvince||'',row.dataset.teyzaArea||'Area not supplied']);
  if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);
 }
 const ordered=[...groups].sort(([a],[b])=>{const x=JSON.parse(a),y=JSON.parse(b);return Number(x[0])-Number(y[0])||x[1].localeCompare(y[1],'en-ZA')||x[2].localeCompare(y[2],'en-ZA');});
 const cols=rows[0].children.length||1;
 for(const [key,items] of ordered){
  const [seen,province,area]=JSON.parse(key);
  const header=document.createElement('tr'),cell=document.createElement('th');
  header.dataset.teyzaViewGroup='true';header.className='teyza-view-group';
  cell.colSpan=cols;cell.scope='colgroup';
  cell.textContent=(teyzaEmailTab==='registered'?'Registered / Onboarded':seen?'Viewed / previously worked':'Not yet viewed')+' — '+area+(province?', '+province:'')+' ('+items.length+' on this page)';
  header.append(cell);results.append(header);
  for(const row of items)results.append(row);
 }
}
// Mount the filter even before the first directory page is returned.
queueMicrotask(()=>{const results=$('results');if(results)teyzaUpdateEmailTabs(results,teyzaEmailRows(results));});
function teyzaAcquisitionCount(){
 const results=$('results'),next=$('next');
 if(results&&$('search-status'))$('search-status').textContent=Array.from(results.querySelectorAll('tr')).filter(r=>r.dataset.teyzaPlaceId).length+' listings on this page. '+(next&&!next.hidden?'More available.':'End of results.');
}
function teyzaAcquisitionRow(e,tr,td,btn){
 let status=teyzaChannelFlags(e.channelStatus);
 tr.dataset.teyzaPlaceId=e.placeId;
 tr.dataset.teyzaProvince=String(e.province||'');tr.dataset.teyzaArea=String(e.area||$('locality')?.value||'Area not supplied');
 const mail=document.createElement('button'),wa=document.createElement('button'),review=document.createElement('button');
 function mark(patch={}){
  status=teyzaChannelFlags(status,patch);
  e.channelStatus={...status};
  const seen=status.viewed||viewedContacts.has(e.placeId),done=status.emailSent&&status.whatsappSent;
  tr.dataset.teyzaViewed=String(seen);
  const registered=status.registrationStatus!=='unregistered';
  tr.dataset.teyzaRegistered=String(registered);
  tr.dataset.teyzaEmailPending=String(!registered&&!status.emailSent&&!status.optOut&&!status.noContact);
  if(tr.parentNode)teyzaScheduleViewGroups();
  tr.classList.toggle('contact-viewed',seen||status.emailSent||status.whatsappSent);
  btn.disabled=registered;btn.textContent=registered?(status.registrationStatus==='onboarded'?'Onboarded':'Registered · awaiting review'):done?'Email and WhatsApp sent':status.emailSent?'Email sent':status.whatsappSent?'WhatsApp only sent':status.noContact?'No Contact':seen?'Contact viewed':'View contact';
  btn.classList.toggle('teyza-no-contact',status.noContact);
  // Both shortcuts are independent of the shared viewed/contact flag.
  mail.hidden=registered||status.emailSent||status.optOut||status.noContact;mail.disabled=mail.hidden;
  wa.hidden=registered||status.whatsappSent||status.optOut||status.noContact;wa.disabled=wa.hidden;
  review.hidden=registered||status.noContact||status.emailSent||status.whatsappSent||status.optOut;review.disabled=review.hidden;
  if(!registered&&(done||status.optOut)){const attached=!!tr.parentNode;tr.remove();if(attached)teyzaAcquisitionCount();}
  return status;
 }
 tr.teyzaUpdateChannels=mark;
 btn.type='button';btn.onclick=()=>{if(!btn.disabled)openContact(e,mark,false,status.emailSent&&!status.whatsappSent?'whatsapp':status.whatsappSent&&!status.emailSent?'email':null);};
 mail.type='button';mail.className='row-email';mail.textContent='Send email';mail.onclick=()=>{if(!mail.disabled)openContact(e,mark,false,'email');};
 wa.type='button';wa.className='row-email';wa.textContent='Send WhatsApp';wa.onclick=()=>{if(!wa.disabled)openContact(e,mark,false,'whatsapp');};
 review.type='button';review.className='teyza-no-contact-review';review.textContent='No Contact';
 review.onclick=async()=>{if(review.disabled)return;await openContact(e,mark,false,null);if(currentContact?.placeId===e.placeId){teyzaContactReviewControls(currentContact);const panel=$('teyza-contact-review');if(panel&&!panel.hidden)panel.querySelector?.('button')?.focus?.();}};
 td.append(btn,mail,wa,review);tr.append(td);
 const st=mark();
 if(st.registrationStatus!=='unregistered'||(!st.optOut&&!(st.emailSent&&st.whatsappSent))){$('results').append(tr);teyzaScheduleViewGroups();}
}
function teyzaSyncAcquisitionStatus(placeId,patch){
 let merged={...patch};
 const rows=$('results')?.querySelectorAll('tr')||[];
 for(const row of rows)if(row.dataset.teyzaPlaceId===placeId&&typeof row.teyzaUpdateChannels==='function')merged=row.teyzaUpdateChannels(merged);
 if(currentContact?.placeId===placeId&&currentContact.state){
  currentContact.state.channelStatus=teyzaChannelFlags(currentContact.state.channelStatus,merged);
  if(currentContact.state.channelStatus.emailSent)currentContact.teyzaEmailRecorded=true;
 }
}
function teyzaSyncAcquisitionContact(c){
 if(!c?.state)return;
 const actions=new Set(Array.isArray(c.state.actions)?c.state.actions:[]);
 const flags=c.state.channelStatus||{};
 const patch={...flags,emailSent:flags.emailSent===true||c.teyzaEmailRecorded===true||actions.has('email_sent'),whatsappSent:flags.whatsappSent===true||actions.has('whatsapp_sent'),optOut:flags.optOut===true||actions.has('opt_out')};
 teyzaSyncAcquisitionStatus(c.placeId,patch);
 teyzaContactReviewControls(c);
}

// The red marker is a staff review, never an opt-out or a sent record.
function teyzaContactReviewControls(c){
 const anchor=$('contact-state');if(!anchor||!c?.state)return;
 let panel=$('teyza-contact-review');
 if(!panel){panel=document.createElement('div');panel.id='teyza-contact-review';anchor.after(panel);}
 panel.replaceChildren();
 const flags=c.state.channelStatus||{};
 if(c.state.contactReviewAllowed!==true||c.state.trackedByOther===true||flags.emailSent||flags.whatsappSent||flags.optOut){panel.hidden=true;return;}
 // Show the review action even when a contact exists, with a clear reason why it cannot be marked.
 panel.hidden=false;
 const btn=document.createElement('button'),msg=document.createElement('p');
 btn.type='button';btn.textContent='No Contact';btn.className='teyza-no-contact';btn.disabled=flags.noContact===true||c.state.contactMissing!==true;
 const clear=document.createElement('button');clear.type='button';clear.textContent='Contact found';clear.hidden=flags.noContact!==true;
 msg.setAttribute('role','status');
 msg.textContent=flags.noContact?'No Contact saved. Recheck this business if contact details become available.':c.state.contactMissing===true?'No email or WhatsApp is supplied. Record No Contact after checking both channels.':'A contact is available or its absence has not been confirmed. No Contact cannot be recorded.';
 panel.append(btn,clear,msg);
 let busy=false;
 async function review(mode){
  if(currentContact!==c||!token||contactBusy||busy||(mode==='missing'&&btn.disabled)||(mode==='found'&&clear.disabled))return;
  if(!globalThis.confirm(mode==='missing'?'Confirm no usable email or WhatsApp contact is available for this business?':'Confirm you found a usable contact. This clears No Contact only; it does not grant permission to send.'))return;
  const seq=contactGeneration,g=generation;busy=true;btn.disabled=clear.disabled=true;
  const live=()=>g===generation&&seq===contactGeneration&&currentContact===c;
  try{
   const r=await api('directory/contact',{placeId:c.placeId,noContactReview:mode});
   const st=r?.outreach;
   if(st?.entry?.placeId!==c.placeId||st?.channelStatus?.noContact!==(mode==='missing'))throw Error('Contact review not confirmed.');
   if(g===generation)teyzaSyncAcquisitionStatus(c.placeId,st.channelStatus);
   if(live()){c.state={...c.state,...st};teyzaContactReviewControls(c);}
  }catch(e){if(live()){if(e.status===401)handleError(e,'contact-status');else msg.textContent=e.message||'Contact review could not be saved. Reopen the contact to check.';}}
  finally{busy=false;if(live()){btn.disabled=c.state.channelStatus?.noContact===true||c.state.contactMissing!==true;clear.disabled=false;}}
 }
 btn.onclick=()=>void review('missing');clear.onclick=()=>void review('found');
}
