import {createPilotApi} from './registration-identity-pilot-model.mjs?v=8';
import {createEvidenceLocationApi,mountEvidenceLocationStage} from './registration-evidence-location-pilot.mjs?v=8';
const el=id=>document.getElementById(id);
const gate=el('pilot-gate'),signin=el('pilot-signin'),intent=el('pilot-intent'),exit=el('pilot-exit'),notice=el('pilot-notice');
const phonePanel=el('pilot-phone'),sendForm=el('pilot-phone-send'),confirmForm=el('pilot-phone-confirm');
const whatsappForm=el('pilot-whatsapp'),choice=el('pilot-whatsapp-choice'),contactConsent=el('pilot-whatsapp-contact');
const businessForm=el('pilot-business'),category=el('pilot-business-category'),businessType=el('pilot-business-type'),legal=el('pilot-business-legal');
const businessTypes={"spaza":["spaza_shop","tuck_shop","mini_market","general_dealer","small_grocery","fruit_vegetables","butchery","bakery","takeaway","restaurant","cafe","clothing_shop","hardware_store","cellphone_shop","furniture_store","electronics_shop","beauty_products_shop","household_goods_shop","sporting_goods_shop","stationery_shop","agricultural_products_shop","automotive_parts_shop","building_supplies_shop","food_products_shop","other_product_seller"],"retail":["manufacturing_food","manufacturing_clothing","manufacturing_furniture","manufacturing_building_materials","manufacturing_metal","manufacturing_packaging","manufacturing_household","manufacturing_other","salon","barber","beauty_nails","tailoring","laundry","upholstery","car_wash","mechanic","tyre_repair","phone_repair","printing","cleaning","plumber","electrician","building","photography","catering","professional_services","financial_services","tech_services","logistics","education_training","health_wellness","agriculture","events","accommodation","other_services"],"wholesale":["wholesale_supplier"]};
const evidencePanel=el('pilot-evidence-location');
let firebase=null,busy=false,challenge=null,phonePurpose='primary',whatsappProof=null;
function progress(step){const items=[...document.querySelectorAll('.rail-steps li')];items.forEach((x,i)=>{if(i===(step>=5?3:step>=3?2:Math.min(step,1)))x.setAttribute('aria-current','step');else x.removeAttribute('aria-current');});el('pilot-step').textContent=step===0?'STEP 1 · PRIVATE PILOT':step===1?'STEP 2 · MOBILE VERIFICATION':step===2?'STEP 3 · WHATSAPP PREFERENCE':step===3?'STEP 4 · BUSINESS DETAILS':step===4?'STEP 5 · PHOTOGRAPHS AND DOCUMENTS':'STEP 6 · LOCATION AND BUSINESS CLAIM';}
function updateChoice(){contactConsent.disabled=choice.value==='none';if(contactConsent.disabled)contactConsent.checked=false;}
function resetWhatsapp(){whatsappForm.hidden=true;choice.value='';contactConsent.checked=false;whatsappProof=null;phonePurpose='primary';progress(0);}
async function showWhatsapp(resume=false){
 whatsappProof=await api.whatsappStatus();resetPhone();
 if(resume&&whatsappProof.choice&&api.businessEnabled()){await showBusiness();return;}whatsappForm.hidden=false;progress(2);
 el('pilot-whatsapp-primary').textContent=whatsappProof.primaryPhone;
 el('pilot-whatsapp-secondary').textContent=whatsappProof.secondaryPhone?'Different number already verified: '+whatsappProof.secondaryPhone:'';
 choice.value=whatsappProof.choice||'';contactConsent.checked=whatsappProof.serviceContactConsent;updateChoice();
 message(whatsappProof.choice?'Your saved WhatsApp preference is ready to review or update.':'Mobile number verified. Choose how Teyza may contact you.');
}
function normalizePhone(value){const compact=value.trim().replace(/[\s()-]/g,'');const normalized=/^0[1-9]\d{8}$/.test(compact)?'+27'+compact.slice(1):compact;return /^\+27[1-9]\d{8}$/.test(normalized)?normalized:null;}
function resetPhone(){challenge=null;el('pilot-phone-back').hidden=true;phonePanel.hidden=true;sendForm.hidden=false;confirmForm.hidden=true;el('pilot-otp').value='';el('pilot-phone-number').value='';el('pilot-phone-consent').checked=false;}
async function finishPhone(result){const secondary=phonePurpose==='whatsapp';resetPhone();if(api.whatsappEnabled()){try{await showWhatsapp(!secondary);if(secondary){choice.value='different';updateChoice();message('Different number verified. Review your WhatsApp preference and continue.');}return;}catch{api.clear();message('Number verified and recorded. Sign out, then reopen the pilot to resume your saved proof. Do not request another SMS.',true);try{await firebase.signOut(firebase.auth);}catch{}return;}}api.clear();message('Mobile number '+result.phone+' verified and recorded on the VPS. Business registration is not yet complete.');try{await firebase.signOut(firebase.auth);}catch{}}
const api=createPilotApi({session:()=>firebase?.auth.currentUser});
function message(text,error=false){notice.textContent=text;notice.dataset.error=String(error);}
async function run(action){
 if(busy)return;busy=true;
 const controls=[...document.querySelectorAll('button,input,select')];
 controls.forEach(x=>x.disabled=true);
 try{await action();}
 catch(e){message('The private sign-in or submission could not be completed. Please try again or contact your Teyza administrator.',true);}
 finally{busy=false;controls.forEach(x=>x.disabled=false);if(!whatsappForm.hidden)updateChoice();if(!businessForm.hidden)updateLegal();}
}
gate.addEventListener('submit',e=>{e.preventDefault();void run(async()=>{
 const value=el('pilot-key').value.trim();el('pilot-key').value='';
 if(!await api.unlock(value)){
  const code=api.diagnostic();
  const explanations={
   'PILOT-KEY-FORMAT':'Enter the complete 64-character private invitation.',
   'PILOT-HTTP-404':'The server rejected the invitation or it expired.',
   'PILOT-HTTP-429':'Too many attempts. Try again in one minute.',
   'PILOT-HTTP-403':'The website rejected the request.',
   'PILOT-HTTP-503':'The VPS pilot service is unavailable.',
   'PILOT-CLIENT-CLOCK':'The invitation expiry does not match this device clock. Check Windows date and time.',
   'PILOT-INVALID-RESPONSE':'The website returned an unexpected readiness response.',
   'PILOT-NETWORK':'The browser could not reach the secure readiness endpoint.'
  };
  message((explanations[code]||'Pilot readiness could not be verified.')+' Reference: '+code,true);return;
 }
 // Do not import Firebase or collect identity until the invitation is accepted.
 firebase=await import('./registration-pilot-firebase.mjs?v=4');await firebase.ready;
 await firebase.signOut(firebase.auth);
 gate.hidden=true;signin.hidden=false;exit.hidden=false;
 message('Choose your original sign-in provider.');
});});
document.querySelectorAll('[data-provider]').forEach(button=>button.addEventListener('click',()=>void run(async()=>{
 const result=await firebase.social(button.dataset.provider);
 if(!result?.user?.uid)throw Error('No verified session');
 signin.hidden=true;intent.hidden=false;message('Signed in. Select your registration intention.');
})));
intent.addEventListener('submit',e=>{e.preventDefault();void run(async()=>{
 if(!el('pilot-consent').checked)return;
 const result=await api.intake(el('pilot-intent-choice').value);
 intent.hidden=true;signin.hidden=true;
 if(result.status==='pending_identity_review'&&api.phoneEnabled()){
  let status;
  try{status=await api.phoneStatus();}catch(e){intent.hidden=false;message('Identity recorded, but mobile verification is unavailable for this session. Use the authorised test account.',true);return;}
  if(status.status==='phone_verified'){await finishPhone(status);return;}
  phonePurpose='primary';progress(1);phonePanel.hidden=false;message('Identity recorded. Verify your mobile number to continue.');return;
 }
 api.clear();
 message(result.status==='pending_identity_review'?'Your identity request has been recorded on the VPS and is waiting for independent Admin review. No business account, approval or payment has been created.':'Your linked identity was found on the VPS. Business registration and eligibility are not yet activated.');
 try{await firebase.signOut(firebase.auth);}catch{/* Intake succeeded; keep exit available. */}
});});
exit.addEventListener('click',()=>void run(async()=>{
 api.clear();if(firebase)await firebase.signOut(firebase.auth);
 resetPhone();resetWhatsapp();evidencePanel.hidden=true;evidencePanel.replaceChildren();businessForm.hidden=true;businessForm.reset();populateTypes();updateLegal();signin.hidden=true;intent.hidden=true;exit.hidden=true;gate.hidden=false;el('phone-title').textContent='Verify your mobile number';el('pilot-phone-help').textContent='Use your own South African mobile number. Verification is part of the private registration test, not a business approval.';
 el('pilot-consent').checked=false;el('pilot-intent-choice').value='';
 message('Signed out. The private pilot code is required again.');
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
 if(api.businessEnabled()){await showBusiness();return;}
 whatsappForm.hidden=true;api.clear();message('WhatsApp preference saved on the VPS. '+(selected==='none'?'You can continue without WhatsApp.':'Your contact preference has been recorded.')+' Business registration is not yet complete.');
 try{await firebase.signOut(firebase.auth);}catch{}
});});

el('pilot-phone-back').addEventListener('click',()=>void run(async()=>{if(phonePurpose==='whatsapp'&&!challenge)await showWhatsapp();}));

function populateTypes(selected=''){
 businessType.replaceChildren(new Option('Select your business type',''));
 for(const t of businessTypes[category.value]||[]){const label=t.replaceAll('_',' ').replace(/^./,s=>s.toUpperCase());businessType.add(new Option(label,t));}
 businessType.value=selected;
}
function updateLegal(){
 const company=legal.value==='company';
 el('pilot-company-fields').hidden=!company;
 for(const id of ['pilot-company-name','pilot-registration-number']){el(id).required=company;el(id).disabled=!company;}
}
async function showBusiness(){
 const r=await api.businessStatus();
 if(r.details&&await showEvidence())return;
 whatsappForm.hidden=true;businessForm.hidden=false;progress(3);
 businessForm.reset();
 if(r.details){const b=r.details;el('pilot-business-name').value=b.name;category.value=b.category;populateTypes(b.businessType);
 el('pilot-business-province').value=b.province;legal.value=b.legalType;el('pilot-company-name').value=b.companyName;el('pilot-registration-number').value=b.registrationNumber;}
 else populateTypes();
 updateLegal();message(r.details?'Review your saved business details.':'Contact preference saved. Tell us about your business.');
}
category.addEventListener('change',()=>populateTypes());legal.addEventListener('change',updateLegal);
el('pilot-business-back').addEventListener('click',()=>void run(async()=>{await showWhatsapp();businessForm.hidden=true;}));
businessForm.addEventListener('submit',e=>{e.preventDefault();void run(async()=>{
 if(!el('pilot-business-consent').checked)return;
 const details={name:el('pilot-business-name').value.trim(),category:category.value,businessType:businessType.value,province:el('pilot-business-province').value,
 legalType:legal.value,companyName:legal.value==='company'?el('pilot-company-name').value.trim():'',registrationNumber:legal.value==='company'?el('pilot-registration-number').value.trim():''};
 if(!(businessTypes[details.category]||[]).includes(details.businessType)||details.name.length<2){message('Enter a valid business name and type.',true);return;}
 try{await api.saveBusiness(details);}catch{message('Business details could not be saved. Check the fields and your pilot session.',true);return;}
 if(await showEvidence())return;
 businessForm.hidden=true;businessForm.reset();api.clear();message('Business details saved privately on the VPS. Photographs, documents, location and final approval are not yet enabled.');
 try{await firebase.signOut(firebase.auth);}catch{}
});});

async function showEvidence(){
 const client=createEvidenceLocationApi({session:()=>firebase?.auth.currentUser,invitation:api.evidenceInvitation});
 try{await client.readiness();}catch{return false;}
 whatsappForm.hidden=true;businessForm.hidden=true;evidencePanel.hidden=false;
 try{await mountEvidenceLocationStage(evidencePanel,{api:client,onStage:progress});message('Your business details are saved. Complete the private synthetic evidence and location test.');}
 catch{evidencePanel.hidden=true;evidencePanel.replaceChildren();businessForm.hidden=false;progress(3);message('The private evidence stage is unavailable. Your business details are preserved.',true);}
 return true;
}
