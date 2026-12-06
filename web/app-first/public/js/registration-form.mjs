import {stepControls,registrationComplete,returnToApp,renderClaimChoices} from './registration-wizard.mjs';
import {steps,businessTypes,provinces,termsVersion,normalizeMobile,safeCheckout,selectedFile,serviceNames,businessPayload,planPayload,checkedSnapshot,createRegistrationApi} from './registration-form-model.mjs';

const byId=id=>document.getElementById(id);
const stage=byId('stage'),notice=byId('notice'),reload=byId('reload'),logout=byId('logout');
let firebase=null,snapshot=null,busy=false,identityGeneration=0,shownUid=null;
const api=createRegistrationApi({getSession:()=>firebase?.auth.currentUser});
const labels={spaza:'Spaza shop / product seller',retail:'Local business / service provider',wholesale:'Wholesaler / warehouse'};
const titles={account:'Sign in to Teyza',phone:'Verify your mobile number',whatsapp:'Confirm your WhatsApp number',business:'Tell us about your business',
 selfie:'Take your owner selfie',frontage:'Show your business frontage',documents:'Upload your legal document',location:'Confirm your business location',
 services:'Showcase your products or services',membership:'Choose your membership',verification:'Verify your listing',review:'Review and submit'};
const textLabel=value=>String(value).replaceAll('_',' ').replace(/^./,s=>s.toUpperCase());
function el(tag,text,parent,className=''){
 const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;
 if(parent)parent.append(node);return node;
}
function message(text,error=false){notice.textContent=text;notice.dataset.error=String(error);}
function report(error){
 // Do not expose provider responses, credentials or submitted values.
 const code=error?.code;
 const messages={'auth/popup-closed-by-user':'Sign-in was cancelled. Try again when ready.',
  'auth/popup-blocked':'Allow sign-in popups in your browser and try again.',
  'auth/account-exists-with-different-credential':'Use the original sign-in provider for this account.',
  'auth/too-many-requests':'Too many attempts. Please wait before trying again.',
  'auth/operation-not-allowed':'This sign-in provider is not enabled. Contact Teyza support.',
  'auth/invalid-app-credential':'Phone verification could not start. Refresh and try again.'};
 const own=error?.constructor===Error&&!code&&typeof error.message==='string'&&error.message.length<=240;
 message(messages[code]||(own?error.message:'The request could not be completed. Please try again.'),true);
}
async function run(action){
 if(busy)return;
 // Keep the Firebase reCAPTCHA widget operable while an SMS request is
 // underway. Only disable controls that existed before the action.
 busy=true;stage.setAttribute('aria-busy','true');reload.disabled=true;logout.disabled=true;
 const controls=[...stage.querySelectorAll('button,input,select,textarea')].map(node=>[node,node.disabled]);
 for(const [node] of controls)node.disabled=true;
 try{await action();}catch(error){report(error);}finally{
  busy=false;stage.removeAttribute('aria-busy');reload.disabled=false;logout.disabled=false;
  for(const [node,disabled] of controls)if(node.isConnected)node.disabled=disabled;
 }
}
function button(parent,label,action,kind='primary'){
 const b=el('button',label,parent,kind+' block');b.type='button';b.addEventListener('click',()=>run(action));return b;
}
function help(parent,text){return el('p',text,parent,'help');}
function field(parent,label,{type='text',required=true,placeholder='',maxLength,autocomplete}={}){
 const wrap=el('label',label,parent,'field'),input=el('input',undefined,wrap);
 input.type=type;input.required=required;input.placeholder=placeholder;if(maxLength)input.maxLength=maxLength;
 if(autocomplete)input.autocomplete=autocomplete;return input;
}
function select(parent,label,items){
 const wrap=el('label',label,parent,'field'),input=el('select',undefined,wrap);input.required=true;
 const blank=el('option','Choose an option',input);blank.value='';blank.disabled=true;blank.selected=true;
 for(const [value,title] of items){const o=el('option',title,input);o.value=value;}return input;
}
function checkbox(parent,label,{required=false,checked=false}={}){
 const wrap=el('label',undefined,parent,'check'),input=el('input',undefined,wrap);input.type='checkbox';input.required=required;input.checked=checked;
 el('span',label,wrap);return input;
}
function form(parent,submitLabel,callback){
 const f=el('form',undefined,parent);f.autocomplete='off';
 // An explicit save is required. Never permit implicit browser navigation.
 const submit=()=>{if(f.reportValidity())void run(callback);};
 f.addEventListener('submit',event=>{event.preventDefault();submit();});
 return {f,finish(){const b=el('button',submitLabel,f,'primary block');b.type='submit';return b;}};
}
function basePayload(){
 if(!snapshot)throw Error('Refresh your registration before continuing.');
 return {registrationId:snapshot.registrationId,expected:snapshot.revision};
}
function assertSnapshot(data){
 const next=checkedSnapshot(data);stepControls(next,next.currentStep);
 if(snapshot&&snapshot.registrationId!==next.registrationId)throw Error('Your registration changed. Sign in again.');
 if(snapshot&&next.revision<snapshot.revision)throw Error('Registration response is outdated. Refresh your status.');
 return next;
}
function accept(data){snapshot=assertSnapshot(data);render();}
async function save(step,values){accept(await api.request('step/'+step,{body:{...basePayload(),values}}));}
async function refresh(){
 if(!firebase?.auth.currentUser){location.reload();return;}
 accept(await api.request('progress',{method:'GET'}));
}
function progress(){
 const complete=snapshot?.steps.filter(s=>s.complete).length??0;
 byId('progress').hidden=false;byId('stage-bar').value=complete;byId('stage-percent').textContent=Math.round(100*complete/11)+'% complete';
 const index=snapshot?steps.indexOf(snapshot.currentStep):0;
 byId('stage-count').textContent=index<0?'Review':('Step '+(index+1)+' of 11');
 [...byId('journey').children].forEach((item,i)=>{
  item.dataset.complete=String(snapshot?.steps[i]?.complete===true);
  if(i===index)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');
 });
}
function renderLogin(){
 snapshot=null;stage.replaceChildren();byId('page-title').textContent=titles.account;progress();
 message('Use your existing Teyza account or create a new business sign-in. You can use the same account in the App.');
 help(stage,'Business owners register here. Shopper browsing remains available in the mobile App without business registration.');
 for(const [provider,label,mark] of [['google','Google','G'],['apple','Apple','●'],['facebook','Facebook','f']]){
  const b=button(stage,'',async()=>{try{await firebase.social(provider);}catch(e){report(e);}},'secondary provider');
  el('span',mark,b);el('span','Continue with '+label,b);
 }
}
function renderPhone(parent,{purpose='primary_phone',onVerified}={}){
 const number=field(parent,purpose==='primary_phone'?'South African mobile number':'Different WhatsApp mobile number',{type:'tel',placeholder:'071 234 5678',autocomplete:'tel',maxLength:24});
 number.inputMode='tel';
 const captcha=el('div',undefined,parent);captcha.id='firebase-phone-recaptcha';
 const code=field(parent,'Six-digit SMS code',{required:false,placeholder:'000000',maxLength:6,autocomplete:'one-time-code'});
 code.inputMode='numeric';code.pattern='[0-9]{6}';code.parentElement.hidden=true;
 let challenge=null,lockedNumber='',sentAt=0;
 const send=button(parent,'Send SMS code',async()=>{
  if(challenge&&Date.now()-sentAt<60000)throw Error('Please wait one minute before requesting another SMS code.');
  const phone=normalizeMobile(number.value);
  const permit=await api.request('phone/permit',{body:{...basePayload(),purpose,number:phone}});
  if(typeof permit.challengeId!=='string'||!(/^[A-Za-z0-9_.:-]{1,160}$/).test(permit.challengeId))throw Error('SMS verification could not be authorised.');
  const sessionInfo=await firebase.sendVerification(phone,captcha);
  if(typeof sessionInfo!=='string'||sessionInfo.length<10||sessionInfo.length>16000)throw Error('SMS verification session was not confirmed.');
  await api.request('phone/bind',{body:{...basePayload(),purpose,challengeId:permit.challengeId,sessionInfo}});
  challenge=permit.challengeId;lockedNumber=phone;sentAt=Date.now();number.readOnly=true;code.parentElement.hidden=false;confirm.hidden=false;
  send.textContent='Resend SMS code';message('Enter the six-digit SMS code. Do not share it with anyone.');
 },'secondary');
 const confirm=button(parent,'Confirm SMS code',async()=>{
  if(!challenge||!/^\d{6}$/.test(code.value)||normalizeMobile(number.value)!==lockedNumber)throw Error('Request a code and enter all six digits.');
  const response=await api.request('phone/confirm',{body:{...basePayload(),purpose,challengeId:challenge,code:code.value}});
  code.value='';challenge=null;onVerified(response);
 });
 confirm.hidden=true;
}
function phoneStage(){
 help(stage,'We use the existing Firebase SMS service to verify your mobile number. This keeps your registration connected to your original social sign-in account.');
 renderPhone(stage,{onVerified:accept});
}
function whatsappStage(){
 help(stage,'Choose the number you actually use for WhatsApp. SMS confirms possession of a number, not whether WhatsApp is installed.');
 const choice=select(stage,'WhatsApp number',[['same','Use my verified mobile number'],['different','Use a different number'],['none','I do not use WhatsApp']]);
 const detail=el('div',undefined,stage);
 function show(){
  detail.replaceChildren();
  if(!choice.value)return;
  const consent=choice.value==='none'?null:checkbox(detail,'I agree to receive welcome and service updates from Teyza on WhatsApp. This is optional.');
  if(choice.value==='different'){
   help(detail,'Verify the second number separately. Your primary verified number will not be replaced.');
   renderPhone(detail,{purpose:'whatsapp_secondary',onVerified:response=>{
    if(typeof response?.verificationReceiptId!=='string')throw Error('The additional WhatsApp number has not been verified.');
    detail.replaceChildren();
    help(detail,'Your additional number was verified. Confirm your WhatsApp communication preference.');
    const serviceConsent=checkbox(detail,'Receive Teyza welcome and service updates via WhatsApp.');
    serviceConsent.checked=consent?.checked===true;
    button(detail,'Save and continue',()=>save('whatsapp',{choice:'different',verificationReceiptId:response.verificationReceiptId,serviceConsent:serviceConsent.checked,selfDeclaredAvailable:true}));
   }});
   return;
  }
  button(detail,'Save and continue',()=>save('whatsapp',{choice:choice.value,serviceConsent:choice.value==='same'&&consent?.checked===true,selfDeclaredAvailable:choice.value==='same'}));
 }
 choice.addEventListener('change',show);
}
function businessStage(){
 const {f,finish}=form(stage,'Save and continue',()=>save('business',businessPayload({
  name:name.value,category:category.value,businessType:type.value,province:province.value,legalType:legal.value,companyName:company.value,
  registrationNumber:registration.value,termsAccepted:terms.checked,locationPublicationConsent:publication.checked})));
 const name=field(f,'Business or trading name',{maxLength:120,autocomplete:'organization'});
 const category=select(f,'Business account type',Object.entries(labels)),type=select(f,'Business category',[]);
 category.addEventListener('change',()=>{
  type.replaceChildren();const blank=el('option','Choose a category',type);blank.value='';blank.disabled=true;blank.selected=true;
  for(const value of businessTypes[category.value]??[]){const o=el('option',textLabel(value),type);o.value=value;}
 });
 const province=select(f,'Province',provinces.map(v=>[v,v]));
 const legal=select(f,'Legal structure',[['individual','Sole proprietor / unregistered individual business'],['company','Registered company']]);
 const companyFields=el('div',undefined,f,'stage-card');
 const company=field(companyFields,'Registered company name',{required:false,maxLength:160});
 const registration=field(companyFields,'Company registration number',{required:false,maxLength:50});
 companyFields.hidden=true;
 legal.addEventListener('change',()=>{const visible=legal.value==='company';companyFields.hidden=!visible;company.required=registration.required=visible;if(!visible){company.value='';registration.value='';}});
 const terms=checkbox(f,'I accept the Teyza terms of service and business registration requirements.',{required:true});
 const publication=checkbox(f,'I consent to publishing my approved business address and map location.',{required:true});
 finish();
}
function evidenceStage(step){
 const company=snapshot.details?.legalType==='company';
 const legal=step==='documents';
 if(legal&&!['company','individual'].includes(snapshot.details?.legalType)){help(stage,'Refresh your registration so the correct legal document requirements can be loaded.');button(stage,'Refresh status',refresh);return;}
 help(stage,step==='selfie'?'Take a clear photograph of yourself. The original is private and is reviewed by Teyza Admin.':
  step==='frontage'?'Take a clear photograph of the entrance or front of your business. An approved safe derivative may be shown to customers.':
  company?'Upload your company registration certificate photograph.':'Upload a photograph of your South African ID or passport. The original stays private.');
 const {f,finish}=form(stage,'Upload securely and continue',async()=>{
  const file=selectedFile(photo.files?.[0]);
  const body=new FormData();for(const [key,value] of Object.entries(basePayload()))body.append(key,String(value));
  body.append('kind',step==='selfie'?'selfie':step==='frontage'?'shop_front':company?'company_registration':kind.value);
  body.append('file',file);body.append('privateEvidenceConsent',String(privacy.checked));
  if(step==='selfie')body.append('profilePublicationConsent',String(publish.checked));
  if(step==='frontage')body.append('publicationConsent',String(publish.checked));
  accept(await api.request('step/'+step,{body}));
 });
 const kind=legal&&!company?select(f,'Document type',[['id','South African ID'],['passport','Passport']]):null;
 const photo=field(f,'JPEG or PNG photograph (up to 10 MB)',{type:'file'});photo.accept='image/jpeg,image/png';
 if(step==='selfie')photo.setAttribute('capture','user');else photo.setAttribute('capture','environment');
 const privacy=checkbox(f,'I consent to private verification of this photograph by authorised Teyza staff.',{required:true});
 const publish=step==='selfie'?checkbox(f,'Allow an approved profile-photo derivative to be displayed publicly (optional).'):
  step==='frontage'?checkbox(f,'Allow an approved business-front photograph to be displayed on my business listing.',{required:true}):null;
 finish();
}
function position(){
 return new Promise((resolve,reject)=>{
  if(!navigator.geolocation)return reject(Error('Your browser does not support location access.'));
  navigator.geolocation.getCurrentPosition(resolve,()=>reject(Error('Allow precise location access and try again while at your business.')),
   {enableHighAccuracy:true,timeout:25000,maximumAge:0});
 });
}
function locationStage(){
 help(stage,'Be at your business when confirming its location. We will search for matching businesses in the VPS directory. A match must still be approved by Admin.');
 const address=field(stage,'Street address',{maxLength:250,autocomplete:'street-address'});
 const area=field(stage,'Suburb / township',{maxLength:100,autocomplete:'address-level3'});
 const city=field(stage,'Town / city',{maxLength:100,autocomplete:'address-level2'});
 const onsite=checkbox(stage,'I am currently at this business address.',{required:true});
 const result=el('div',undefined,stage);
 button(stage,'Use my location and find my business',async()=>{
  if(!onsite.checked||address.value.trim().length<5||area.value.trim().length<2||city.value.trim().length<2)throw Error('Confirm your actual address and that you are at the business.');
  result.replaceChildren();const pos=await position();
  const c=pos.coords;
  if(!Number.isFinite(c.accuracy)||c.accuracy<=0||c.accuracy>100)throw Error('GPS accuracy must be within 100 metres. Move to a clear area and try again.');
  const response=await api.request('location/search',{body:{...basePayload(),address:address.value.trim(),area:area.value.trim(),city:city.value.trim(),onSiteDeclared:true,
   latitude:c.latitude,longitude:c.longitude,accuracyM:c.accuracy,capturedAt:Math.round(pos.timestamp)}});
  if(typeof response.locationReceiptId!=='string'||typeof response.address!=='string'||!response.address.trim())throw Error('Location could not be verified. Search again.');
  const summary=el('div',undefined,result,'stage-card');el('h3','Confirmed business location',summary);el('p',response.address,summary);
  const claims=el('div',undefined,result);
  renderClaimChoices(claims,response,choice=>void run(()=>save('location',{locationReceiptId:response.locationReceiptId,choice})));
 });
}
function servicesStage(){
 help(stage,'Enter the actual products or services your business provides. You can edit your product catalogue in Teyza once eligible for selling.');
 const {f,finish}=form(stage,'Save and continue',()=>save('services',{names:serviceNames(input.value)}));
 const wrap=el('label','Products and services (one per line or separated by commas)',f,'field'),input=el('textarea',undefined,wrap);
 input.placeholder='Groceries, household products, airtime';input.required=true;input.maxLength=1640;finish();
}
function membershipStage(){
 const {f,finish}=form(stage,'Save and continue',()=>save('membership',planPayload({mode:mode.value,listingAccepted:listing.checked,sellingInterest:selling.checked,advertisingInterest:advertising.checked})));
 const card=el('div',undefined,f,'stage-card');el('h3','Business listing',card);el('div','R99 / month',card,'price');el('p','Eligible voucher holders receive 12 months free listing (R1,188). No card is required on the verified voucher path.',card);
 const listing=checkbox(f,'I understand the business listing terms and that an approved voucher covers the listing only.',{required:true});
 const mode=select(f,'Choose how to verify your listing',[['voucher','I have a 12-month listing voucher'],['request_voucher','Request a listing voucher'],['card','Verify using Paystack (R10, refundable)']]);
 const optional=el('div',undefined,f,'stage-card');el('h3','Optional services',optional);
 const selling=checkbox(optional,'I am interested in selling on Teyza — R99/month (separate subscription).');
 const advertising=checkbox(optional,'I am interested in advertising — R29 for 7 days (separate purchase).');
 help(optional,'These selections record interest only. No selling or advertising subscription is activated here.');
 finish();
}
function verificationStage(){
 const mode=snapshot.details?.planMode;
 if(mode==='voucher'){
  help(stage,'Enter your unique voucher. A valid reservation covers 12 months of listing with no card verification or automatic renewal.');
  const {f,finish}=form(stage,'Verify voucher and continue',async()=>accept(await api.request('voucher/redeem',{body:{...basePayload(),reference:reference.value.trim()}})));
  const reference=field(f,'Unique voucher reference',{maxLength:160});finish();
 }else if(mode==='request_voucher'){
  help(stage,'Your application pauses here while the voucher request is reviewed. We will not switch you to card billing automatically.');
  button(stage,'Request voucher / check request',async()=>accept(await api.request('voucher/request',{body:basePayload()})));
  button(stage,'Refresh status',refresh,'secondary');
 }else if(mode==='card'){
  help(stage,'Paystack performs a R10 card verification. The R10 must be refunded before the R99 monthly listing can activate, and monthly charges require independent Admin approval and your consent.');
  const consent=checkbox(stage,'I authorise a R10 refundable card verification and the R99 monthly listing only after approval, confirmed refund and activation.',{required:true});
  button(stage,'Continue to secure Paystack verification',async()=>{
   if(!consent.checked)throw Error('Confirm the card verification and recurring listing terms.');
   const response=await api.request('card/start',{body:{...basePayload(),termsVersion,consent:true}});
   const url=safeCheckout(response.checkoutUrl);if(!url)throw Error('The secure Paystack checkout could not be verified.');
   location.assign(url);
  });
  button(stage,'I completed verification — check refund status',async()=>accept(await api.request('card/reconcile',{body:basePayload()})),'secondary');
  help(stage,'No card number, PIN or security code is entered on this website.');
 }else{
  help(stage,'Your selected membership could not be loaded. Refresh before continuing.');button(stage,'Refresh status',refresh);
 }
}
function renderReceipt(receipt){
 const data=registrationComplete(receipt);
 stage.replaceChildren();byId('page-title').textContent=data.title;message(data.message);
 const card=el('div',undefined,stage,'stage-card');el('h3','Registration submitted',card);el('p','Your identity, location and ownership evidence must be reviewed independently by Teyza Admin.',card);
 button(stage,'Open Teyza App',()=>returnToApp(receipt,url=>location.assign(url)));
 for(const [label,url] of [['Download for iPhone',data.ios],['Download for Android',data.android]]){
  const link=el('a',label,stage,'secondary block');link.href=url;
 }
}
function render(){
 if(!snapshot){renderLogin();return;}
 stage.replaceChildren();progress();
 const state=stepControls(snapshot,snapshot.currentStep);
 reload.textContent='Refresh registration';logout.hidden=false;
 if(['pending_review','approved'].includes(snapshot.status)){
  byId('page-title').textContent=snapshot.status==='pending_review'?'Waiting for approval':'Business approved';
  message('Your application status was loaded from the Teyza registration service.');
  button(stage,'Continue to the App',async()=>renderReceipt(await api.request('receipt',{method:'GET'})));
  return;
 }
 if(!['draft','needs_correction'].includes(snapshot.status)){
  byId('page-title').textContent='Business registration requires review';message('Contact Teyza support for help with this application. No new application has been created.');return;
 }
 byId('page-title').textContent=titles[state.step]??'Register your business';
 message(snapshot.status==='needs_correction'?'Complete the requested correction using verified information.':'Complete this step to continue. Your progress is saved after the server confirms it.');
 if(state.canFinish&&state.step==='review'){
  help(stage,'Review all completed steps before submitting. Your business will not be approved automatically.');
  const summary=el('div',undefined,stage,'stage-card');el('h3','Your business summary',summary);
  const d=snapshot.details??{};
  for(const [label,value] of [['Business name',d.businessName],['Business address',d.businessAddress],['Verified mobile',d.maskedPhone],['Listing option',d.planMode&&textLabel(d.planMode)]]){
   if(typeof value==='string'&&value.trim()&&value.length<=250)el('p',label+': '+value,summary);
  }
  if(summary.children.length===1)el('p','Your verified information is stored securely on Teyza. Contact support if any completed step requires correction.',summary);
  const card=el('div',undefined,stage,'stage-card');for(const s of state.steps)el('p','✓ '+s.title,card);
  const confirm=checkbox(stage,'I confirm that the information and documents supplied are accurate and I am authorised to represent this business.',{required:true});
  button(stage,'Finish registration',async()=>{
   if(!confirm.checked)throw Error('Confirm your declaration before submitting.');
   const receipt=await api.request('submit',{body:{...basePayload(),declaration:true}});
   renderReceipt(receipt);
  });return;
 }
 const current=state.steps.find(s=>s.id===state.step);
 if(!current?.accessible||current.complete){help(stage,'Refresh your status before continuing.');return;}
 switch(state.step){
  case 'account':help(stage,'Your signed-in identity has not yet been verified by the registration service. Refresh or sign in again.');button(stage,'Refresh status',refresh);break;
  case 'phone':phoneStage();break;
  case 'whatsapp':whatsappStage();break;
  case 'business':businessStage();break;
  case 'selfie':case 'frontage':case 'documents':evidenceStage(state.step);break;
  case 'location':locationStage();break;
  case 'services':servicesStage();break;
  case 'membership':membershipStage();break;
  case 'verification':verificationStage();break;
  default:help(stage,'Your registration status could not be verified. Refresh.');
 }
}
reload.addEventListener('click',()=>void run(refresh));
logout.addEventListener('click',()=>void run(async()=>{if(firebase)await firebase.signOut(firebase.auth);}));
async function start(){
 if(!await api.gate()){
  stage.replaceChildren();message('Online registration is not yet open. Secure verification services must be connected before you can submit personal details, documents or payments.');
  const card=el('div',undefined,stage,'stage-card');el('h3','What to prepare',card);el('p','Your social sign-in account, mobile number, shop photographs, legal document and business location.',card);
  return;
 }
 firebase=await import('./registration-firebase.mjs');await firebase.ready;
 firebase.onAuthStateChanged(firebase.auth,user=>{
  const generation=++identityGeneration;
  snapshot=null;shownUid=user?.uid??null;stage.replaceChildren();logout.hidden=!user;
  if(!user){renderLogin();return;}
  message('Checking your business registration…');
  // Do not silently create a duplicate application if identity reconciliation
  // fails. The authenticated server is responsible for draft resume/creation.
  void (async()=>{try{
   const data=await api.request('draft',{body:{}});
   if(generation!==identityGeneration||firebase.auth.currentUser?.uid!==shownUid)return;
   accept(data);
  }catch(error){if(generation===identityGeneration){stage.replaceChildren();report(error);}}})();
 });
}
void start().catch(()=>message('Secure registration is temporarily unavailable. Please check again later.',true));
