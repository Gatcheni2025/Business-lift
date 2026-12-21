import {action,readiness,inviteToken,nativeToken,normalisePhone} from './agent-native-api.mjs';
import {mountEvidenceCapture} from './agent-native-evidence-capture.mjs';
// Preserve the server's post-OTP assisted-review state without exposing
// account details or interpreting arbitrary conflicts as a verified number.
export async function confirmOwnerInvitation(body,fetchImpl=fetch){
 const r=await fetchImpl('/api/registration/v1/agent-native/owner_otp',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 let x;try{x=await r.json();}catch{throw Object.assign(Error('Service temporarily unavailable.'),{status:503});}
 if(r.status===409&&x?.schema===1&&x.state==='assisted_review')return {state:'assisted_review'};
 if(!r.ok||x?.schema!==1)throw Object.assign(Error(typeof x?.message==='string'&&x.message.length<=200?x.message:'Request could not be verified.'),{status:r.status});
 return x;
}
const $=id=>document.getElementById(id);
let capture,reviewDraft=null,reviewRevision=null;
const groups={spaza:'spaza_shop tuck_shop mini_market general_dealer small_grocery fruit_vegetables butchery bakery takeaway restaurant cafe clothing_shop hardware_store cellphone_shop furniture_store electronics_shop beauty_products_shop household_goods_shop sporting_goods_shop stationery_shop agricultural_products_shop automotive_parts_shop building_supplies_shop food_products_shop other_product_seller',retail:'manufacturing_food manufacturing_clothing manufacturing_furniture manufacturing_building_materials manufacturing_metal manufacturing_packaging manufacturing_household manufacturing_other salon barber beauty_nails tailoring laundry upholstery car_wash mechanic tyre_repair phone_repair printing cleaning plumber electrician building photography catering professional_services financial_services tech_services logistics education_training health_wellness agriculture events accommodation other_services',wholesale:'wholesale_supplier'};
const select=$('reviewForm').elements.businessType;
for(const [category,types] of Object.entries(groups)){
 const group=document.createElement('optgroup');group.label=category==='spaza'?'Product sellers':category==='retail'?'Services and manufacturing':'Wholesale';
 for(const type of types.split(' ')){const option=document.createElement('option');option.value=category+':'+type;option.textContent=type.replaceAll('_',' ');group.append(option);}
 select.append(group);
}
function setStep(n,label){const meter=$('ownerStepProgress'),title=$('ownerStepLabel');if(meter&&title){meter.value=n;title.textContent='Step '+n+' of 7 · '+label;}}
function resetReview(){$('reviewPanel').hidden=true;$('reviewForm').hidden=true;$('freeFinalForm').hidden=true;$('reviewDetails').replaceChildren();reviewDraft=null;reviewRevision=null;}
async function showReview(){
 resetReview();const current=token;
 const r=await action('owner_review_context',{},current);
 if(current!==token)throw Error('Sign in again.');
 $('reviewPanel').hidden=false;
 if(r.state==='draft'){
  if(!r.details||!/^[a-f0-9]{64}$/.test(r.contextHash??'')||!Array.isArray(r.assets))throw Error('Business draft unavailable.');
  for(const [label,key] of [['Business','name'],['Category captured by agent','categoryLabel'],['Street address','address'],['Area','area'],['Town','city'],['Province','province']]){
   if(typeof r.details[key]!=='string')throw Error('Business details unavailable.');
   const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=r.details[key];$('reviewDetails').append(dt,dd);
  }
  if(r.details.legalType!=='individual'){$('reviewMessage').textContent='Registered company verification requires additional documents. Contact Admin before submitting.';return 'draft';}
  $('reviewMessage').textContent=r.assets.length===3?'Review the saved details and confirm your declarations.':'Upload all three verification images before submitting.';
  reviewDraft=r;$('reviewForm').hidden=r.assets.length!==3;setStep(r.assets.length===3?6:3+r.assets.length,r.assets.length===3?'Confirm business details':'Upload verification photos');return 'draft';
 }
 if(!['pending_review','evidence_accepted','needs_correction','rejected'].includes(r.state)||!Number.isInteger(r.revision))throw Error('Review status unavailable.');
 reviewRevision=r.revision;
 $('reviewMessage').textContent={pending_review:'Waiting for Admin to review your verification documents and address.',evidence_accepted:'Your business is accepted. Submit for final Admin approval. Your listing is free.',needs_correction:'Admin requires corrections. Contact support for assistance.',rejected:'Evidence review was not approved. Contact support.'}[r.state];
 $('freeFinalForm').hidden=r.state!=='evidence_accepted';setStep(7,r.state==='evidence_accepted'?'Submit for final approval':'Admin review');
 if(r.state==='evidence_accepted')notice('Your business is accepted. Submit for final approval below.');
 return r.state;
}
$('reviewForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{
 if(!reviewDraft)throw Error('Refresh the registration.');
 const d=new FormData(f),[category,businessType]=String(d.get('businessType')).split(':');
 const r=await action('owner_review_submit',{contextHash:reviewDraft.contextHash,category,businessType,whatsapp:String(d.get('whatsapp')),serviceConsent:d.get('serviceConsent')==='on',termsVersion:'agent-free-owner-review-v1',genuine:d.get('genuine')==='on',publicationConsent:d.get('publicationConsent')==='on',ownerAuthority:d.get('ownerAuthority')==='on'},token);
 if(r.state!=='pending_review'||r.businessApproved!==false)throw Error('Submission could not be confirmed.');
 f.reset();await status();
});};
$('freeFinalForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{
 if(!Number.isInteger(reviewRevision))throw Error('Refresh the registration.');
 const r=await action('owner_free_final_submit',{revision:reviewRevision,termsVersion:'agent-free-listing-v1',confirm:true},token);
 if(r.state!=='pending_review'||r.businessApproved!==false||r.listingMonthlyCents!==0)throw Error('Final submission could not be confirmed.');
 finalSubmitted=true;f.reset();await status();
});};
function closeCapture(){capture?.close();capture=null;$('evidencePanel').hidden=true;}
async function evidence(action,{slot,kind,bytes,consent}={}){
 if(!nativeToken(token))throw Error('Sign in again.');
 const current=token,h={Authorization:'Bearer '+current};
 if(action==='owner_evidence_upload'){h['Content-Type']=bytes.type;h['X-Teyza-Evidence-Slot']=slot;h['X-Teyza-Evidence-Kind']=kind;h['X-Teyza-Evidence-Consent']=String(consent===true);}
 const r=await fetch('/api/registration/v1/agent-native/'+action,{method:'POST',headers:h,...(bytes?{body:bytes}:{}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'same-origin'});
 const x=await r.json();if(token!==current||!r.ok||x?.schema!==1||x.approvalEnabled!==false||x.paymentEnabled!==false||!Array.isArray(x.assets))throw Error('Private evidence service unavailable.');
 return x;
}
function evidenceProgress(x){setStep(x.complete===true?6:3+x.assets.length,x.complete===true?'Confirm business details':'Upload verification photos');$('evidenceProgress').textContent=x.complete===true?'All three images securely received. Confirm and submit the business details below.':x.assets.length+' of 3 images securely received.';if(x.complete===true)showReview().catch(()=>notice('Images loaded, but business details could not be refreshed. Select Refresh status to try again.',true));}
async function showEvidence(){
 closeCapture();$('evidencePanel').hidden=false;$('evidenceProgress').textContent='Checking private evidence availability…';
 try{const x=await evidence('owner_evidence_status');evidenceProgress(x);capture=mountEvidenceCapture({root:$('evidenceCapture'),existingAssets:x.assets,wizard:true,upload:input=>evidence('owner_evidence_upload',input),onSaved:evidenceProgress});}
 catch{$('evidenceProgress').textContent='Private evidence uploads are not available. Sign in again or contact Teyza Admin.';}
}
window.addEventListener('pagehide',closeCapture);

let invitation=location.hash.slice(1),challenge=null,token=null,enabled=false,busy=false;
let setupTicket=null,watchApproval=false,handedOff=false,finalSubmitted=false;
if(invitation.startsWith('setup.')&&inviteToken(invitation.slice(6))){setupTicket=invitation.slice(6);invitation='';}
history.replaceState(null,'',location.pathname);
const notice=(text,error=false)=>{$('notice').textContent=text;$('notice').classList.toggle('error',error);};
function section(id){if(id!=='status'){watchApproval=false;handedOff=false;finalSubmitted=false;$('openBusinessDashboard')?.remove();}if(id==='verify')setStep(1,'Verify mobile number');else if(id==='setup')setStep(2,'Create password');else if(id==='login'||id==='confirm')setStep(2,'Sign in');if(id!=='status'){closeCapture();resetReview();}for(const name of ['verify','setup','login','confirm','status','existing'])if($(name))$(name).hidden=name!==id;$('signout').hidden=!nativeToken(token);}
const forms=['smsFallbackForm','verifyForm','setupForm','passwordForm','startForm','confirmForm'];
function clear(){for(const id of forms)$(id).reset();}
async function run(fn){
 if(!enabled||busy)return;busy=true;
 const controls=[...document.querySelectorAll('button')].map(b=>[b,b.disabled]);controls.forEach(([b])=>b.disabled=true);
 try{await fn();}catch(e){if(e.status===401&&token){token=null;clear();section('login');}notice(e.message||'Request could not be verified.',true);}
 finally{busy=false;controls.forEach(([b,d])=>{if(b.isConnected)b.disabled=d;});}
}
async function status(){
 if(!nativeToken(token))throw Error('Sign in again.');
 const current=token;const r=await action('owner_status',{},current);
 if(current!==token)throw Error('Sign in again.');
 const labels={not_submitted:['Mobile number verified','Your phone and password are verified. Complete your private evidence and business declaration for Admin review.'],pending_review:['Waiting for Admin review','Your submitted registration is awaiting review.'],needs_correction:['Corrections required','Contact Teyza Admin for the requested corrections.'],rejected:['Registration not approved','Contact Teyza Admin for assistance.'],withdrawn:['Registration withdrawn','Contact Teyza Admin if you want to register again.'],verification_expired:['Verification expired','Contact Teyza Admin to renew verification.'],approved:['Business approved',r.membershipActive?'Your business listing is active and free. Selling is optional at R99 per month.':'Your business is approved, but listing status is not active. Contact support.']};
 if(!Object.hasOwn(labels,r.state)||r.businessApproved!==(r.state==='approved')||typeof r.membershipActive!=='boolean')throw Error('Registration status unavailable.');
 watchApproval=r.state==='pending_review';
 $('statusTitle').textContent=labels[r.state][0];$('statusBody').textContent=labels[r.state][1];section('status');notice('Checking the next registration step…');if(['not_submitted','pending_review','needs_correction'].includes(r.state)){try{const reviewState=await showReview();watchApproval=reviewState==='pending_review'||(r.state==='pending_review'&&reviewState==='evidence_accepted');if(reviewState==='draft'){notice('Continue your business verification below.');await showEvidence();}else{closeCapture();if(finalSubmitted)$('freeFinalForm').hidden=true;if($('freeFinalForm').hidden)notice('Your review status is shown below.');}}catch(e){closeCapture();resetReview();notice('The next verification step could not be loaded. Refresh status or sign in again. Your saved photos are protected.',true);}}else{closeCapture();resetReview();setStep(7,'Registration status');notice('Your registration status is up to date.');if(r.state==='approved'&&r.businessApproved===true){
 const link='teyza://open/agent-native-owner.html?business=dashboard';
 if(!$('openBusinessDashboard')){const a=document.createElement('a');a.id='openBusinessDashboard';a.className='button';a.href=link;a.textContent='Open business dashboard';$('statusBody').after(a);}
 if(!handedOff&&/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)){handedOff=true;location.replace(link);}
 }}
}
$('smsFallbackForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{
 if(!inviteToken(invitation))throw Error('Invitation expired. Request a new invitation.');
 const d=new FormData(f),mobile=normalisePhone(String(d.get('mobile')));
 const r=await action('owner_otp',{token:invitation,mobile,consent:d.get('consent')==='on',delivery:'sms'});
 if(r.state!=='sms_requested')throw Error('SMS delivery could not be confirmed.');
 f.reset();notice('SMS requested. Enter the verification code when it arrives.');
});};
$('verifyForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{
 if(!inviteToken(invitation))throw Error('Invitation expired. Request a new invitation.');
 const data=new FormData(f),code=String(data.get('code'));
 f.reset();
 const r=await confirmOwnerInvitation({token:invitation,code,consent:data.get('consent')==='on'});
 if(r.state==='assisted_review'){
  invitation='';challenge=null;token=null;clear();section('existing');notice('Good news — your mobile number is verified.');return;
 }
 if(!nativeToken(r.sessionToken)||r.state!=='draft'||r.passwordRequired!==true)throw Error('Owner verification could not be confirmed.');
 invitation='';token=r.sessionToken;section('setup');notice('Welcome to Teyza! Your mobile number has been verified.');
});};
$('setupForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{
 const d=new FormData(f),password=String(d.get('password'));
 f.reset();if(password!==d.get('confirmation'))throw Error('The passwords do not match.');
 const fromLink=setupTicket!==null;
 const r=fromLink?await action('owner_password_ticket',{ticket:setupTicket,password}):await action('owner_password_setup',{password},token);
 if(r.state!=='password_created')throw Error('Password setup could not be confirmed.');
 if(fromLink){setupTicket=null;section('login');notice('Password created. Sign in with your mobile number and password.');return;}
 token=null;section('login');notice('Password created. Sign in with your mobile number and password.');
});};
$('passwordForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{
 const d=new FormData(f),mobile=normalisePhone(String(d.get('mobile'))),password=String(d.get('password'));
 f.reset();const r=await action('owner_password_login',{mobile,password});
 if(!nativeToken(r.sessionToken))throw Error('Sign-in could not be confirmed.');
 token=r.sessionToken;await status();
});};
$('startForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{
 const d=new FormData(f),mobile=normalisePhone(String(d.get('mobile')));f.reset();
 const r=await action('owner_login_otp_start',{mobile});
 if(!inviteToken(r.challenge))throw Error('Code delivery could not be confirmed.');
 challenge=r.challenge;section('confirm');notice('If this number has a Teyza business account, a code will be sent.');
});};
$('confirmForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{
 if(!inviteToken(challenge))throw Error('Request a new code.');
 const code=String(new FormData(f).get('code'));f.reset();
 const r=await action('owner_login_otp_confirm',{challenge,code});
 if(!nativeToken(r.sessionToken))throw Error('Sign-in could not be confirmed.');
 challenge=null;token=r.sessionToken;await status();
});};
$('refresh').onclick=()=>run(status);
function checkApproval(){if(watchApproval&&!document.hidden&&nativeToken(token)&&!busy)run(status);}
const approvalTimer=setInterval(checkApproval,30000);
document.addEventListener('visibilitychange',checkApproval);
window.addEventListener('pagehide',()=>clearInterval(approvalTimer),{once:true});
$('signout').onclick=()=>run(async()=>{const t=token;token=null;challenge=null;invitation='';clear();section('login');try{if(nativeToken(t))await action('owner_logout',{},t);}catch{}notice('Signed out.');});
try{
 const r=await readiness();enabled=r.pilotEnabled===true||(r.enabled===true&&r.ownerLoginEnabled===true&&r.approvalEnabled===true&&r.paymentMode==='agent_free_listing_optional_selling');
 if(!enabled)throw Error('Business owner registration is not yet available.');
 if(setupTicket){section('setup');notice('Welcome to Teyza! Create your private password.');}
 else if(inviteToken(invitation)){section('verify');notice('Enter the OTP sent to your mobile number.');}
 else{invitation='';section('login');notice('Sign in with your verified mobile number.');}
}catch(e){invitation='';notice(e.message||'Registration is unavailable.',true);}
