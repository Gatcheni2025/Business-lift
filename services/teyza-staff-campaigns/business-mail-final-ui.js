// Individual requested business correspondence via the existing mail worker.
const refreshTeyzaVoucherSend=(()=>{
 const button=$('send-disabled'),status=$('compose-status'),legacy=$('live-send-fields'),body=$('compose-body'),subject=$('compose-subject');
 const previousClick=button.onclick,originalSubjectReadOnly=subject.readOnly,originalBodyReadOnly=body.readOnly;
 const pending=new Set(),hiddenButtons=new Map();
 let active=null,revision=0,ready=false,last={},timer=null,polls=0;
 const make=(tag,txt)=>{const e=document.createElement(tag);if(txt)e.textContent=txt;return e;};
 const indicators=make('div');indicators.id='teyza-contact-indicators';indicators.setAttribute('role','status');indicators.setAttribute('aria-live','polite');status.before(indicators);
 const panel=make('div');panel.id='teyza-requested-correspondence';panel.style.cssText='display:none;margin:10px 0;padding:10px;border:1px solid #d1d5db;border-radius:8px';
 const check=make('input');check.type='checkbox';check.style.cssText='width:18px;height:18px;min-width:18px;margin:0 8px 0 0';
 const request=make('input');request.type='text';request.maxLength=160;request.placeholder='When and how did the owner request this email?';request.setAttribute('aria-label','Actual request reference');request.style.cssText='width:100%;margin:8px 0';
 const label=make('label');label.style.cssText='display:flex;align-items:center;gap:4px;text-align:left';label.append(check,document.createTextNode('The recipient specifically asked for this individual email. This is not unsolicited marketing.'));
 panel.append(make('strong','Requested business correspondence'),make('p','From: support@teyza.co.za. A discovered address alone does not authorize sending. Record the genuine request, for example its date and message or call reference.'),request,label);
 status.before(panel);
 const selection=()=>{const c=currentContact;if(!c)return null;const recipient=String(c.info?.email||'').trim().toLowerCase();return {c,recipient,key:String(c.placeId)+'|'+recipient,seq:contactGeneration,g:generation};};
 const current=s=>s&&s.c===currentContact&&s.seq===contactGeneration&&s.g===generation&&composerChannel==='email';
 const valid=s=>current(s)&&!!s.recipient&&$('compose-to').value.trim().toLowerCase()===s.recipient&&$('compose-to').checkValidity();
 function stopPoll(){if(timer!==null){clearTimeout(timer);timer=null;}}
 function hasRequest(){return check.checked&&request.value.trim().length>=8&&request.value.length<=160&&!/[\x00-\x1f\x7f]/.test(request.value);}
 function toggle(){
  if(composerChannel!=='email')return;
  button.disabled=!ready||!valid(active)||!hasRequest()||pending.has(active?.key);
  if(ready){
   const draft=hasRequest()?{subject:last.subject,body:last.body}:{subject:last.previewSubject,body:last.previewBody};
   if(typeof draft.subject==='string')subject.value=draft.subject;
   if(typeof draft.body==='string')body.value=draft.body;
  }
 }
 check.addEventListener('change',toggle);request.addEventListener('input',toggle);
 const facts=s=>{
  const c=s?.c?.info||{},m={actions:s?.c?.state?.actions||[]};
  if(Object.hasOwn(c,'email'))m.email=c.email??null;
  if(typeof c.whatsappNumber==='string')m.whatsappNumber=c.whatsappNumber;
  else if(typeof c.whatsapp==='string')m.whatsappNumber=c.whatsapp;
  else if(c.whatsappNumber===null||c.whatsapp===null)m.whatsappNumber=null;
  if(c.whatsappVerified===true&&m.whatsappNumber)m.whatsappVerified=true;
  return m;
 };
 const labels={ready:'Send email',queued:'Email queued',attempting:'Sending email…',confirmed_sent:'Email sent',recorded:'Email previously recorded',locked:'Email already recorded',accepted:'Campaigns submission recorded',unconfirmed:'Verify previous email',blocked:'Email blocked',unavailable:'Email status unavailable',checking:'Checking…',sending:'Submitting email…',pilot_only:'Send email',pilot_admin:'Send email',assignment_required:'Send email',manual_review:'Verify previous record'};
 const messages={
  ready:'The first introduction is a preview. If the business has specifically requested an email, record that request to prepare and send the individual reply.',
  queued:'The existing mail worker has the queued message. Duplicate submission is locked.',
  attempting:'The mail worker is submitting the message. Do not send again.',
  confirmed_sent:'Zoho accepted the email and a provider message reference was recorded. Inbox delivery is not independently confirmed.',
  recorded:'Earlier email activity is recorded; verify the original message before any further action.',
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
  manual_review:'A previous manual sent record needs reconciliation. It has not been reset or counted as provider-confirmed.'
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
  last={...facts(s),...server};
  const indicatorState=state==='queued'||state==='sending'?'attempting':state==='manual_review'?'unconfirmed':
    ['pilot_only','pilot_admin','assignment_required'].includes(state)?'unavailable':state;
  globalThis.TeyzaContactIndicators.render(indicators,{...last,emailState:indicatorState});
  ready=state==='ready';
  panel.style.display=ready?'block':'none';
  button.textContent=labels[state]||labels.unavailable;
  status.textContent=messages[state]||messages.unavailable;
  if(typeof server.subject==='string')subject.value=server.subject;
  if(typeof server.body==='string')body.value=server.body;
  toggle();
  if(state==='queued'||state==='attempting')schedule(s);else stopPoll();
 }
 function view(email){
  body.hidden=false;subject.hidden=false;
  body.readOnly=email||originalBodyReadOnly;subject.readOnly=email||originalSubjectReadOnly;
  body.maxLength=email?3000:5000;
  if(email){
   legacy.hidden=true;$('campaign-open').hidden=true;
   for(const b of button.parentElement?.querySelectorAll('button')||[]){
    if(b!==button&&['Preview','Copy draft','Record prepared'].includes(b.textContent.trim())){
     if(!hiddenButtons.has(b))hiddenButtons.set(b,b.hidden);b.hidden=true;
    }
   }
  }else{
   for(const [b,hidden] of hiddenButtons)b.hidden=hidden;
   hiddenButtons.clear();panel.style.display='none';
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
  if(!s){active=null;check.checked=false;request.value='';panel.style.display='none';indicators.replaceChildren();return;}
  if(!active||active.key!==s.key||active.seq!==s.seq||active.g!==s.g){check.checked=false;request.value='';polls=0;}
  active=s;
  if(composerChannel!=='email'){globalThis.TeyzaContactIndicators.render(indicators,facts(s));return;}
  const draft=teyzaFirstIntroduction(s.c.state||{});
  subject.value=draft.emailSubject;body.value=draft.emailBody;
  if(!valid(s)){apply(s,'unavailable');button.textContent=s.recipient?'Check business email':'Email missing';return;}
  if(pending.has(s.key)){apply(s,'sending',last);return;}
  apply(s,'checking');
  await readStatus(s,n);
 }
 button.disabled=true;
 button.onclick=async function(event){
  if(composerChannel!=='email'){if(typeof previousClick==='function')return previousClick.call(this,event);return;}
  const s=selection();
  if(!ready||!valid(s)||button.disabled||!hasRequest()||pending.has(s.key))return;
  if(subject.value!==last.subject||body.value!==last.body){
   subject.value=last.subject||'';body.value=last.body||'';status.textContent='Review the restored individual reply before clicking Send email again.';return;
  }
  const reference=request.value.trim();const n=++revision;stopPoll();polls=0;pending.add(s.key);check.checked=false;request.value='';apply(s,'sending',last);
  try{
   const r=await api('communications/queue',{action:'send_requested',placeId:s.c.placeId,recipient:s.recipient,requestReference:reference,attested:true});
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
