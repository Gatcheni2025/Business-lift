// Save & Send controls for the installed Admin composer.
// No automatic permission is inferred from a directory address.
const refreshTeyzaVoucherSend=(()=>{
 const button=$('send-disabled'),legacy=$('live-send-fields'),status=$('compose-status');
 const pending=new Set();
 let revision=0,readyKey='',active=null,canAttest=false,model={};
 legacy.hidden=true;
 $('campaign-open').hidden=true;
 const labels={ready:'Save & Send email',permission_required:'Email permission required',accepted:'Submitted to Zoho',attempting:'Saving and sending…',unconfirmed:'Verification required',blocked:'Dispatch blocked',recorded:'Email sent (recorded)',locked:'Email already recorded',unavailable:'Email status unavailable',checking:'Checking…'};
 const make=(tag,txt)=>{const el=document.createElement(tag);if(txt)el.textContent=txt;return el;};
 const indicators=make('div');
 indicators.id='teyza-contact-indicators';
 indicators.setAttribute('role','status');
 indicators.setAttribute('aria-live','polite');
 indicators.style.margin='8px 0';
 status.before(indicators);
 const form=make('div');
 form.id='teyza-email-permission';
 form.style.cssText='display:none;margin:10px 0;padding:10px;border:1px solid #d1d5db;border-radius:8px';
 const field=make('input');
 field.type='text';field.maxLength=160;field.placeholder='Reference to actual email permission';
 field.setAttribute('aria-label','Email permission evidence reference');
 field.autocomplete='off';field.style.width='100%';
 const check=make('input');check.type='checkbox';
 const label=make('label');label.append(check,document.createTextNode(' I verified permission for this exact email address.'));
 form.append(make('strong','One-time email permission'),make('p','Full Admin only. Enter the reference to the actual permission. A listed email address is not consent.'),field,label);
 status.before(form);
 const validEvidence=()=>check.checked&&field.value.trim().length>=3&&field.value.trim().length<=160&&!/[\x00-\x1f\x7f]/.test(field.value);
 const clearEvidence=()=>{field.value='';check.checked=false;};
 const selection=()=>{
   const c=currentContact;
   if(!c)return null;
   return {c,seq:contactGeneration,g:generation,recipient:String(c.info?.email||'').trim().toLowerCase(),key:String(c.placeId)+'|'+String(c.info?.email||'').trim().toLowerCase()};
 };
 const current=s=>s&&s.g===generation&&s.seq===contactGeneration&&currentContact===s.c;
 const validRecipient=s=>current(s)&&!!s.recipient&&$('compose-to').value.trim().toLowerCase()===s.recipient&&$('compose-to').checkValidity();
 const facts=s=>{
   const c=s?.c?.info||{},data={actions:s?.c?.state?.actions||[]};
   if(Object.hasOwn(c,'email'))data.email=c.email??null;
   if(typeof c.whatsappNumber==='string')data.whatsappNumber=c.whatsappNumber;
   else if(typeof c.whatsapp==='string')data.whatsappNumber=c.whatsapp;
   else if(c.whatsappNumber===null||c.whatsapp===null)data.whatsappNumber=null;
   if(c.whatsappVerified===true&&data.whatsappNumber)data.whatsappVerified=true;
   return data;
 };
 function showIndicators(s,state,server={}){
   if(!current(s))return;
   model={...facts(s),...server,emailState:state};
   globalThis.TeyzaContactIndicators.render(indicators,model);
 }
 function permissionControls(){
   if(!canAttest||!validRecipient(active)||composerChannel!=='email')return;
   button.disabled=!validEvidence()||pending.has(active.key);
   button.textContent=button.disabled?'Confirm email permission':'Save & Send email';
   readyKey=button.disabled?'':active.key;
 }
 field.addEventListener('input',permissionControls);
 check.addEventListener('change',permissionControls);
 function apply(s,state,server={}){
   if(!current(s))return;
   showIndicators(s,state,server);
   // Never alter the existing WhatsApp sending control.
   if(composerChannel!=='email')return;
   legacy.hidden=true;
   $('campaign-open').hidden=true;
   button.textContent=labels[state]||labels.unavailable;
   button.disabled=state!=='ready'||!validRecipient(s);
   readyKey=button.disabled?'':s.key;
   canAttest=state==='permission_required'&&server.canRecordPermission===true;
   form.style.display=canAttest?'block':'none';
   if(canAttest)permissionControls();
   if(state==='permission_required'&&!canAttest)status.textContent='Full Admin must verify email permission before sending.';
   if(state==='accepted')status.textContent='Saved to CRM. Zoho accepted the email for processing; actual sending is not yet confirmed.';
   if(state==='blocked')status.textContent='Email is blocked by the outreach policy or a previous blocked submission.';
   if(state==='unconfirmed')status.textContent='Check Zoho Campaigns before any further action. Duplicate sending remains blocked.';
 }
 async function refresh(){
   const n=++revision,s=selection();
   readyKey='';canAttest=false;form.style.display='none';
   if(!s){active=null;clearEvidence();indicators.replaceChildren();return;}
   if(!active||active.key!==s.key||active.seq!==s.seq||active.g!==s.g)clearEvidence();
   active=s;
   if(composerChannel!=='email'){showIndicators(s,undefined);return;}
   if(!validRecipient(s)){apply(s,'unavailable');button.textContent=s.recipient?'Check business email':'Email missing';return;}
   if(pending.has(s.key)){apply(s,'attempting');return;}
   apply(s,'checking');
   try{
     const result=await api('communications/queue',{action:'status',placeId:s.c.placeId,recipient:s.recipient});
     if(n===revision&&current(s)&&composerChannel==='email')apply(s,result.state,result);
   }catch(e){
     if(n===revision&&current(s)&&composerChannel==='email'){apply(s,'unavailable');handleError(e,'compose-status');}
   }
 }
 button.disabled=true;button.textContent='Checking…';
 $('compose-body').maxLength=2000;
 button.onclick=async()=>{
   const s=selection();
   if(composerChannel!=='email'||!validRecipient(s)||button.disabled||readyKey!==s.key||pending.has(s.key))return;
   const subject=$('compose-subject').value,body=$('compose-body').value;
   if(!subject.trim()||subject.length>300||!body.trim()||body.length>2000){
     status.textContent='Check the subject and message (maximum 2,000 characters).';return;
   }
   const permission=canAttest?{evidence:field.value.trim(),attested:check.checked}:{};
   if(canAttest&&!validEvidence())return;
   ++revision;pending.add(s.key);apply(s,'attempting',model);
   status.textContent='Saving business and submitting to Zoho Campaigns…';
   try{
     const result=await api('communications/queue',{action:'save_send',placeId:s.c.placeId,recipient:s.recipient,subject,body,...permission});
     if(result.state!=='accepted')throw Error('Campaigns did not confirm acceptance.');
     if(current(s)&&composerChannel==='email'){clearEvidence();apply(s,'accepted',result);}
   }catch(e){
     if(current(s)&&composerChannel==='email'){apply(s,'unconfirmed');handleError(e,'compose-status');}
   }finally{
     pending.delete(s.key);
     if(current(s)&&composerChannel==='email')await refresh();
   }
 };
 return refresh;
})();
