// Manual correspondence recorder. No outbound mail is sent from this interface.
const refreshTeyzaVoucherSend=(()=>{
 const button=$('send-disabled'),status=$('compose-status'),legacy=$('live-send-fields'),body=$('compose-body'),oldSubject=$('compose-subject');
 const previousClick=button.onclick;
 const pending=new Set();
 let active=null,revision=0,ready=false,last={};
 const make=(tag,txt)=>{const e=document.createElement(tag);if(txt)e.textContent=txt;return e;};
 const indicators=make('div');indicators.id='teyza-contact-indicators';indicators.setAttribute('role','status');indicators.setAttribute('aria-live','polite');status.before(indicators);
 const panel=make('div');panel.id='teyza-mailbox-record';panel.style.cssText='display:none;margin:10px 0;padding:12px;border:1px solid #d1d5db;border-radius:8px';
 const mailbox=make('a','Open support mailbox');mailbox.href='https://mail.zoho.com/';mailbox.target='_blank';mailbox.rel='noopener noreferrer';
 const subject=make('input');subject.type='text';subject.maxLength=300;subject.placeholder='Subject of the actual sent email';subject.setAttribute('aria-label','Actual sent email subject');subject.style.cssText='width:100%;margin:8px 0';
 const checkbox=make('input');checkbox.type='checkbox';checkbox.style.cssText='width:18px;height:18px;min-width:18px;margin:0 8px 0 0';
 const label=make('label');label.style.cssText='display:flex;align-items:center;gap:4px;text-align:left';label.append(checkbox,document.createTextNode('I checked the matching non-promotional business correspondence in support@teyza.co.za Sent Items.'));
 panel.append(make('strong','Record sent correspondence'),make('p','Send legitimate ordinary business correspondence in the support mailbox. This screen only saves a record; it never sends or enrolls contacts in a campaign.'),mailbox,subject,label);
 status.before(panel);
 const selection=()=>{const c=currentContact;if(!c)return null;const recipient=String(c.info?.email||'').trim().toLowerCase();return {c,recipient,key:String(c.placeId)+'|'+recipient,seq:contactGeneration,g:generation};};
 const current=s=>s&&s.c===currentContact&&s.seq===contactGeneration&&s.g===generation&&composerChannel==='email';
 const valid=s=>current(s)&&!!s.recipient&&$('compose-to').value.trim().toLowerCase()===s.recipient&&$('compose-to').checkValidity();
 const confirmed=()=>checkbox.checked&&subject.value.trim().length>0&&subject.value.trim().length<=300&&!/[\x00-\x1f\x7f]/.test(subject.value);
 const clear=()=>{checkbox.checked=false;subject.value='';};
 function toggle(){
  button.disabled=!ready||!valid(active)||!confirmed()||pending.has(active?.key);
 }
 checkbox.addEventListener('change',toggle);subject.addEventListener('input',toggle);
 const facts=s=>{
  const c=s?.c?.info||{},m={actions:s?.c?.state?.actions||[]};
  if(Object.hasOwn(c,'email'))m.email=c.email??null;
  if(typeof c.whatsappNumber==='string')m.whatsappNumber=c.whatsappNumber;
  else if(typeof c.whatsapp==='string')m.whatsappNumber=c.whatsapp;
  else if(c.whatsappNumber===null||c.whatsapp===null)m.whatsappNumber=null;
  if(c.whatsappVerified===true&&m.whatsappNumber)m.whatsappVerified=true;
  return m;
 };
 const labels={ready:'Save sent email',recorded:'Email sent (recorded)',locked:'Email already recorded',accepted:'Submitted to Zoho',attempting:'Email submission pending',unconfirmed:'Check previous submission',blocked:'Email record blocked',unavailable:'Email status unavailable',checking:'Checking…',saving:'Saving record…'};
 const messages={ready:'No sent email recorded. Save only after checking the actual message in Sent Items.',recorded:'Saved permanently. This is a staff-recorded send, not provider-confirmed delivery.',locked:'An email is already recorded for this business or address.',accepted:'A previous Campaigns submission is locked. Check Zoho before further action.',attempting:'A previous submission is still pending.',unconfirmed:'Reconcile the previous submission in Zoho; do not resend.',blocked:'This contact is blocked or has opted out.',unavailable:'Reopen the authorized business contact and check the email.',checking:'Checking existing records…',saving:'Saving the actual correspondence record…'};
 function apply(s,state,server={}){
  if(!current(s))return;
  last={...facts(s),...server};
  globalThis.TeyzaContactIndicators.render(indicators,{...last,emailState:state==='ready'||state==='saving'?undefined:state});
  ready=state==='ready';
  panel.style.display=ready?'block':'none';
  button.textContent=labels[state]||labels.unavailable;
  status.textContent=messages[state]||messages.unavailable;
  toggle();
 }
 function view(email){
  // Leave the existing WhatsApp composer and its actions available.
  body.hidden=email;oldSubject.hidden=email;
  for(const b of button.parentElement?.querySelectorAll('button')||[]){
   if(b!==button&&['Preview','Copy draft','Record prepared'].includes(b.textContent.trim()))b.hidden=email;
  }
  if(email){legacy.hidden=true;$('campaign-open').hidden=true;}
  else panel.style.display='none';
 }
 async function refresh(){
  const n=++revision,s=selection();ready=false;
  view(composerChannel==='email');
  if(!s){active=null;clear();panel.style.display='none';indicators.replaceChildren();return;}
  if(!active||active.key!==s.key||active.seq!==s.seq||active.g!==s.g)clear();
  active=s;
  if(composerChannel!=='email'){globalThis.TeyzaContactIndicators.render(indicators,facts(s));return;}
  if(!valid(s)){apply(s,'unavailable');button.textContent=s.recipient?'Check business email':'Email missing';return;}
  if(pending.has(s.key)){apply(s,'saving',last);return;}
  apply(s,'checking');
  try{
   const r=await api('communications/queue',{action:'status',placeId:s.c.placeId,recipient:s.recipient});
   if(n===revision&&current(s))apply(s,r.state,r);
  }catch(e){if(n===revision&&current(s)){apply(s,'unavailable');handleError(e,'compose-status');}}
 }
 button.disabled=true;
 button.onclick=async function(event){
  if(composerChannel!=='email'){if(typeof previousClick==='function')return previousClick.call(this,event);return;}
  const s=selection();
  if(!ready||!valid(s)||button.disabled||!confirmed()||pending.has(s.key))return;
  const actualSubject=subject.value.trim();
  ++revision;pending.add(s.key);apply(s,'saving',last);
  try{
   const r=await api('communications/queue',{action:'record_mail',placeId:s.c.placeId,recipient:s.recipient,subject:actualSubject,attested:true});
   if(r.state!=='recorded')throw Error('The record was not confirmed.');
   if(current(s)){clear();apply(s,'recorded',r);}
  }catch(e){if(current(s)){apply(s,'unavailable');handleError(e,'compose-status');}}
  finally{pending.delete(s.key);if(current(s))await refresh();}
 };
 return refresh;
})();
