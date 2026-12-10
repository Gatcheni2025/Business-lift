// Requested business correspondence and a staff-confirmed manual sent-email record.
const refreshTeyzaVoucherSend=(()=>{
 const button=$('send-disabled'),status=$('compose-status'),legacy=$('live-send-fields'),body=$('compose-body'),subject=$('compose-subject');
 const previousClick=button.onclick,originalSubjectReadOnly=subject.readOnly,originalBodyReadOnly=body.readOnly,to=$('compose-to'),originalToReadOnly=$('compose-to').readOnly;
 const pending=new Set(),hiddenButtons=new Map();
 const officialSender='support@teyza.co.za',zohoMailbox='https://mail.zoho.com/';
 let active=null,revision=0,ready=false,last={},timer=null,polls=0,manualState='checking',copiedSubject='';
 const make=(tag,txt)=>{const e=document.createElement(tag);if(txt)e.textContent=txt;return e;};
 const indicators=make('div');indicators.id='teyza-contact-indicators';indicators.setAttribute('role','status');indicators.setAttribute('aria-live','polite');status.before(indicators);
 const panel=make('details');panel.id='teyza-requested-correspondence';panel.className='notice info';panel.hidden=true;
 const check=make('input');check.type='checkbox';check.id='teyza-email-request-confirmed';
 const request=make('input');request.type='text';request.maxLength=160;request.placeholder='When and how did the owner request this email?';request.setAttribute('aria-label','Actual request reference');request.id='teyza-email-request-reference';request.autocomplete='off';
 const label=make('label');label.className='attest';const attestText=document.createTextNode('The recipient specifically asked for this individual email. This is not unsolicited marketing.');label.append(check,attestText);
 const purpose=make('select');purpose.id='teyza-email-purpose';purpose.setAttribute('aria-label','Email purpose');
 const replyOption=make('option','Requested business reply');replyOption.value='reply';
 const offerOption=make('option','Requested listing offer (verified permission required)');offerOption.value='offer';offerOption.disabled=true;
 purpose.append(replyOption,offerOption);purpose.value='reply';
  const purposeLabel=make('label','Email type');purposeLabel.htmlFor=purpose.id;
 const requestLabel=make('label','Actual request reference');requestLabel.htmlFor=request.id;
 const draftNote=make('p');draftNote.className='small muted';
 panel.append(make('summary','Send via Zoho (1-to-1 correspondence)'),make('p','No marketing opt-in is required for a genuine requested business reply. Record the actual request, not a promotional campaign.'),purposeLabel,purpose,requestLabel,request,label,draftNote);
 const sendHint=make('p');sendHint.id='teyza-send-email-hint';sendHint.className='small';sendHint.setAttribute('role','status');sendHint.setAttribute('aria-live','polite');sendHint.hidden=true;
 button.setAttribute('aria-describedby',sendHint.id);
 const manual=make('details');manual.id='teyza-manual-email-actions';manual.className='notice info';manual.hidden=true;
 const manualTitle=make('summary','Manual email tracking (optional)');
 const sender=make('p','From: Teyza SA <'+officialSender+'> | Reply-To: '+officialSender);sender.id='teyza-official-mail-sender';sender.setAttribute('role','note');
 const help=make('p','Copy the draft for permitted correspondence. Once you have checked the actual message in support@teyza.co.za Sent Items, mark it as sent. This only saves a record.');
 const actions=make('div');actions.className='quick-actions';
 const copy=make('button','Copy email');copy.type='button';copy.disabled=true;
 const permissionCopy=make('button','Copy permission request');permissionCopy.type='button';permissionCopy.disabled=true;permissionCopy.hidden=true;
 const mark=make('button','Mark email as sent');mark.type='button';mark.disabled=true;
 const openZoho=make('button','Open Zoho Mail');openZoho.type='button';openZoho.disabled=true;
 actions.append(copy,permissionCopy,openZoho,mark);manual.append(manualTitle,sender,help,actions);
 status.before(manual);
 // The Send button lives in a quick-actions row. Insert full-width controls
 // immediately before that row, not after it or inside the flex row.
 const actionRow=button.parentElement||status;
 actionRow.before(panel);actionRow.before(sendHint);
 const testPanel=make('details');testPanel.className='notice info';testPanel.hidden=true;
 testPanel.id='teyza-zoho-test-panel';
 const testTo=make('input');testTo.type='email';testTo.id='teyza-zoho-test-recipient';testTo.placeholder='your.name@teyza.co.za';testTo.setAttribute('aria-label','Internal test recipient');
 const testButton=make('button','Send Test via Zoho');testButton.id='teyza-zoho-test-send';testButton.type='button';testButton.disabled=true;
 const testStatus=make('p');testStatus.id='teyza-zoho-test-status';testStatus.setAttribute('role','status');testStatus.setAttribute('aria-live','polite');
 testPanel.append(make('summary','Send Test (internal only)'),make('p','Administrator-only diagnostic. Sends a fixed test message without changing a business contact record.'),testTo,testButton,testStatus);
 actionRow.before(testPanel);
 let testAllowed=false,testPending=false,testRef=null,testTimer=null,testPolls=0;
 const internalAddress=v=>typeof v==='string'&&v.length<=254&&v!=='support@teyza.co.za'&&/^[a-z0-9.!#$%&'*+/=?^_~{}|-]+@teyza\.co\.za$/.test(v);
 function testToggle(){testPanel.hidden=composerChannel!=='email'||!testAllowed;testButton.disabled=!testAllowed||testPending||Boolean(testRef)||!internalAddress(testTo.value.trim().toLowerCase());}
 testTo.addEventListener('input',testToggle);
 async function testAccess(n){
  try{const r=await api('communications/queue',{action:'zoho_test_access'});if(n===revision&&composerChannel==='email'){testAllowed=r.allowed===true;testToggle();}}
  catch{if(n===revision){testAllowed=false;testToggle();}}
 }
 async function pollTest(){
  if(!testRef)return;
  try{
   const r=await api('communications/queue',{action:'zoho_test_status',reference:testRef});
   if(r.state==='accepted'){testStatus.textContent='Test accepted by Zoho. Message ID: '+r.messageId+'. Check the recipient inbox.';testRef=null;}
   else if(r.state==='queued'||r.state==='attempting'){
    testStatus.textContent=r.state==='queued'?'Internal test queued.':'Zoho is submitting the test.';
    if(++testPolls<20)testTimer=setTimeout(()=>{testTimer=null;return pollTest();},2500);
    else testStatus.textContent+=' Status pending; do not resend.';
   }else{testStatus.textContent='Test '+r.state+'. Do not resend if the outcome is uncertain.';if(r.state==='blocked')testRef=null;}
  }catch{testStatus.textContent='Test outcome not confirmed. Do not resend.';}
  testToggle();
 }
 testButton.onclick=async()=>{
  const recipient=testTo.value.trim().toLowerCase();
  if(testButton.disabled||!testAllowed||testPending||testRef||!internalAddress(recipient))return;
  testPending=true;testToggle();testStatus.textContent='Submitting internal test…';
  try{
   const r=await api('communications/queue',{action:'zoho_test_send',recipient});
   if(r.state!=='queued'||typeof r.reference!=='string')throw Error('Test queue not confirmed');
   testRef=r.reference;testPolls=0;testStatus.textContent='Internal test queued.';await pollTest();
  }catch{testStatus.textContent='Test submission not confirmed. Check the mailbox before trying again.';testAllowed=false;}
  finally{testPending=false;testToggle();}
 };
 const selection=()=>{const c=currentContact;if(!c)return null;const recipient=String(c.info?.email||'').trim().toLowerCase();return {c,recipient,key:String(c.placeId)+'|'+recipient,seq:contactGeneration,g:generation};};
 const current=s=>s&&s.c===currentContact&&s.seq===contactGeneration&&s.g===generation&&composerChannel==='email';
 const address=/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+\.[a-z]{2,63}$/i;
 const emailValid=v=>typeof v==='string'&&v.length<=254&&v!==officialSender&&address.test(v);
 const valid=s=>current(s)&&emailValid(s.recipient)&&$('compose-to').value.trim().toLowerCase()===s.recipient&&$('compose-to').checkValidity();
 const recorded=s=>s?.c?.teyzaEmailRecorded===true||s?.c?.state?.channelStatus?.emailSent===true||s?.c?.entry?.channelStatus?.emailSent===true||s?.c?.state?.actions?.includes?.('email_sent')===true;
 const canExternal=s=>current(s)&&s.key===active?.key&&!emailValid(s.recipient)&&!!s.c.state?.entry&&!s.c.state?.trackedByOther&&!recorded(s)&&!s.c.state?.actions?.includes?.('opt_out')&&['missing_email','unavailable'].includes(manualState)&&!pending.has(s.key);
 const actualRecipient=s=>canExternal(s)?to.value.trim().toLowerCase():s?.recipient||'';
 const canMark=s=>current(s)&&s.key===active?.key&&!recorded(s)&&localDraftAllowed(s)&&!pending.has(s.key)&&((canExternal(s)&&emailValid(actualRecipient(s))&&to.checkValidity())||(valid(s)&&last.sender===officialSender&&last.replyTo===officialSender&&last.manualRecordState==='ready'&&!['checking','marking','sending','queued','attempting','blocked','unconfirmed','locked','recorded','manual_review','confirmed_sent','accepted'].includes(manualState)));
 const localDraftAllowed=s=>{if(!current(s)||!s.c.placeId||s.c.state?.trackedByOther===true||s.c.state?.channelStatus?.optOut===true||recorded(s))return false;const a=Array.isArray(s.c.state?.actions)?s.c.state.actions:[];return !a.includes('opt_out')&&!a.includes('email_sent');};
 const canCopy=s=>current(s)&&s.key===active?.key&&localDraftAllowed(s)&&!pending.has(s.key)&&((ready&&valid(s))||(!ready&&['missing_email','unavailable'].includes(manualState)));
 const offer=s=>teyzaBusinessIntroduction(s.c.state||{});
 const offerAllowed=()=>last.previewKind==='welcome_offer'&&typeof last.previewSubject==='string'&&typeof last.previewBody==='string';
 const oneClickOffer=()=>ready&&last.oneClickOffer===true&&offerAllowed();
 const selectedOffer=()=>oneClickOffer()||(purpose.value==='offer'&&offerAllowed());
 const sendDraft=()=>selectedOffer()?{subject:last.previewSubject,body:last.previewBody}:{subject:last.subject,body:last.body};
 const internalOnly=()=>!ready||(!hasRequest()&&last.previewKind!=='welcome_offer');
 function stopPoll(){if(timer!==null){clearTimeout(timer);timer=null;}}
 function hasRequest(){return check.checked&&request.value.trim().length>=8&&request.value.length<=160&&!/[\x00-\x1f\x7f]/.test(request.value);}
 function toggle(){
  if(composerChannel!=='email')return;
  button.hidden=!current(active);sendHint.hidden=button.hidden;
  panel.hidden=!ready||!localDraftAllowed(active)||oneClickOffer();
  if(oneClickOffer())manual.hidden=true;
  if(current(active)&&recorded(active)){
   // A positive server ledger flag is final for this channel. Do not show a
   // stale missing-address or unavailable label after reopening the business.
   button.disabled=mark.disabled=copy.disabled=permissionCopy.disabled=openZoho.disabled=true;
   permissionCopy.hidden=true;panel.hidden=true;
   sendHint.textContent='Email already recorded. No repeat send is allowed.';
   mark.textContent='Email sent (recorded)';button.textContent='Email sent';
   help.textContent='Saved permanently in the communication history. Do not send the email again. WhatsApp is tracked separately.';
   to.readOnly=originalToReadOnly;return;
  }
  offerOption.disabled=!ready||!offerAllowed();
  purpose.disabled=!ready||pending.has(active?.key);
  if(purpose.value==='offer'&&offerOption.disabled){purpose.value='reply';check.checked=false;request.value='';}
  attestText.textContent=selectedOffer()?'The recipient specifically requested this listing-offer email, and verified email permission is recorded.':'The recipient specifically asked for this individual email. This is not unsolicited marketing.';
  const maySend=ready&&valid(active)&&localDraftAllowed(active)&&!pending.has(active?.key);
  request.disabled=check.disabled=!maySend;
  button.disabled=!maySend||(!oneClickOffer()&&!hasRequest());
  if(!ready)sendHint.textContent=manualState==='ready'?'Official sender could not be verified. Reopen the contact.':messages[manualState]||messages.unavailable;
  else if(!valid(active))sendHint.textContent='Send email disabled: the verified business recipient must match the To field.';
  else if(!localDraftAllowed(active))sendHint.textContent='Send email disabled: this business is not available for outreach in your workspace.';
  else if(pending.has(active?.key))sendHint.textContent='Email submission in progress. Do not send again.';
  else if(oneClickOffer())sendHint.textContent='Verified email permission on record. Click Send email to submit this offer via Brevo.';
  else if(!check.checked||!hasRequest())sendHint.textContent='For normal requested correspondence, open Send via Zoho (1-to-1), record the genuine request and confirm. Marketing permission is not required for the Zoho reply.';
  else sendHint.textContent='Ready to send the reviewed '+(selectedOffer()?'listing offer via Brevo':'requested reply via Zoho')+' from '+officialSender+'.';
  draftNote.textContent=selectedOffer()?'The reviewed listing-offer email is selected.':hasRequest()?'The reviewed individual reply is selected.':offerAllowed()?'The listing draft is displayed for review. Choose Requested listing offer to send that draft; otherwise completing the request fields selects the individual reply.':'The listing draft is for internal review only until exact-address marketing permission is recorded. Completing the request fields selects the individual reply.';
  mark.disabled=!canMark(active);
  openZoho.disabled=(!ready||!valid(active))&&!canExternal(active)&&!canMark(active);
  const missing=!ready&&['missing_email','unavailable'].includes(manualState)&&localDraftAllowed(active);
  copy.disabled=!canCopy(active);
  permissionCopy.hidden=!(ready&&last.previewKind==='permission_request'&&!hasRequest());
  permissionCopy.disabled=permissionCopy.hidden||!valid(active)||pending.has(active?.key);
  if(current(active)){
   const preview=offer(active);
   const draft=ready&&(hasRequest()||selectedOffer())?sendDraft():ready&&last.previewKind==='welcome_offer'?{subject:last.previewSubject,body:last.previewBody}:{subject:preview.emailSubject,body:preview.emailBody};
   subject.value=draft.subject||'';body.value=draft.body||'';
  }
  to.readOnly=missing?false:true;
  if(ready&&valid(active)&&!pending.has(active?.key))button.textContent=selectedOffer()?'Send via Brevo':'Send via Zoho (1-to-1)';
  if(missing){help.textContent='Copy the latest draft. If the directory email is missing, enter the independently verified actual recipient in the To field. After a permitted send, click Mark email as sent and confirm once.';}
  else if(ready&&!hasRequest()&&last.previewKind!=='welcome_offer')help.textContent='Voucher preview only until documented marketing permission is recorded for this address. Use Copy permission request for a permitted first contact. Do not send the promotional draft without permission.';
 }
 purpose.addEventListener('change',()=>{check.checked=false;request.value='';toggle();});
 check.addEventListener('change',toggle);request.addEventListener('input',toggle);to.addEventListener('input',toggle);
 const facts=s=>{
  const c=s?.c?.info||{},st=s?.c?.state||{},a=new Set(Array.isArray(st.actions)?st.actions:[]);
  if(recorded(s))a.add('email_sent');
  if(st.channelStatus?.whatsappSent===true)a.add('whatsapp_sent');
  if(st.channelStatus?.optOut===true)a.add('opt_out');
  const m={actions:[...a]};
  if(Object.hasOwn(c,'email'))m.email=c.email??null;
  if(typeof c.whatsappNumber==='string')m.whatsappNumber=c.whatsappNumber;
  else if(typeof c.whatsapp==='string')m.whatsappNumber=c.whatsapp;
  else if(c.whatsappNumber===null||c.whatsapp===null)m.whatsappNumber=null;
  if(c.whatsappVerified===true&&m.whatsappNumber)m.whatsappVerified=true;
  return m;
 };
 const labels={missing_email:'Email missing',ready:'Send email',marking:'Saving sent record…',queued:'Email queued',attempting:'Sending email…',confirmed_sent:'Email sent',recorded:'Email previously recorded',locked:'Email already recorded',accepted:'Campaigns submission recorded',unconfirmed:'Verify previous email',blocked:'Email blocked',unavailable:'Email status unavailable',checking:'Checking…',sending:'Submitting email…',pilot_only:'Send email',pilot_admin:'Send email',assignment_required:'Send email',manual_review:'Email recorded (manual)'};
 const messages={
  missing_email:'No directory email is available. Enter the verified actual business recipient in To before recording an external email.',
  ready:'You can copy the draft and record an actual permitted email after sending it from the support mailbox. For direct sending, choose the requested email, enter the actual request reference and confirm. The listing offer also requires recorded exact-address permission.',
  marking:'Saving the staff-confirmed Sent Items record…',
  queued:'The existing mail worker has the queued message. Duplicate submission is locked.',
  attempting:'The mail worker is submitting the message. Do not send again.',
  confirmed_sent:'The email provider accepted the email and a provider message reference was recorded. Inbox delivery is not independently confirmed.',
  recorded:'Email sent. This saved communication record has been restored. No repeat send is needed.',
  locked:'An email is already recorded for this business or address.',
  accepted:'An earlier Campaigns submission is locked; reconcile it in Zoho before further action.',
  unconfirmed:'Previous submission has an uncertain outcome. Check the provider; do not resend.',
  blocked:'The contact or previous attempt is blocked. No additional send is allowed.',
  unavailable:'Reopen the authorized business contact and check the email address.',
  checking:'Checking existing email history and correspondence eligibility…',
  sending:'Submitting the reviewed introduction to the existing mail queue…',
  pilot_only:'Introduction preview only. Sending is unavailable.',
  pilot_admin:'This account cannot send correspondence.',
  assignment_required:'The legacy mail worker requires the business to be tracked by the sending staff member.',
  manual_review:'An email has been recorded manually against this business. Check Sent Items if uncertain. This is not provider-confirmed delivery.'
 };
 function schedule(s){
  stopPoll();
  if(!current(s)||polls>=20)return;
  const n=revision;
  timer=setTimeout(async()=>{
   timer=null;
   if(n!==revision||!current(s))return;
   ++polls;await readStatus(s,n,true);
  },2500);
 }
 function apply(s,state,server={}){
  if(!current(s))return;
  if(recorded(s)&&!['manual_review','confirmed_sent'].includes(state))state='recorded';
  if(server.manualRecordState==='recorded'&&!['manual_review','confirmed_sent'].includes(state))state='recorded';
  manualState=state;
  if(['manual_review','recorded','confirmed_sent'].includes(state)||server.manualRecordState==='recorded'){
   s.c.teyzaEmailRecorded=true;
   if(typeof teyzaSyncAcquisitionStatus==='function')teyzaSyncAcquisitionStatus(s.c.placeId,{emailSent:true});
  }
  last={...facts(s),...server};
  const indicatorState=state==='queued'||state==='sending'||state==='marking'?'attempting':state==='manual_review'?'recorded':
    ['pilot_only','pilot_admin','assignment_required'].includes(state)?'unavailable':state==='ready'?'not_sent':state;
  globalThis.TeyzaContactIndicators.render(indicators,{...last,emailState:indicatorState});
  ready=!recorded(s)&&state==='ready'&&server.sender===officialSender&&server.replyTo===officialSender;
  manual.hidden=false;
  mark.textContent=state==='manual_review'?'Email recorded (manual)':state==='marking'?'Saving…':'Mark email as sent';
  help.textContent=state==='manual_review'?'Permanently recorded by staff. This is not a provider-confirmed delivery.':state==='ready'?'Use Send email for a genuine individual request, or copy the draft and use the official Zoho mailbox. Mark email as sent is only for an actual external send.':'Email actions are locked until the current status is resolved.';
  panel.hidden=!ready;
  button.textContent=labels[state]||labels.unavailable;
  status.textContent=state==='ready'&&!ready?'Official sender could not be verified by Admin. Reopen the contact; email actions are locked.':messages[state]||messages.unavailable;
  toggle();
  if(state==='queued'||state==='attempting')schedule(s);else stopPoll();
 }
 function view(email){
  body.hidden=false;subject.hidden=false;
  body.readOnly=email||originalBodyReadOnly;subject.readOnly=email||originalSubjectReadOnly;to.readOnly=originalToReadOnly;
  body.maxLength=email?3000:5000;
  if(email){
   legacy.hidden=true;$('campaign-open').hidden=true;
   const from=$('compose-from');if(from){if('value' in from){from.value=officialSender;from.readOnly=true;}else from.textContent=officialSender;}
   for(const b of button.parentElement?.querySelectorAll('button')||[]){
    if(b!==button&&['Preview','Copy draft','Record prepared'].includes(b.textContent.trim())){
     if(!hiddenButtons.has(b))hiddenButtons.set(b,b.hidden);b.hidden=true;
    }
   }
  }else{
   for(const [b,hidden] of hiddenButtons)b.hidden=hidden;
   hiddenButtons.clear();panel.hidden=true;sendHint.hidden=true;manual.hidden=true;copy.disabled=permissionCopy.disabled=mark.disabled=openZoho.disabled=true;permissionCopy.hidden=true;
  }
 }
 async function readStatus(s,n,isPoll=false){
  try{
   const r=await api('communications/queue',{action:'status',placeId:s.c.placeId,recipient:s.recipient});
   if(n===revision&&current(s)){
    apply(s,r.state,r);
    if(isPoll&&polls>=20&&(r.state==='queued'||r.state==='attempting'))
      status.textContent+=' Reopen this contact to check the latest result.';
   }
  }catch(e){
   if(n===revision&&current(s)){apply(s,'unavailable');handleError(e,'compose-status');}
  }
 }
 async function refresh(){
  stopPoll();
  const n=++revision,s=selection();ready=false;
  view(composerChannel==='email');
  testAllowed=false;testToggle();
  if(composerChannel==='email')void testAccess(n);
  if(!s){active=null;purpose.value='reply';check.checked=false;request.value='';panel.hidden=true;sendHint.hidden=true;manual.hidden=true;copy.disabled=permissionCopy.disabled=mark.disabled=openZoho.disabled=true;permissionCopy.hidden=true;indicators.replaceChildren();return;}
  if(!active||active.key!==s.key||active.seq!==s.seq||active.g!==s.g){purpose.value='reply';check.checked=false;request.value='';polls=0;copiedSubject='';}
  active=s;
  if(composerChannel!=='email'){globalThis.TeyzaContactIndicators.render(indicators,facts(s));return;}
  const draft=offer(s);
  subject.value=draft.emailSubject;body.value=draft.emailBody;
  // Synchronize the canonical directory address only on contact refresh.
  // Internal test addresses live in a separate field and never alter this To.
  if(emailValid(s.recipient)){to.value=s.recipient;to.readOnly=true;}
  // Directory search and contact details already carry the authenticated,
  // durable channel status, including externally addressed manual records.
  // Restore it before testing recipient availability or starting a status poll.
  if(recorded(s)){apply(s,'recorded');return;}
  if(!valid(s)){apply(s,!emailValid(s.recipient)?'missing_email':'unavailable');button.textContent=emailValid(s.recipient)?'Check business email':'Email missing';return;}
  if(pending.has(s.key)){apply(s,manualState==='marking'?'marking':'sending',last);return;}
  apply(s,'checking');
  await readStatus(s,n);
 }
 copy.onclick=async()=>{
  const s=selection();
  if(copy.disabled||!canCopy(s))return;
  const draftOnly=internalOnly();
  if(draftOnly&&(typeof globalThis.confirm!=='function'||!globalThis.confirm('Copy this voucher draft for internal preparation only? This does not grant marketing permission or identify a recipient. Do not send without verified address and permission.')))return;
  if(!canCopy(s))return;
  const draftSubject=subject.value;const text='Subject: '+draftSubject+'\n\n'+body.value;
  try{
   if(!globalThis.navigator?.clipboard?.writeText)throw Error('Clipboard unavailable');
   await globalThis.navigator.clipboard.writeText(text);
   if(current(s)){copiedSubject=draftSubject;status.textContent=draftOnly?'Internal voucher draft copied. No email sent or permission granted.':'Email draft copied. Open Zoho Mail and select '+officialSender+'. Copying does not record or send the email.';}
  }catch{
   if(current(s)){body.focus?.();body.select?.();status.textContent='Clipboard unavailable. Copy the selected message and subject manually.';}
  }
 };
 permissionCopy.onclick=async()=>{
  const s=selection();if(!ready||!valid(s)||permissionCopy.disabled||last.previewKind!=='permission_request')return;
  try{await globalThis.navigator.clipboard.writeText('Subject: '+last.previewSubject+'\n\n'+last.previewBody);if(current(s)){copiedSubject=last.previewSubject;status.textContent='Permission-request draft copied. No email sent.';}}catch{if(current(s))status.textContent='Clipboard unavailable. Reopen the contact to review the permission request.';}
 };
 openZoho.onclick=()=>{
  const s=selection();if(!current(s)||openZoho.disabled||pending.has(s.key)||(!ready&&!canExternal(s)&&!canMark(s)))return;
  if(typeof globalThis.open!=='function'){status.textContent='Open https://mail.zoho.com/ directly and select '+officialSender+'.';return;}
  globalThis.open(zohoMailbox,'_blank','noopener,noreferrer');
  status.textContent='In Zoho Mail, verify From and Reply-To are '+officialSender+' before sending. This action does not send an email.';
 };
 mark.onclick=async()=>{
  const s=selection();if(mark.disabled||!canMark(s))return;
  const external=canExternal(s);
  const recipient=actualRecipient(s);
  if(!emailValid(recipient)){status.textContent='Enter the actual verified recipient in To.';return;}
  const sentSubject=String(copiedSubject||subject.value||'').trim();
  if(!sentSubject||sentSubject.length>300||/[\x00-\x1f\x7f]/.test(sentSubject)){status.textContent='Check the actual sent email subject.';return;}
  if(typeof globalThis.confirm!=='function'||!globalThis.confirm('Confirm the permitted email has been sent from '+officialSender+' to '+recipient+'.\nSubject: '+sentSubject+'\n\nOK records the actual send; Cancel makes no change.'))return;
  if(!canMark(s)||actualRecipient(s)!==recipient)return;
  const n=++revision;stopPoll();pending.add(s.key);apply(s,'marking',last);
  let saved=false;
  try{
   const r=await api('communications/queue',{action:'mark_sent',placeId:s.c.placeId,recipient,subject:sentSubject,sender:officialSender,attested:true,...(external?{externalRecipient:true}:{})});
   if(r.state!=='manual_review')throw Error('The saved email record was not confirmed.');
   saved=true;
   // Update the email flag alone, including when the user switched channels
   // during the save. Never close the contact or infer WhatsApp completion.
   if(s.g===generation&&s.seq===contactGeneration&&s.c===currentContact){
    s.c.teyzaEmailRecorded=true;
    if(typeof teyzaSyncAcquisitionStatus==='function')teyzaSyncAcquisitionStatus(s.c.placeId,{emailSent:true});
    if(n===revision&&current(s))apply(s,'manual_review',r);
    if(typeof refreshTeyzaWhatsAppSent==='function')refreshTeyzaWhatsAppSent();
   }else if(s.g===generation&&typeof teyzaSyncAcquisitionStatus==='function')teyzaSyncAcquisitionStatus(s.c.placeId,{emailSent:true});
  }catch(e){
   if(n===revision&&current(s)){apply(s,'unavailable');handleError(e,'compose-status');}
  }finally{
   pending.delete(s.key);
   if(n===revision&&current(s)){if(saved||external)toggle();else await readStatus(s,n);}
  }
 };
 button.disabled=true;
 button.onclick=async function(event){
  if(composerChannel==='whatsapp'&&typeof refreshTeyzaWhatsAppSent==='function')return refreshTeyzaWhatsAppSent.open();
  if(composerChannel!=='email'){if(typeof previousClick==='function')return previousClick.call(this,event);return;}
  const s=selection(),direct=oneClickOffer();
  if(!ready||!valid(s)||!localDraftAllowed(s)||button.disabled||(!direct&&!hasRequest())||pending.has(s.key))return;
  const draft=sendDraft(),action=direct?'send_permitted_offer':selectedOffer()?'send_requested_offer':'send_zoho';
  if(subject.value!==draft.subject||body.value!==draft.body){
   subject.value=draft.subject||'';body.value=draft.body||'';status.textContent='Review the selected requested email before clicking Send email again.';return;
  }
  const reference=direct?null:request.value.trim();
  if(!direct&&(typeof globalThis.confirm!=='function'||!globalThis.confirm('Send this requested email from '+officialSender+' to '+s.recipient+'?\nSubject: '+draft.subject+'\n\nOK submits the reviewed email via the selected provider. Cancel makes no change.')))return;
  if(!ready||!valid(s)||!localDraftAllowed(s)||pending.has(s.key)||direct!==oneClickOffer()||(!direct&&(!hasRequest()||reference!==request.value.trim()))||subject.value!==draft.subject||body.value!==draft.body||action!==(oneClickOffer()?'send_permitted_offer':selectedOffer()?'send_requested_offer':'send_zoho'))return;
  const n=++revision;stopPoll();polls=0;pending.add(s.key);check.checked=false;request.value='';apply(s,'sending',last);
  try{
   const r=await api('communications/queue',{action,placeId:s.c.placeId,recipient:s.recipient,...(direct?{}:{requestReference:reference,attested:true})});
   if(r.state!=='queued')throw Error('The mail queue did not confirm submission.');
   if(n===revision&&current(s))apply(s,'queued',r);
  }catch(e){
   if(n===revision&&current(s)){apply(s,'unavailable');handleError(e,'compose-status');}
  }finally{
   pending.delete(s.key);
   if(n===revision&&current(s))await readStatus(s,n);
  }
 };
 return refresh;
})();
