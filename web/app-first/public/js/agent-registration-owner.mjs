import {auth,ready} from './work-auth.mjs';
import {signInWithCustomToken} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
const $=id=>document.getElementById(id),endpoint='/api/registration/v1/agent-assist/',invite=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
const notice=(t,error=false)=>{$('notice').textContent=t;$('notice').classList.toggle('error',error);};
let enabled=false,busy=false;
try{await ready;const r=await fetch(endpoint+'readiness',{cache:'no-store',redirect:'error'});const x=await r.json();enabled=r.ok&&x.schema===1&&x.enabled===true&&/^[A-Za-z0-9_-]{43}$/.test(invite);}catch{}
if(enabled){$('owner').hidden=false;notice('Enter the private code sent to your mobile number.');}else notice('Registration is unavailable or the invitation is invalid. Reopen the original private link or contact Teyza.',true);
$('otpForm').onsubmit=async e=>{
 e.preventDefault();if(!enabled||busy||!e.currentTarget.reportValidity())return;
 if(auth.currentUser){notice('Sign out of your current Teyza account before using this invitation. Open the link in a private tab if necessary.',true);return;}
 busy=true;$('confirm').disabled=true;const form=e.currentTarget,code=form.elements.code.value;form.elements.code.value='';
 try{const r=await fetch(endpoint+'owner_otp',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',cache:'no-store',redirect:'error',body:JSON.stringify({token:invite,code,consent:form.elements.consent.checked})});
 const x=await r.json();if(!r.ok||x.schema!==1||x.state!=='draft'||typeof x.customToken!=='string'||typeof x.passwordRequired!=='boolean'||x.continueUrl!=='https://teyza.co.za/business-registration-public.html')throw Error(x.message||'Verification unavailable.');
 await signInWithCustomToken(auth,x.customToken);if(x.passwordRequired){$('owner').hidden=true;$('passwordSetup').hidden=false;notice('Phone verified. Create your own password.');}else location.assign(x.continueUrl);
 }catch(e){notice(e.message||'Verification unavailable. Ask Teyza for assistance.',true);}finally{busy=false;$('confirm').disabled=false;}
};

$('passwordForm').onsubmit=async e=>{
 e.preventDefault();if(busy||!enabled||!e.currentTarget.reportValidity()||!auth.currentUser)return;
 const f=e.currentTarget,p=f.elements.password.value,c=f.elements.confirm.value;
 if(p!==c){notice('Passwords do not match.',true);return;}
 f.reset();busy=true;$('passwordSave').disabled=true;
 try{
  const uid=auth.currentUser.uid,token=await auth.currentUser.getIdToken();
  const r=await fetch(endpoint+'owner_password_setup',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error',body:JSON.stringify({password:p})});
  const x=await r.json();if(!r.ok||auth.currentUser?.uid!==uid||x.schema!==1||x.state!=='password_created')throw Error(x.message||'Password setup could not be confirmed.');
  location.assign('https://teyza.co.za/business-registration-public.html');
 }catch(e){notice(e.message||'Password setup unavailable. Try again.',true);}finally{busy=false;$('passwordSave').disabled=false;}
};
