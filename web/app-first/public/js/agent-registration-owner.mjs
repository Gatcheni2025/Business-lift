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
 const x=await r.json();if(!r.ok||x.schema!==1||x.state!=='draft'||typeof x.customToken!=='string'||x.continueUrl!=='https://teyza.co.za/business-registration-public.html')throw Error(x.message||'Verification unavailable.');
 await signInWithCustomToken(auth,x.customToken);location.assign(x.continueUrl);
 }catch(e){notice(e.message||'Verification unavailable. Ask Teyza for assistance.',true);}finally{busy=false;$('confirm').disabled=false;}
};
