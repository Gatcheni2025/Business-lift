import {mountPublicEvidence,createPublicEvidenceApi} from './registration-public-evidence.mjs';
import {createPublicContactApi} from './registration-public-contact.mjs';
import {registrationHandoffLinks,startRegistrationHandoff} from './registration-form-model.mjs';
const el=id=>document.getElementById(id);
const gate=el('pilot-gate'),signin=el('pilot-signin'),intent=el('pilot-intent'),exit=el('pilot-exit'),notice=el('pilot-notice');
const phonePanel=el('pilot-phone'),sendForm=el('pilot-phone-send'),confirmForm=el('pilot-phone-confirm');
const whatsappForm=el('pilot-whatsapp'),choice=el('pilot-whatsapp-choice'),contactConsent=el('pilot-whatsapp-contact');
const evidencePanel=el('pilot-evidence-location');
let firebase=null,busy=false,challenge=null,phonePurpose='primary',whatsappProof=null;
let currentRegistrationPage=0,registrationProvider=null,cancelHandoff=()=>{};
function presentHandoff(parent,automatic=false){
 cancelHandoff();
 const links=registrationHandoffLinks(registrationProvider,navigator);
 const owner=firebase?.auth.currentUser?.uid;
 if(!links||!owner||!parent.isConnected)return;
 const root=document.createElement('section');root.className='teyza-app-handoff';parent.append(root);
 const h=document.createElement('h3');h.textContent='Continue in the Teyza app';root.append(h);
 const info=document.createElement('p');info.textContent=links.store?'Opening Teyza. If the app is not installed or the browser cannot open it, use your app store. Sign in with the same account.':'Registration is complete. On your phone, open or install Teyza and sign in with the same account.';root.append(info);
 const link=(label,url,primary=false)=>{
  const node=document.createElement('a');node.textContent=label;node.href=url;node.className=(primary?'primary':'secondary')+' block';
  node.addEventListener('click',()=>cancelHandoff());root.append(node);
 };
 if(links.store){link('Open Teyza app',links.manualApp,true);link(links.device==='android'?'Download from Google Play':'Download from the App Store',links.store);}
 else{link('Google Play',links.android);link('App Store',links.iphone);}
 if(automatic&&links.store)cancelHandoff=startRegistrationHandoff(links,{stillCurrent:()=>root.isConnected&&firebase?.auth.currentUser?.uid===owner});
}
function progress(step,detail){
 const stages={0:[1,'Secure sign-in'],1:[2,'Mobile verification'],2:[3,'WhatsApp preference'],3:[4,'Business details'],4:[5+(Number.isInteger(detail)?Math.max(0,Math.min(2,detail)):0),['Owner selfie','Business premises','Legal document'][Number.isInteger(detail)?detail:0]||'Verification documents'],5:[8,'Business location'],7:[9,detail==='submit'?'Confirm business details':'Verification status'],8:[10,'Free listing and voucher'],9:detail==='status'?[12,'Registration status']:[11,'Choose Teyza services'],10:[12,'Registration approved']};
 const [number,title]=stages[step]||stages[0],changed=number!==currentRegistrationPage;
 const items=[...document.querySelectorAll('.rail-steps li')],group=number<=1?0:number<=3?1:number<=7?2:number===8?3:4;
 items.forEach((x,i)=>{if(i===group)x.setAttribute('aria-current','step');else x.removeAttribute('aria-current');x.dataset.complete=String(i<group);});
 el('pilot-step').textContent='STEP '+number+' OF 12';el('page-title').textContent=title;
 el('registration-step-count').textContent='Step '+number+' of 12 · '+title;el('registration-progress').value=number;
 if(changed&&currentRegistrationPage>0)el('page-title').scrollIntoView({block:'start',behavior:'instant'});
 currentRegistrationPage=number;
}
function updateChoice(){contactConsent.disabled=choice.value==='none';if(contactConsent.disabled)contactConsent.checked=false;}
function resetWhatsapp(){whatsappForm.hidden=true;choice.value='';contactConsent.checked=false;whatsappProof=null;phonePurpose='primary';progress(0);}
async function showWhatsapp(resume=false){
 whatsappProof=await api.whatsappStatus();resetPhone();
 if(resume&&whatsappProof.choice){await showBusiness();return;}whatsappForm.hidden=false;progress(2);
 el('pilot-whatsapp-primary').textContent=whatsappProof.primaryPhone;
 el('pilot-whatsapp-secondary').textContent=whatsappProof.secondaryPhone?'Different number already verified: '+whatsappProof.secondaryPhone:'';
 choice.value=whatsappProof.choice||'';contactConsent.checked=whatsappProof.serviceContactConsent;updateChoice();
 message(whatsappProof.choice?'Your saved WhatsApp preference is ready to review or update.':'Mobile number verified. Choose how Teyza may contact you.');
}
function normalizePhone(value){const compact=value.trim().replace(/[\s()-]/g,'');const normalized=/^0[1-9]\d{8}$/.test(compact)?'+27'+compact.slice(1):compact;return /^\+27[1-9]\d{8}$/.test(normalized)?normalized:null;}
function resetPhone(){challenge=null;el('pilot-phone-back').hidden=true;phonePanel.hidden=true;sendForm.hidden=false;confirmForm.hidden=true;el('pilot-otp').value='';el('pilot-phone-number').value='';el('pilot-phone-consent').checked=false;}
async function finishPhone(result){const secondary=phonePurpose==='whatsapp';resetPhone();if(api.whatsappEnabled()){try{await showWhatsapp(!secondary);if(secondary){choice.value='different';updateChoice();message('Different number verified. Review your WhatsApp preference and continue.');}return;}catch{api.clear();message('Number verified and recorded. Sign out, then reopen the secure registration page to resume your saved proof. Do not request another SMS.',true);try{await firebase.signOut(firebase.auth);}catch{}return;}}api.clear();message('Mobile number '+result.phone+' verified and recorded on the VPS. Business registration is not yet complete.');try{await firebase.signOut(firebase.auth);}catch{}}
const api=createPublicContactApi({session:()=>firebase?.auth.currentUser});
function message(text,error=false){notice.textContent=text;notice.dataset.error=String(error);}
async function run(action){
 if(busy)return;busy=true;
 const controls=[...document.querySelectorAll('button,input,select')].map(x=>[x,x.disabled]);
 controls.forEach(([x])=>x.disabled=true);
 try{await action();}
 catch(e){message('The secure sign-in or submission could not be completed. Please try again or contact your Teyza administrator.',true);}
 finally{busy=false;controls.forEach(([x,was])=>{if(x.isConnected)x.disabled=was;});if(!whatsappForm.hidden)updateChoice();}
}
async function startRegistration(){
 if(!await api.readiness()){message('Secure registration is not open yet. No personal details have been collected by this page.',true);gate.hidden=false;return;}
 firebase=await import('./registration-pilot-firebase.mjs?v=4');await firebase.ready;
 await firebase.signOut(firebase.auth);
 gate.hidden=true;signin.hidden=false;exit.hidden=false;
 message('Choose your original sign-in provider to continue. No invitation is required.');
}
gate.addEventListener('submit',e=>{e.preventDefault();void run(startRegistration);});
progress(0);
void run(startRegistration);
document.querySelectorAll('[data-provider]').forEach(button=>button.addEventListener('click',()=>void run(async()=>{
 const result=await firebase.social(button.dataset.provider);
 if(!result?.user?.uid)throw Error('No verified session');
 registrationProvider=button.dataset.provider;
 signin.hidden=true;
 // Final status is a separate, owner-bound lookup that survives evidence expiry.
 // Failure is not proof of absence: the original admission service still checks identity.
 try{
  const f=await createPublicEvidenceApi({session:()=>firebase?.auth.currentUser}).finalStatus();
  if(['approved','pending_review','rejected','verification_expired'].includes(f.state)){
   intent.hidden=true;evidencePanel.hidden=false;evidencePanel.replaceChildren();progress(f.state==='approved'?10:9,'status');
   const p=document.createElement('p');p.textContent=({approved:f.membershipActive?(f.mapPublicationPending?'Your business is approved and membership is active. Map placement is pending verification.':'Your business is approved and membership is active.'):'Your business is approved. Listing activation is pending.',pending_review:'Registration submitted successfully. You have completed all steps. Teyza will notify you after final review.',rejected:'Your application was not approved. '+(f.reason||'Contact Teyza support.'),verification_expired:'Your verification expired. Contact Teyza support before restarting.'})[f.state];
   p.className='teyza-decision-status';evidencePanel.append(p);message('Signed in. Your registration status was loaded.');
   if(f.state==='pending_review'&&f.membership?.paymentState==='card_required'){
    el('page-title').textContent='Complete card verification';
    p.textContent='R0 today. After your bank confirms your card, refresh here to check your application. If you stopped during setup, wait 10 minutes before retrying.';
    const setup=document.createElement('button');setup.type='button';setup.className='primary block';setup.textContent='Verify card at R0';
    setup.onclick=()=>void run(async()=>{try{await createPublicEvidenceApi({session:()=>firebase?.auth.currentUser}).startCard(f.membership.tier);}
     catch{message('Verification may still be pending. Refresh to check your status.');}});
    const retry=document.createElement('button');retry.type='button';retry.className='secondary block';retry.textContent='Refresh verification';retry.onclick=()=>window.location.reload();
    evidencePanel.append(setup,retry);return;
   }
   if(f.state==='pending_review'){el('page-title').textContent='Registration complete!';presentHandoff(evidencePanel,false);}
   if(f.state==='approved'){for(const [label,url] of [['Download for Android','https://teyza.co.za/a.html'],['Download for iPhone','https://teyza.co.za/i.html']]){const a=document.createElement('a');a.href=url;a.textContent=label;a.className='secondary block';evidencePanel.append(a);}}
   if(f.state==='approved'){
    const owner=firebase.auth.currentUser.uid,billingApi=createPublicEvidenceApi({session:()=>firebase?.auth.currentUser});
    const section=document.createElement('section');evidencePanel.append(section);
    const status=document.createElement('p');section.append(status);
    const current=()=>section.isConnected&&firebase?.auth.currentUser?.uid===owner;
    const date=t=>new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeZone:'Africa/Johannesburg'}).format(t);
    const render=b=>{
     if(!current())return;section.replaceChildren(status);
     status.textContent=b.mode==='voucher'?'Voucher listing. No automatic monthly charges.':b.automaticRenewal?'R99 monthly listing membership.':'Automatic renewal cancelled.';
     if(b.paidUntil!==null)status.textContent+=' Paid or credited until '+date(b.paidUntil)+'.';
     if(b.nextChargeAt!==null)status.textContent+=' Next charge: '+date(b.nextChargeAt)+'.';
     if(b.chargeInProgress)status.textContent+=' A previously dispatched charge is awaiting confirmation; contact support if unresolved.';
     if(b.authorizationUrl){const a=document.createElement('a');a.href=b.authorizationUrl;a.textContent='Complete secure Paystack authorization';a.className='secondary block';section.append(a);}
     if(b.mode==='card'&&b.automaticRenewal){
      const button=document.createElement('button');button.type='button';button.textContent='Cancel future R99 renewals';section.append(button);
      button.onclick=()=>void run(async()=>{if(!current()||!window.confirm('Stop future monthly charges? Your current paid period remains available. A charge already dispatched may still complete.'))return;
       button.disabled=true;try{const r=await billingApi.cancelBilling();if(r.automaticRenewal)throw Error('Cancellation was not confirmed.');render(r);}finally{if(current())button.disabled=false;}});
     }
    };
    if(f.membership){
     const showPlan=x=>{
      if(!current()||!x.membership)return;
      section.replaceChildren(status);
      const m=x.membership;
      const add=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;section.append(n);return n;};
      status.textContent=(m.tier==='plus'?'Business Plus':'Business Listing')+' · '+(x.membershipActive?'Active':'Approved, awaiting activation');
      add('p',m.cancelled?'Future payments cancelled.':m.nextDue?'Next payment R'+m.renewalCents/100+' on '+date(new Date(m.nextDue))+'.':'First payment R59. Then R'+m.renewalCents/100+' per month.');
      const action=(text,fn)=>{const b=add('button',text);b.type='button';b.className='secondary block';b.onclick=()=>void run(async()=>{if(!current())return;b.disabled=true;try{showPlan(await fn());}finally{if(current())b.disabled=false;}});};
      if(m.paymentState==='checkout'&&/^https:\/\/checkout\.paystack\.com\/[a-zA-Z0-9_-]+$/.test(m.checkoutUrl)){
       const link=add('a','Pay R'+(m.cycle?m.renewalCents/100:59)+' securely with Paystack');link.href=m.checkoutUrl;link.className='primary block';
      }else if(m.paymentState==='failed')action('Retry with another card',()=>billingApi.manageMembership('retry'));
      else if(m.paymentState==='review')add('p','Your payment needs a review. Please contact support before paying again.');
      else if(['queued','processing'].includes(m.paymentState))add('p','Payment is being prepared or verified. Refresh in a minute.');
      action('Refresh payment status',()=>billingApi.finalStatus());
      if(!m.cancelled)action('Cancel future payments',()=>window.confirm('Cancel future payments? An existing payment may still complete.')?billingApi.manageMembership('cancel'):Promise.resolve(x));
      for(const r of m.receipts)add('p','Receipt · '+date(new Date(r.paidAt))+' · R'+r.amountCents/100+' · '+r.reference);
     };
     showPlan(f);
    }else try{render(await billingApi.billingStatus());}catch{if(current())status.textContent='Membership billing status is temporarily unavailable. Contact Teyza support.';}
   }
   return;
  }
 }catch{/* admission still enforces existing account checks */}
 intent.hidden=false;message('Signed in. Select your registration intention.');
})));
intent.addEventListener('submit',e=>{e.preventDefault();void run(async()=>{
 if(!el('pilot-consent').checked)return;
 const result=await api.intake(el('pilot-intent-choice').value);
 intent.hidden=true;signin.hidden=true;
 if(result.status==='pending_identity_review'&&api.phoneEnabled()){
  let status;
  try{status=await api.phoneStatus();}catch(e){intent.hidden=false;message('Identity recorded, but mobile verification is unavailable for this session. Use the original social account.',true);return;}
  if(status.status==='phone_verified'){await finishPhone(status);return;}
  phonePurpose='primary';progress(1);phonePanel.hidden=false;message('Identity recorded. Verify your mobile number to continue.');return;
 }
 api.clear();
 message(result.status==='pending_identity_review'?'Your identity request has been recorded on the VPS and is waiting for independent Admin review. No business account, approval or payment has been created.':'Your account requires assisted account matching. Contact Teyza support before continuing.');
 try{await firebase.signOut(firebase.auth);}catch{/* Intake succeeded; keep exit available. */}
});});
exit.addEventListener('click',()=>void run(async()=>{
 cancelHandoff();registrationProvider=null;api.clear();if(firebase)await firebase.signOut(firebase.auth);
 resetPhone();resetWhatsapp();evidencePanel.hidden=true;evidencePanel.replaceChildren();signin.hidden=true;intent.hidden=true;exit.hidden=true;gate.hidden=false;el('phone-title').textContent='Verify your mobile number';el('pilot-phone-help').textContent='Use your own South African mobile number. Verification is part of the secure registration, not a business approval.';
 el('pilot-consent').checked=false;el('pilot-intent-choice').value='';
 message('Signed out. Use the same social account to resume.');
}));

sendForm.addEventListener('submit',e=>{e.preventDefault();void run(async()=>{
 const phone=normalizePhone(el('pilot-phone-number').value);
 if(!phone||!el('pilot-phone-consent').checked){message('Enter a valid South African number and confirm SMS consent.',true);return;}
 try{
  const result=await (phonePurpose==='whatsapp'?api.sendWhatsapp(phone):api.sendPhone(phone));
  challenge={id:result.challengeId,phone,expiresAt:result.expiresAt};
  sendForm.hidden=true;confirmForm.hidden=false;el('pilot-phone-back').hidden=true;message(result.status==='sms_pending_confirmation'?'SMS delivery confirmation is pending. If you received the six-digit code, enter it below. Do not request another SMS.':'Verification SMS requested for '+result.phone+'. Enter the six-digit code.');
 }catch(e){message(/^SMS verification unavailable\. Reference: SMS-(?:HTTP-\d{3}|TWILIO-[A-Z0-9_-]{3,48})$/.test(e?.message||'')?e.message:'SMS could not be requested. Check the number and try again after the cooldown.',true);}
});});
confirmForm.addEventListener('submit',e=>{e.preventDefault();void run(async()=>{
 const code=el('pilot-otp').value.trim();el('pilot-otp').value='';
 if(!challenge||Date.now()>=challenge.expiresAt){challenge=null;confirmForm.hidden=true;sendForm.hidden=false;message('The challenge expired. Request a new code.',true);return;}
 try{await finishPhone(await (phonePurpose==='whatsapp'?api.confirmWhatsapp(challenge.phone,challenge.id,code):api.confirmPhone(challenge.phone,challenge.id,code)));}
 catch(e){
  if(e?.message==='SMS verification unavailable. Reference: SMS-TWILIO-AWAITING-ACK'&&challenge&&Date.now()<challenge.expiresAt){
   message('Twilio has not yet confirmed the matching SMS attempt. Keep this page open and try the same code again shortly. Do not request another SMS.',true);return;
  }
  challenge=null;confirmForm.hidden=true;sendForm.hidden=false;message(/^SMS verification unavailable\. Reference: SMS-(?:HTTP-\d{3}|TWILIO-[A-Z0-9_-]{3,48})$/.test(e?.message||'')?e.message:'Mobile verification was not confirmed. Request a fresh code after the cooldown.',true);
 }
});});
el('pilot-phone-retry').addEventListener('click',()=>{
 if(busy)return;
 if(challenge&&Date.now()<challenge.expiresAt){message('A verification challenge is still active. Enter the existing code, or request another after it expires.',true);return;}
 challenge=null;el('pilot-otp').value='';confirmForm.hidden=true;sendForm.hidden=false;
 message('Request a fresh SMS when the previous challenge has expired and the cooldown has passed.');
});

choice.addEventListener('change',updateChoice);
whatsappForm.addEventListener('submit',e=>{e.preventDefault();void run(async()=>{
 const selected=choice.value;
 if(!['same','different','none'].includes(selected))return;
 if(selected==='different'&&!whatsappProof?.secondaryPhone){
  phonePurpose='whatsapp';whatsappForm.hidden=true;resetPhone();phonePanel.hidden=false;el('pilot-phone-back').hidden=false;progress(2);
  el('phone-title').textContent='Verify your different WhatsApp number';
  el('pilot-phone-help').textContent='Use your own different South African number. SMS verifies number ownership only; it does not confirm that WhatsApp is installed.';
  message('Verify the different number via Twilio SMS. The existing daily send limit still applies.');return;
 }
 const result=await api.saveWhatsapp(selected,selected!=='none'&&contactConsent.checked);
 if(result.choice!==selected)throw Error('Preference not saved');
 await showBusiness();
});});

el('pilot-phone-back').addEventListener('click',()=>void run(async()=>{if(phonePurpose==='whatsapp'&&!challenge)await showWhatsapp();}));


async function showBusiness(){
 whatsappForm.hidden=true;phonePanel.hidden=true;evidencePanel.hidden=false;progress(3);evidencePanel.replaceChildren();
 try{
  await mountPublicEvidence(evidencePanel,{session:()=>firebase?.auth.currentUser,onStage:progress,onHandoff:(parent,automatic)=>{presentHandoff(parent,automatic);}});
  message('Contact verification saved. Continue with your genuine business details.');
 }catch{
  evidencePanel.replaceChildren();
  const p=document.createElement('p');p.textContent='Your contact verification is saved on the VPS. Secure business verification is not available yet. No business application has been submitted.';
  const retry=document.createElement('button');retry.type='button';retry.className='secondary block';retry.textContent='Retry secure verification';retry.onclick=()=>void run(showBusiness);
  evidencePanel.append(p,retry);message('Contact verification saved. You can resume using the same account.');
 }
}
