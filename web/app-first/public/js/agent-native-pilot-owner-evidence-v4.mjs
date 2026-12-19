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
let capture;
function closeCapture(){capture?.close();capture=null;$('evidencePanel').hidden=true;}
async function evidence(action,{slot,kind,bytes,consent}={}){
 if(!nativeToken(token))throw Error('Sign in again.');
 const current=token,h={Authorization:'Bearer '+current};
 if(action==='owner_evidence_upload'){h['Content-Type']=bytes.type;h['X-Teyza-Evidence-Slot']=slot;h['X-Teyza-Evidence-Kind']=kind;h['X-Teyza-Evidence-Consent']=String(consent===true);}
 const r=await fetch('/api/registration/v1/agent-native/'+action,{method:'POST',headers:h,...(bytes?{body:bytes}:{}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'same-origin'});
 const x=await r.json();if(token!==current||!r.ok||x?.schema!==1||x.approvalEnabled!==false||x.paymentEnabled!==false||!Array.isArray(x.assets))throw Error('Private evidence service unavailable.');
 return x;
}
function evidenceProgress(x){$('evidenceProgress').textContent=x.complete===true?'All three images securely received. This is a controlled test, not a submitted business approval.':x.assets.length+' of 3 images securely received.';}
async function showEvidence(){
 closeCapture();$('evidencePanel').hidden=false;$('evidenceProgress').textContent='Checking private evidence availability…';
 try{const x=await evidence('owner_evidence_status');evidenceProgress(x);capture=mountEvidenceCapture({root:$('evidenceCapture'),existingAssets:x.assets,upload:input=>evidence('owner_evidence_upload',input),onSaved:evidenceProgress});}
 catch{$('evidenceProgress').textContent='Private evidence uploads are not available. Sign in again or contact Teyza Admin.';}
}
window.addEventListener('pagehide',closeCapture);

let invitation=location.hash.slice(1),challenge=null,token=null,enabled=false,busy=false;
let setupTicket=null;
if(invitation.startsWith('setup.')&&inviteToken(invitation.slice(6))){setupTicket=invitation.slice(6);invitation='';}
history.replaceState(null,'',location.pathname);
const notice=(text,error=false)=>{$('notice').textContent=text;$('notice').classList.toggle('error',error);};
function section(id){if(id!=='status')closeCapture();for(const name of ['verify','setup','login','confirm','status','existing'])if($(name))$(name).hidden=name!==id;$('signout').hidden=!nativeToken(token);}
const forms=['verifyForm','setupForm','passwordForm','startForm','confirmForm'];
function clear(){for(const id of forms)$(id).reset();}
async function run(fn){
 if(!enabled||busy)return;busy=true;
 const controls=[...document.querySelectorAll('button')].map(b=>[b,b.disabled]);controls.forEach(([b])=>b.disabled=true);
 try{await fn();}catch(e){if(e.status===401&&token){token=null;clear();section('login');}notice(e.message||'Request could not be verified.',true);}
 finally{busy=false;controls.forEach(([b,d])=>{if(b.isConnected)b.disabled=d;});}
}
async function status(){
 if(!nativeToken(token))throw Error('Sign in again.');
 const r=await action('owner_status',{},token);
 const labels={not_submitted:['Mobile number verified','Your phone and password are verified. Upload the three private verification images below. Business approval and membership activation remain disabled.'],pending_review:['Waiting for Admin review','Your submitted registration is awaiting review.'],needs_correction:['Corrections required','Contact Teyza Admin for the requested corrections.'],rejected:['Registration not approved','Contact Teyza Admin for assistance.'],withdrawn:['Registration withdrawn','Contact Teyza Admin if you want to register again.'],verification_expired:['Verification expired','Contact Teyza Admin to renew verification.'],approved:['Business approved',r.membershipActive?'Your membership is active.':'Your business is approved. Membership activation is still separate.']};
 if(!Object.hasOwn(labels,r.state)||r.businessApproved!==(r.state==='approved')||typeof r.membershipActive!=='boolean')throw Error('Registration status unavailable.');
 $('statusTitle').textContent=labels[r.state][0];$('statusBody').textContent=labels[r.state][1];section('status');notice('Your verified registration status is up to date.');if(r.state==='not_submitted')await showEvidence();else closeCapture();
}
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
 await status();notice('Password created. Next time, sign in with your mobile number and password.');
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
$('signout').onclick=()=>run(async()=>{const t=token;token=null;challenge=null;invitation='';clear();section('login');try{if(nativeToken(t))await action('owner_logout',{},t);}catch{}notice('Signed out.');});
try{
 const r=await readiness();enabled=r.pilotEnabled===true;
 if(!enabled)throw Error('Business owner registration is not yet available.');
 if(setupTicket){section('setup');notice('Welcome to Teyza! Create your private password.');}
 else if(inviteToken(invitation)){section('verify');notice('Enter the OTP sent to your mobile number.');}
 else{invitation='';section('login');notice('Sign in with your verified mobile number.');}
}catch(e){invitation='';notice(e.message||'Registration is unavailable.',true);}
