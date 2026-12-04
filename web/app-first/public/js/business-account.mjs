// Teyza business account portal. No direct database writes, local document
// cache, purchaser-controlled entitlement, or product/order/chat operations.
import {initializeApp,getApps} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js';
import {getAuth,setPersistence,browserSessionPersistence,onAuthStateChanged,signInWithPopup,signInWithCustomToken,signOut,GoogleAuthProvider,OAuthProvider,verifyBeforeUpdateEmail,RecaptchaVerifier,PhoneAuthProvider,linkWithCredential,updatePhoneNumber} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
import {categories,accountNames,money,dateLabel,human,normalizePhone,claimReference,accountDirectory,registrationPayload,registrationView,planView,invoiceRecords,managementUrl} from './business-account-core.mjs?v=20261204-2';
const config={apiKey:'AIzaSyC0dFsNcfwuYUbdCN6K2xrG3Ycx6tPvl_U',authDomain:'business-lift-3c19c.firebaseapp.com',projectId:'business-lift-3c19c',appId:'1:983479810697:web:bd021d86bbe6d787db2458'};
const SERVICE='https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaMobile';
const actions=new Set(['account_directory_read','seller_address_suggest','seller_address_select','seller_address_match','seller_claim_suggest','seller_claim_select','seller_register','seller_onboarding','shop_front_submit','verification_selfie','seller_identity_submit','seller_location_save','seller_onboarding_complete','seller_billing_overview','seller_billing_statement','enhanced_listing_status','enhanced_listing_cancel','billing_manage']);
const $=id=>document.getElementById(id),auth=getAuth(getApps()[0]||initializeApp(config));
const text=(id,v)=>{$(id).textContent=v??'';};
const show=(id,on)=>{$(id).hidden=!on;};
const node=(tag,content,cls)=>{const e=document.createElement(tag);if(content!==undefined)e.textContent=String(content);if(cls)e.className=cls;return e;};
const notice=v=>text('status',v||'');
const tabs=['overview','registration','plans','invoices'],titles={overview:'Overview',registration:'Registration',plans:'Account & plans',invoices:'Invoices & receipts'};
let generation=0,ownerUid=null,busy=false,initialized=false,view='overview',state={},selected=null,claim=null,locationSelected=null,stream=null,selfieData=null,captcha=null,verificationId=null,otpUid=null,documents=null;
let initialVoucher='';
try{initialVoucher=claimReference(location.hash.slice(1));}catch{}
if(location.hash&&location.hash!=='#main')history.replaceState(null,'',location.pathname+location.search);
show('invited',Boolean(initialVoucher));
const stamp=()=>({uid:auth.currentUser?.uid,generation});
const current=c=>Boolean(c?.uid)&&auth.currentUser?.uid===c.uid&&ownerUid===c.uid&&generation===c.generation;
function ensure(c){if(!current(c))throw Error('Your sign-in changed. Open the account again.');}
function failMessage(e){
 const code=String(e?.code||'');
 if(/credential-already-in-use|account-exists-with-different-credential|provider-already-linked|phone-number-already-exists/.test(code))return 'This sign-in method or mobile number belongs to an existing account. Use the original account or contact Teyza Support. No second account has been linked.';
 if(/requires-recent-login|user-token-expired/.test(code))return 'For your security, sign out and sign in again using your original account.';
 if(/popup-closed|cancelled-popup/.test(code))return 'Sign-in was not completed.';
 if(/invalid-verification-code|code-expired|session-expired/.test(code))return 'The verification code is incorrect or expired. Check the SMS or request a new code.';
 if(/network-request-failed|too-many-requests/.test(code)||e?.name==='TimeoutError'||e?.name==='AbortError'||e?.message==='Failed to fetch')return 'The connection did not complete. Refresh your account to check the saved status before trying again.';
 if(code.startsWith('auth/'))return 'This sign-in or phone verification could not be completed. Use your original account or contact Teyza Support.';
 return typeof e?.message==='string'&&e.message.length<=600?e.message:'The request could not be completed. Refresh your account before trying again.';
}
async function api(action,data={},c=stamp()){
 ensure(c);if(!actions.has(action))throw Error('This operation is not available in the business account portal.');
 const user=auth.currentUser;if(user.emailVerified!==true)throw Error('Verify your sign-in email before continuing.');
 const token=await user.getIdToken(true);ensure(c);
 const response=await fetch(SERVICE,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(45000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,data})});
 const out=await response.json().catch(()=>({}));ensure(c);
 if(!response.ok||out.ok!==true)throw Error(typeof out.error==='string'?out.error:'The account service could not complete this request. Refresh your account.');
 return out;
}
function stopCamera(){
 if(stream)for(const track of stream.getTracks())track.stop();stream=null;
 const video=$('camera');video.srcObject=null;video.hidden=true;
 $('capture').disabled=true;$('stopCamera').disabled=true;
}
function clearSelfie(){
 stopCamera();selfieData=null;const canvas=$('selfieCanvas');canvas.width=1;canvas.height=1;canvas.hidden=true;$('saveSelfie').disabled=true;
}
function resetOtp(){
 if(captcha)try{captcha.clear();}catch{}captcha=null;verificationId=null;otpUid=null;
 $('captcha').replaceChildren();$('otp').value='';show('otpForm',false);
}
function clearClaim(){
 claim=null;show('claimSelection',false);text('claimSelection','');
 for(const k of ['authorized','canProvideEvidence','canVerifyContact'])$('registerForm').elements[k].checked=false;
}
function setBusy(on){
 busy=on;
 // Only buttons that were initially enabled are restored. Render then
 // derives each payment/registration action again from current server data.
 for(const e of $('workspace').querySelectorAll('button,input,select')){
  if(on){if(!e.disabled){e.disabled=true;e.dataset.portalBusy='1';}}
  else if(e.dataset.portalBusy==='1'){delete e.dataset.portalBusy;e.disabled=false;}
 }
 $('logout').disabled=on;
 for(const id of ['google','apple','whatsapp','waSend','waContinue','waPhone','waCode'])$(id).disabled=on||!initialized;
 for(const id of ['sellingUpgrade','listingUpgrade']){const e=$(id);if(on)e.setAttribute('aria-disabled','true');else e.removeAttribute('aria-disabled');}
}
async function work(fn){
 if(busy||!ownerUid)return;
 const c=stamp();setBusy(true);notice('Working securely…');
 try{ensure(c);await fn(c);ensure(c);if($('status').textContent==='Working securely…')notice('');}
 catch(e){if(current(c))notice(failMessage(e));}
 finally{if(current(c)){setBusy(false);render();}}
}
function setView(next){
 if(!tabs.includes(next))return;
 if(view==='registration'&&next!=='registration'){clearSelfie();resetOtp();}
 view=next;
 for(const id of tabs)show(id,id===next);
 text('pageTitle',titles[next]);
 for(const b of $('navigation').querySelectorAll('[data-view]'))b.getAttribute('data-view')===next?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current');
 if(next!=='invoices'){show('documentDetail',false);$('printContent').replaceChildren();}
 window.scrollTo({top:0,behavior:'auto'});
}
for(const b of document.querySelectorAll('[data-view]'))b.addEventListener('click',()=>{if(!busy)setView(b.dataset.view);});
function facts(id,items){
 const d=$(id);d.replaceChildren();
 for(const [label,value] of items){const box=node('div');box.append(node('dt',label),node('dd',value||'Not available'));d.append(box);}
}
function accountFacts(a){
 return a?[['Business name',a.shopName],['Account type',accountNames[a.category]],['Business category',human(a.businessType)],['Legal entity',state.onboarding?.legalType==='company'||a.companyName?'Registered company':'Individual / sole proprietor'],['Business address',a.address],['Registered mobile',a.phone],...(a.companyName?[['Company name',a.companyName],['Registration number',a.registrationNumber]]:[])]:[['Account','No registered business yet']];
}
function availableStep(id,progress){
 return progress?.editable===true&&progress.steps.find(s=>!s.complete)?.id===id;
}
function render(){
 const a=state.account,p=registrationView(a,state.onboarding),plans=planView(ownerUid,a,state.billing,state.listing),s=plans.selling,l=plans.listing;
 show('contactVerification',Boolean(auth.currentUser && !auth.currentUser.emailVerified));
 show('enableWhatsApp',Boolean(a && auth.currentUser?.phoneNumber && auth.currentUser.providerData.some(p=>['google.com','apple.com'].includes(p.providerId))));
 text('navShop',a?.shopName||'Business account');text('navType',a?accountNames[a.category]:state.canRegister?'New business':'Account verification');
 text('overviewName',a?.shopName||'Your business');
 text('overviewStatus',a?(p?human(p.status):human(a.approvalStatus)):state.canRegister?'Not registered':'Unavailable');
 text('overviewProgress',p?p.complete+' of '+p.total+' checks complete':'Complete business registration');
 text('overviewSelling',s?s.label:state.canRegister?'No selling membership':'Not available');
 text('overviewListing',l?l.label:state.canRegister?'Not enrolled':'Not available');
 text('overviewMessage',state.error?'Account access needs review. Refresh or contact Teyza Support.':!a?'Register your business to get started. Registration is free.':p?.status==='approved'?'Your registered account is ready. Manage your plans here and run your business in the app.':p?.status==='pending_review'?'Your completed registration is awaiting Teyza Admin review.':'Complete the outstanding verification steps. Your saved progress is kept on your account.');
 $('primaryAction').disabled=busy||Boolean(state.error)||(!a&&!state.canRegister);
 $('primaryAction').dataset.view=p?.status==='approved'?'plans':'registration';text('primaryAction',p?.status==='approved'?'Manage account & plans':p?.status==='pending_review'?'View registration status':'Continue registration');
 facts('overviewDetails',accountFacts(a));facts('accountFacts',accountFacts(a));
 show('accountError',Boolean(state.error));text('accountError',state.error||'');
 show('newRegistration',state.canRegister===true&&!a&&!state.error);
 $('registerSave').disabled=busy||!state.canRegister||Boolean(state.error);
 show('verifyRegistration',Boolean(a)&&!state.error);
 if(a){
  const steps=$('verificationSteps');steps.replaceChildren();
  if(p)for(const item of p.steps){const line=node('div');line.append(node('span',item.label),node('small',item.complete?'✓ Saved':'Not completed',item.complete?'':'incomplete'));steps.append(line);}
  $('progressBar').style.width=p?String(p.complete/p.total*100)+'%':'0%';text('progressText',p?p.complete+' of '+p.total+' verification checks complete':'Registration status could not be checked. Refresh your account.');
  const review=p?.status==='approved'?'Approved by Teyza Admin. Do not resubmit verification documents unless Teyza asks you to.':p?.status==='pending_review'?'Submitted for Admin review. You can return at any time to check the decision.':p?.status==='needs_correction'?'Your application needs correction or Admin review. '+(state.onboarding?.selfie?.reviewNote||'Contact Teyza Support for the outstanding requirements.'):'';
  text('reviewStatus',review);show('reviewStatus',Boolean(review));
  for(const id of ['photo','selfie','phone','identity','location'])show(id+'Step',availableStep(id,p));
  if(!availableStep('selfie',p))clearSelfie();
  if(!availableStep('phone',p))resetOtp();
  text('otpNumber','Registered number: '+(a.phone||'Not available'));
  const company=state.onboarding?.legalType==='company';show('individualIdentity',!company);show('companyIdentity',company);
  $('documentNumber').required=!company;
  text('companyIdentity',company?'Company: '+(a.companyName||'Not available')+' · Registration number: '+(a.registrationNumber||'Not available'):'');
  show('submitStep',p?.canSubmit===true);$('complete').disabled=busy||p?.canSubmit!==true;
 }
 const listingText=l?[l.label,l.status?'Payment status: '+human(l.status):'',l.refundStatus?'R10 refund: '+human(l.refundStatus):'',l.endsAt?'Access ends: '+dateLabel(l.endsAt):'',l.credit?'Voucher has no automatic paid renewal.':'',l.reviewRequired?'Payment needs review. Do not repeat a payment.':'',!l.upgrade&&!l.paid&&!l.credit&&!l.status?'Paid enhanced listing enrollment is not available for this account.':''].filter(Boolean).join(' · '):'Listing status unavailable. No payment can be initiated here.';
 text('listingDetails',listingText);
 show('listingUpgrade',Boolean(!state.error&&l?.upgrade));text('listingUpgrade',l?.resume?'Resume original verification checkout':'Review enhanced-listing upgrade');
 show('listingCancel',Boolean(!state.error&&l?.cancel));$('listingCancel').disabled=busy||!l?.cancel;
 const sellingText=s?[s.label,human(s.status),s.paidThrough?'Paid through '+dateLabel(s.paidThrough):'',s.nextBillingAt?'Next renewal '+dateLabel(s.nextBillingAt)+' · '+money(s.nextBillAmountCents):'',s.renewal==='cancelled'?'Renewal cancelled. Paid access may remain until its end date.':'',Number.isSafeInteger(s.amountDueCents)?'Provider-reported renewal amount '+money(s.amountDueCents)+' (not an invoice)':'',s.upgrade?'Initial checkout amount is confirmed by the existing selling payment portal.':''].filter(Boolean).join(' · '):'Selling membership status unavailable. Register and verify your business first.';
 text('sellingDetails',sellingText);
 show('sellingUpgrade',Boolean(!state.error&&s?.upgrade));show('sellingManage',Boolean(!state.error&&s?.manage));$('sellingManage').disabled=busy||!s?.manage;
 $('loadDocuments').disabled=busy||!a||Boolean(state.error);
 $('saveSelfie').disabled=busy||!selfieData||!availableStep('selfie',p);
 $('capture').disabled=busy||!stream;$('stopCamera').disabled=busy||!stream;
}
async function refreshAccount(c=stamp()){
 ensure(c);
 state={error:'',account:null,canRegister:false};documents=null;show('documentDetail',false);$('printContent').replaceChildren();$('documentList').replaceChildren();text('documentStatus','');
 if(!auth.currentUser.emailVerified){render();notice('Verify your contact email to continue.');return;}
 try{
  const directory=accountDirectory(await api('account_directory_read',{},c),c.uid);ensure(c);
  state={...directory,error:''};render();
  if(directory.account){
   const result=await Promise.allSettled([api('seller_onboarding',{},c),api('seller_billing_overview',{},c),api('enhanced_listing_status',{},c)]);ensure(c);
   const [o,b,l]=result.map(x=>x.status==='fulfilled'?x.value:null);
   state={...directory,onboarding:o,billing:b?.sellerUid===c.uid?b:null,listing:l?.sellerUid===c.uid?l:null,error:''};
   if(!o||!b||!l)notice('Some account information is temporarily unavailable. Refresh before changing a plan.');
  }
 }catch(e){ensure(c);state={error:failMessage(e),account:null,canRegister:false};notice(state.error);}
 render();
}
function addOptions(select,options){
 select.replaceChildren();for(const [v,label] of options){const o=node('option',label);o.value=v;select.append(o);}
}
addOptions($('category'),Object.entries(accountNames));
function updateTypes(){addOptions($('businessType'),categories[$('category').value].map(x=>[x,human(x)]));}
updateTypes();$('category').onchange=updateTypes;
function updateLegal(){const c=$('legalType').value==='company';show('companyFields',c);for(const k of ['companyName','registrationNumber'])$('registerForm').elements[k].required=c;}
$('legalType').onchange=updateLegal;updateLegal();
const rf=$('registerForm');
function listedYes(){return rf.elements.listedOnGoogle.value==='yes';}
function claimMode(){show('claimPanel',listedYes());if(!listedYes())clearClaim();}
for(const r of rf.querySelectorAll('[name=listedOnGoogle]'))r.addEventListener('change',claimMode);
$('shopName').addEventListener('input',clearClaim);
function setClaim(x){
 if(!x?.claimSelection||typeof x.name!=='string')throw Error('Choose an existing Google business.');
 clearClaim();claim=x;rf.elements.listedOnGoogle.value='yes';show('claimPanel',true);
 text('claimSelection','Google listing selected: '+x.name+' · '+x.displayAddress);show('claimSelection',true);
}
function addressPicker(id,kind,onSelect,onChange){
 const root=$(id);root.className='address-search';
 const label=node('label',kind==='claim'?'Search for your exact Google Maps business':'Find the street address on Google Maps'),query=node('input');
 query.type='search';query.maxLength=180;query.autocomplete='off';query.placeholder=kind==='claim'?'Business name and town':'Street number, road and suburb';
 label.append(query);const row=node('div',undefined,'search-row'),search=node('button','Search','secondary');
 search.type='button';row.append(label,search);const list=node('div',undefined,'suggestions'),status=node('p','', 'small-note');
 status.setAttribute('role','status');root.append(row,status,list);
 let token=null,seq=0;
 function reset(){seq++;token=null;query.value='';list.replaceChildren();status.textContent='';}
 query.addEventListener('input',()=>{seq++;token=null;list.replaceChildren();status.textContent='';onChange();});
 search.onclick=()=>void work(async c=>{
  const value=query.value.trim();if(value.length<4)throw Error('Enter at least four characters to search.');
  const serial=++seq;token=crypto.randomUUID();list.replaceChildren();status.textContent='Searching…';
  const result=await api(kind==='claim'?'seller_claim_suggest':'seller_address_suggest',{query:value,sessionToken:token},c);
  ensure(c);if(serial!==seq)return;status.textContent=result.suggestions?.length?'Select the matching result below.':'No matches. Refine your search.';
  for(const item of result.suggestions||[]){
   if(typeof item?.predictionToken!=='string'||typeof item.label!=='string')continue;
   const btn=node('button',item.label);btn.type='button';btn.onclick=()=>void work(async ctx=>{
    const selection=await api(kind==='claim'?'seller_claim_select':'seller_address_select',{predictionToken:item.predictionToken},ctx);ensure(ctx);
    if(serial!==seq)return;
    const value=kind==='claim'?selection.claim:selection.selection;if(!value)throw Error('Choose a valid Google result.');
    onSelect(value);list.replaceChildren();query.value=kind==='claim'?value.name:value.address;
    status.textContent='Selected: '+(kind==='claim'?value.displayAddress:value.address);notice('Google Maps selection confirmed.');
   });list.append(btn);
  }
  notice('');
 });
 return {reset,setSelection(x){seq++;token=null;query.value=x?.address||'';list.replaceChildren();status.textContent=x?.address?'Selected: '+x.address:'';}};
}
const newAddress=addressPicker('newAddress','address',x=>{selected=x;clearClaim();},()=>{selected=null;clearClaim();});
const claimPicker=addressPicker('claimSearch','claim',x=>{setClaim(x);if(!selected&&x.addressSelection){selected=x.addressSelection;newAddress.setSelection(selected);}},clearClaim);
const existingAddress=addressPicker('existingAddress','address',x=>{locationSelected=x;},()=>{locationSelected=null;});
rf.onsubmit=e=>{
 e.preventDefault();if(!rf.reportValidity())return;
 void work(async c=>{
  if(!state.canRegister||state.account)throw Error('Refresh your account before registering.');
  if(!selected)throw Error('Select the full business street address first.');
  const v=Object.fromEntries(new FormData(rf));
  // work disables controls; use the named controls directly rather than the
  // disabled controls being omitted by FormData.
  for(const k of ['category','businessType','legalType','shopName','phone','unit','companyName','registrationNumber','listedOnGoogle'])v[k]=rf.elements[k].value;
  for(const k of ['consent','locationConsent','whatsappConsent','authorized','canProvideEvidence','canVerifyContact'])v[k]=rf.elements[k].checked;
  if(!claim){
   const result=await api('seller_address_match',{addressSelection:selected.addressSelection,businessName:v.shopName},c);
   if(result.matched===true&&result.claim){setClaim(result.claim);throw Error('A matching Google Maps business was found. Confirm its ownership questions before saving.');}
  }
  const payload=registrationPayload(v,selected,claim);
  const registered=await api('seller_register',payload,c);
  if(registered.registered!==true)throw Error('Registration has not been confirmed. Refresh your account before retrying.');
  selected=null;clearClaim();newAddress.reset();claimPicker.reset();rf.reset();updateTypes();updateLegal();claimMode();
  await refreshAccount(c);setView('registration');notice('Business details saved. Complete the remaining verification steps.');
 });
};
async function imageFromFile(file){
 if(!file||!['image/jpeg','image/png'].includes(file.type)||file.size>16000000)throw Error('Choose a JPEG or PNG image smaller than 16 MB.');
 let bitmap,url=null;
 try{
  if(typeof createImageBitmap==='function')bitmap=await createImageBitmap(file);
  else{url=URL.createObjectURL(file);bitmap=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('This photo cannot be read.'));img.src=url;});}
  const w=bitmap.naturalWidth||bitmap.width,h=bitmap.naturalHeight||bitmap.height;
  if(!w||!h)throw Error('This image cannot be read.');
  const scale=Math.min(1,1600/Math.max(w,h)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);return canvasImage(canvas);
 }finally{bitmap?.close?.();if(url)URL.revokeObjectURL(url);}
}
function canvasImage(canvas){
 const image=canvas.toDataURL('image/jpeg',.82).split(',')[1];
 if(!image||image.length>2600000)throw Error('This image is too large. Use a smaller, clear photograph.');
 return image;
}
function requireStep(id){if(!availableStep(id,registrationView(state.account,state.onboarding)))throw Error('This verification step is not currently required. Refresh your account.');}
$('photoForm').onsubmit=e=>{e.preventDefault();void work(async c=>{requireStep('photo');const data=await imageFromFile($('shopPhoto').files[0]);ensure(c);if((await api('shop_front_submit',{imageBase64:data,consent:true},c)).saved!==true)throw Error('Photograph save not verified. Refresh before retrying.');$('photoForm').reset();await refreshAccount(c);notice('Business photograph saved.');});};
$('openCamera').onclick=()=>void work(async c=>{
 requireStep('selfie');clearSelfie();if(!navigator.mediaDevices?.getUserMedia)throw Error('A secure browser camera is required. Open Teyza in a supported browser with camera access.');
 const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1280},height:{ideal:960}},audio:false});
 if(!current(c)||view!=='registration'){for(const t of media.getTracks())t.stop();return;}
 stream=media;$('camera').srcObject=media;show('camera',true);await $('camera').play();notice('Position your face in the camera and capture a clear selfie.');
});
$('capture').onclick=()=>{if(busy||!stream)return;const video=$('camera'),canvas=$('selfieCanvas');if(!video.videoWidth||!video.videoHeight){notice('Camera is still starting.');return;}try{const scale=Math.min(1,1600/Math.max(video.videoWidth,video.videoHeight));canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);selfieData=canvasImage(canvas);show('selfieCanvas',true);stopCamera();$('saveSelfie').disabled=false;notice('Selfie captured. Confirm consent and save.');}catch(e){notice(failMessage(e));}};
$('stopCamera').onclick=clearSelfie;
$('selfieForm').onsubmit=e=>{e.preventDefault();void work(async c=>{requireStep('selfie');if(!selfieData)throw Error('Capture your selfie first.');if((await api('verification_selfie',{imageBase64:selfieData,consent:true},c)).status!=='pending_review')throw Error('Selfie submission not verified. Refresh before retrying.');clearSelfie();$('selfieForm').reset();await refreshAccount(c);notice('Selfie saved privately for Admin review.');});};
$('identityForm').onsubmit=e=>{e.preventDefault();void work(async c=>{requireStep('identity');const a=state.account,legalType=state.onboarding.legalType,data=await imageFromFile($('identityPhoto').files[0]);ensure(c);
 const identity=legalType==='company'?{legalType,kind:'company',companyName:a.companyName,registrationNumber:a.registrationNumber}:{legalType,kind:$('documentKind').value,documentNumber:$('documentNumber').value.trim()};
 if((await api('seller_identity_submit',{...identity,imageBase64:data,consent:true},c)).saved!==true)throw Error('Document save not verified. Refresh before retrying.');$('identityForm').reset();await refreshAccount(c);notice('Identity document saved privately.');});};
$('sendOtp').onclick=()=>void work(async c=>{
 requireStep('phone');resetOtp();const number=normalizePhone(state.account.phone);
 captcha=new RecaptchaVerifier(auth,'captcha',{size:'normal'});
 try{const provider=new PhoneAuthProvider(auth);const id=await provider.verifyPhoneNumber(number,captcha);ensure(c);verificationId=id;otpUid=c.uid;show('otpForm',true);notice('Verification SMS requested. Enter the code received on your registered number.');}
 catch(e){if(current(c))resetOtp();throw e;}
});
$('otpForm').onsubmit=e=>{e.preventDefault();void work(async c=>{
 requireStep('phone');if(!verificationId||otpUid!==c.uid)throw Error('Request a verification SMS first.');
 const code=$('otp').value.trim();if(!/^\d{4,8}$/.test(code))throw Error('Enter the SMS verification code.');
 const credential=PhoneAuthProvider.credential(verificationId,code),user=auth.currentUser;
 ensure(c);if(user.providerData.some(p=>p.providerId==='phone'))await updatePhoneNumber(user,credential);else await linkWithCredential(user,credential);
 ensure(c);await auth.currentUser.getIdToken(true);resetOtp();await refreshAccount(c);
 notice(state.onboarding?.phoneVerified===true?'Mobile number verified.':'Phone verification status is not yet confirmed. Refresh your account.');
 });};
$('locationForm').onsubmit=e=>{e.preventDefault();void work(async c=>{requireStep('location');if(!locationSelected?.addressSelection)throw Error('Select the full business street address first.');const unit=$('locationForm').elements.unit.value.trim();if((await api('seller_location_save',{addressSelection:locationSelected.addressSelection,unit,consent:true},c)).saved!==true)throw Error('Location save not verified. Refresh before retrying.');locationSelected=null;existingAddress.reset();$('locationForm').reset();await refreshAccount(c);notice('Business address saved.');});};
$('completeForm').onsubmit=e=>{e.preventDefault();void work(async c=>{if(registrationView(state.account,state.onboarding)?.canSubmit!==true)throw Error('Complete all current verification steps first.');const code=claimReference($('voucher').value);if(code&&!$('voucherConsent').checked)throw Error('Confirm that this is your original business invitation.');
 const result=await api('seller_onboarding_complete',code?{nbcInviteCode:code,nbcReferralConfirmed:true}:{},c);
 if(result.registrationProgress?.submitted!==true&&result.alreadySubmitted!==true)throw Error('Registration submission is not yet verified. Refresh your account.');
 ensure(c);initialVoucher='';$('completeForm').reset();location.assign('/business-app.html');});};
$('sellingManage').onclick=()=>{if(busy||!confirm('Open Paystack subscription management to change or cancel your selling renewal? Cancellation is confirmed by Paystack.'))return;void work(async c=>{
 if(planView(c.uid,state.account,state.billing,state.listing).selling?.manage!==true)throw Error('No manageable selling subscription is verified.');
 const result=await api('billing_manage',{},c),url=managementUrl(result.manageUrl);ensure(c);location.assign(url);
 });};
$('listingCancel').onclick=()=>{if(busy||!confirm('Cancel future R99 enhanced-listing renewals? An already-dispatched charge may still settle. Your basic listing is separate.'))return;void work(async c=>{
 if(planView(c.uid,state.account,state.billing,state.listing).listing?.cancel!==true)throw Error('No cancellable enhanced-listing subscription is verified.');
 const result=await api('enhanced_listing_cancel',{},c);if(result.cancelled!==true)throw Error('Cancellation is not verified. Refresh before trying again.');
 await refreshAccount(c);notice(state.listing?.billing?.status==='cancelled'?'Future enhanced-listing renewal requests are cancelled.':'Cancellation accepted; refresh to confirm updated billing status.');
 });};
for(const id of ['listingUpgrade','sellingUpgrade'])$(id).onclick=e=>{const p=planView(ownerUid,state.account,state.billing,state.listing),valid=id==='listingUpgrade'?p.listing?.upgrade:p.selling?.upgrade;if(busy||state.error||!valid)e.preventDefault();};
function showDocument(r){
 if(!ownerUid||!documents||!state.account)return;
 const div=$('printContent');div.replaceChildren();
 div.append(node('span','TEYZA SA (PTY) LTD','eyebrow'),node('h2',r.type==='invoice'?'Recorded subscription invoice':'Verified payment receipt summary'));
 const list=node('dl',undefined,'facts');
 const pairs=[['Business',state.account.shopName],['Current business address',state.account.address],['Document reference',r.reference],['Date',dateLabel(r.date)],['Description',r.description],['Amount',money(r.amountCents)]];
 if(r.type==='invoice')pairs.push(['Recorded paid amount',money(r.paidCents)]);
 else pairs.push(['Payment status','Verified live Paystack payment']);
 for(const [k,v] of pairs){const box=node('div');box.append(node('dt',k),node('dd',v||'Not available'));list.append(box);}div.append(list);
 div.append(node('p',r.type==='invoice'?'Existing invoice record as saved in Teyza. For a formal tax invoice or VAT particulars, contact Teyza Support.':'This summary reflects a verified payment. It is not a VAT tax invoice. Contact Teyza Support for formal invoice assistance.','small-note'));
 show('documentDetail',true);$('documentDetail').scrollIntoView({block:'start',behavior:'auto'});
}
function renderDocuments(){
 const list=$('documentList');list.replaceChildren();if(!documents)return;
 for(const [title,items] of [['Recorded invoices',documents.invoices],['Verified payment receipts',documents.receipts]]){
  list.append(node('h3',title));
  if(!items){list.append(node('p','This information is temporarily unavailable. Refresh billing documents.','muted'));continue;}
  if(!items.length){list.append(node('p','No '+title.toLowerCase()+' available.','muted'));continue;}
  for(const r of items){const row=node('div',undefined,'document-row'),d=node('div'),b=node('button','View','secondary small');b.type='button';d.append(node('strong',r.description+' · '+money(r.amountCents)),node('small',dateLabel(r.date)+' · '+r.reference));b.onclick=()=>{if(!busy)showDocument(r);};row.append(d,b);list.append(row);}
 }
 if(documents.truncated)list.append(node('p','Only recent payment records are displayed. Contact support for an older statement.','small-note'));
}
$('loadDocuments').onclick=()=>void work(async c=>{
 if(!state.account)throw Error('Register your business first.');
 show('documentDetail',false);$('printContent').replaceChildren();$('documentList').replaceChildren();documents=null;
 const [s,b]=await Promise.allSettled([api('seller_billing_statement',{},c),api('seller_billing_overview',{},c)]);ensure(c);
 documents=invoiceRecords(c.uid,s.status==='fulfilled'?s.value:null,b.status==='fulfilled'?b.value:null);
 text('documentStatus','Billing records checked for your signed-in account.');renderDocuments();notice('');
});
$('printDocument').onclick=()=>{if(ownerUid&&documents&&!$('documentDetail').hidden)window.print();};
$('closeDocument').onclick=()=>{show('documentDetail',false);$('printContent').replaceChildren();};
$('refresh').onclick=()=>void work(async c=>{clearSelfie();resetOtp();await refreshAccount(c);});
function resetPrivate(){
 clearSelfie();resetOtp();selected=null;locationSelected=null;claim=null;documents=null;state={};
 newAddress.reset();claimPicker.reset();existingAddress.reset();clearClaim();
 for(const id of ['registerForm','photoForm','selfieForm','identityForm','locationForm','completeForm','otpForm'])$(id).reset();
 $('verificationSteps').replaceChildren();$('documentList').replaceChildren();$('printContent').replaceChildren();show('documentDetail',false);text('documentStatus','');
 updateTypes();updateLegal();claimMode();
}
async function loginWith(provider){
 if(busy)return;setBusy(true);notice('Opening secure sign-in…');
 try{await signInWithPopup(auth,provider);}
 catch(e){notice(failMessage(e));setBusy(false);}
}
$('google').onclick=()=>void loginWith(new GoogleAuthProvider());
$('apple').onclick=()=>{const apple=new OAuthProvider('apple.com');apple.addScope('email');void loginWith(apple);};
let waChallenge=null;
function clearWa(){
 waChallenge=null;$('waStart').reset();$('waVerify').reset();show('waVerify',false);show('waPanel',false);
 $('whatsapp').setAttribute('aria-expanded','false');
}
async function whatsAppRequest(body,token){
 const r=await fetch('https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaWhatsAppLogin',{
  method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
  credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000),body:JSON.stringify(body)});
 const result=await r.json().catch(()=>({}));
 if(!r.ok)throw Error(result.error||'WhatsApp is unavailable. Try again later.');
 return result;
}
$('whatsapp').onclick=()=>{
 const opening=$('waPanel').hidden;clearWa();show('waPanel',opening);
 $('whatsapp').setAttribute('aria-expanded',String(opening));if(opening)$('waPhone').focus();
};
$('waPhone').oninput=()=>{waChallenge=null;show('waVerify',false);$('waCode').value='';};
$('waStart').onsubmit=async e=>{
 e.preventDefault();if(busy)return;setBusy(true);waChallenge=null;show('waVerify',false);
 try{const phone=normalizePhone($('waPhone').value);
  const {challenge}=await whatsAppRequest({action:'start',phone});
  if(!challenge)throw Error('WhatsApp could not send a code.');
  waChallenge={phone,challenge};$('waCode').value='';show('waVerify',true);notice('Enter the six-digit code sent to your WhatsApp.');
 }catch(err){notice(failMessage(err));}finally{setBusy(false);if(waChallenge)$('waCode').focus();}
};
$('waVerify').onsubmit=async e=>{
 e.preventDefault();if(!waChallenge||busy)return;setBusy(true);
 try{const {token}=await whatsAppRequest({action:'verify',...waChallenge,code:$('waCode').value.trim()});
  await signInWithCustomToken(auth,token);
 }catch(err){notice(failMessage(err));setBusy(false);}
};
$('enableWhatsApp').onclick=()=>void work(async c=>{
 const token=await auth.currentUser.getIdToken(true);ensure(c);
 await whatsAppRequest({action:'enable'},token);ensure(c);notice('Your verified number is enabled for WhatsApp sign-in.');
});
$('contactForm').onsubmit=e=>{e.preventDefault();void work(async c=>{
 await verifyBeforeUpdateEmail(auth.currentUser,$('contactEmail').value.trim());ensure(c);notice('Check your inbox for the verification link.');
});};
$('contactChecked').onclick=()=>void work(async c=>{
 await auth.currentUser.reload();ensure(c);await refreshAccount(c);if(state.canRegister)setView('registration');
});
$('logout').onclick=async()=>{if(!busy)try{clearSelfie();resetOtp();await signOut(auth);}catch(e){notice(failMessage(e));}};
window.addEventListener('pagehide',()=>{clearSelfie();resetOtp();});
window.addEventListener('pageshow',e=>{if(e.persisted){resetPrivate();render();if(ownerUid&&!busy)void work(async c=>{await auth.currentUser.reload();ensure(c);await refreshAccount(c);});}});

try{
 await setPersistence(auth,browserSessionPersistence);initialized=true;
 onAuthStateChanged(auth,async user=>{
  if(user){
   try{
    const proof=await user.getIdTokenResult();
    if(auth.currentUser!==user)return;
    if(!['google.com','apple.com'].includes(proof.signInProvider)&&
       !(proof.signInProvider==='custom'&&proof.claims.teyzaWhatsAppLogin===true)){
      await signOut(auth);notice('Choose Google, Apple or WhatsApp to open your business account.');return;
    }
   }catch{if(auth.currentUser===user){await signOut(auth);notice('Sign in again to open your business account.');}return;}
  }
  const previous=ownerUid;if(previous&&previous!==user?.uid)initialVoucher='';
  clearWa();$('contactForm').reset();generation++;ownerUid=user?.uid||null;setBusy(false);resetPrivate();render();text('signedEmail',user?.email||'');
  show('login',!user);show('workspace',Boolean(user));show('logout',Boolean(user));show('invited',Boolean(initialVoucher));
  if(!user){notice('');return;}
  $('voucher').value=initialVoucher;setView('overview');
  void work(async c=>{await user.reload();ensure(c);await refreshAccount(c);if(state.canRegister)setView('registration');});
 },()=>{notice('Secure sign-in could not be checked. Reload the page.');setBusy(false);});
 setBusy(false);
}catch(e){notice('Secure sign-in is unavailable. Reload the page.');}
