import {auth,ready} from './work-auth.mjs';
import {signInWithCustomToken,signOut,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
const $=id=>document.getElementById(id),endpoint='/api/registration/v1/agent-assist/';
const notice=(message,error=false)=>{$('notice').textContent=message;$('notice').classList.toggle('error',error);};
let enabled=false,busy=false,challenge=null,offer=null;
history.replaceState(null,'',location.pathname);
async function request(action,body,owner=false){
 const headers={'Accept':'application/json'},uid=auth.currentUser?.uid;
 if(body!==undefined)headers['Content-Type']='application/json';
 if(owner){if(!uid)throw Error();headers.Authorization='Bearer '+await auth.currentUser.getIdToken();}
 if(owner&&auth.currentUser?.uid!==uid)throw Error();
 const r=await fetch(endpoint+action,{method:body===undefined?'GET':'POST',headers,credentials:'omit',cache:'no-store',redirect:'error',...(body===undefined?{}:{body:JSON.stringify(body)})});
 const x=await r.json();if(!r.ok||x.schema!==1||owner&&auth.currentUser?.uid!==uid)throw Error();return x;
}
function reset(){
 offer=null;$('activate').hidden=true;$('activate').reset();$('checkout').hidden=true;$('checkout').removeAttribute('href');
}
async function status(){
 reset();if(!auth.currentUser){$('account').hidden=true;$('login').hidden=!enabled;return;}
 $('login').hidden=true;$('account').hidden=false;$('plan').textContent='Membership status';$('state').textContent='Checking approval…';
 const x=await request('owner_status',{},true),m=x.membership;
 if(x.businessApproved!==true||x.state!=='approved'){$('state').textContent='Your business is not yet approved for activation.';return;}
 if(m?.collectionMode!=='agent_approval_first'||!['listing','plus'].includes(m.tier)||m.renewalCents!==(m.tier==='plus'?9900:5900)||!Number.isInteger(m.cycle)||m.cycle<0||typeof m.cancelled!=='boolean'){$('state').textContent='This registration does not have an agent-assisted membership offer.';return;}
 const cents=m.renewalCents,amount='R'+cents/100;
 $('plan').textContent=m.tier==='plus'?'Business Plus':'Business Listing';
 const receipt=Array.isArray(m.receipts)&&m.receipts.some(r=>r.cycle===0&&r.amountCents===cents&&/^TZM-[a-f0-9]{32}$/.test(r.reference)&&Number.isFinite(Date.parse(r.paidAt)));
 if(x.membershipActive===true&&m.cycle>0&&receipt){$('state').textContent='Payment confirmed. Your membership is active.';return;}
 if(m.cancelled){$('state').textContent='This membership has been cancelled. Contact Teyza support.';return;}
 if(m.cycle===0&&m.paymentState==='activation_required'){
  offer={cents,uid:auth.currentUser.uid};$('state').textContent=amount+' per month. Your business has been approved.';
  $('terms').textContent='I authorise '+amount+' now and '+amount+' monthly thereafter until cancelled. I understand that my membership activates only after payment confirmation.';
  $('activate').hidden=false;return;
 }
 if(m.cycle===0&&m.paymentState==='checkout'&&typeof m.checkoutUrl==='string'&&/^https:\/\/checkout\.paystack\.com\/[a-zA-Z0-9_-]{5,180}$/.test(m.checkoutUrl)){
  $('state').textContent='Your secure '+amount+' card payment is ready.';$('checkout').href=m.checkoutUrl;$('checkout').hidden=false;return;
 }
 $('state').textContent=['failed','review'].includes(m.paymentState)?'Payment needs review. Contact Teyza support before paying again.':'Payment not confirmed. Refresh to check the latest status.';
}
async function run(fn){
 if(busy||!enabled)return;busy=true;
 for(const b of document.querySelectorAll('button'))b.disabled=true;
 try{await fn();}catch{notice('Unable to confirm this request. Refresh or sign in again. Do not repeat a payment blindly.',true);}
 finally{busy=false;for(const b of document.querySelectorAll('button'))b.disabled=false;}
}
$('passwordForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget,p=f.elements.password.value,m=f.elements.mobile.value;f.reset();void run(async()=>{const r=await request('owner_password_login',{mobile:m,password:p});if(typeof r.customToken!=='string')throw Error();await signInWithCustomToken(auth,r.customToken);await status();});};
$('otpForm').onsubmit=e=>{e.preventDefault();const m=e.currentTarget.elements.mobile.value;void run(async()=>{const r=await request('owner_login_otp_start',{mobile:m});if(!/^[A-Za-z0-9_-]{43}$/.test(r.challenge))throw Error();challenge=r.challenge;$('codeForm').hidden=false;notice('If your number is registered, a code will arrive.');});};
$('codeForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget,code=f.elements.code.value;f.reset();void run(async()=>{if(!challenge)throw Error();const r=await request('owner_login_otp_confirm',{challenge,code});challenge=null;if(typeof r.customToken!=='string')throw Error();await signInWithCustomToken(auth,r.customToken);await status();});};
$('activate').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;if(!offer||offer.uid!==auth.currentUser?.uid||!f.elements.consent.checked)return;const billingEmail=f.elements.email.value,cents=offer.cents;void run(async()=>{const r=await request('owner_activate',{billingEmail,cents,termsVersion:'agent-activation-v1',consent:true},true);if(r.state!=='payment_pending'||r.cents!==cents)throw Error();notice('Activation requested. Refresh to check for the secure card payment link.');await status();});};
$('refresh').onclick=()=>void run(status);
$('signout').onclick=()=>void run(async()=>{await signOut(auth);challenge=null;$('codeForm').hidden=true;await status();notice('Signed out.');});
try{await ready;const r=await request('readiness');enabled=r.enabled===true&&r.ownerLoginEnabled===true;
 if(enabled){notice('Sign in to check your membership.');onAuthStateChanged(auth,()=>{if(!busy)void run(status);});}
 else notice('Phone membership activation is not available yet.',true);
}catch{notice('Membership activation is unavailable.',true);}
