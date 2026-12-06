import {createPilotApi} from './registration-identity-pilot-model.mjs?v=2';
const el=id=>document.getElementById(id);
const gate=el('pilot-gate'),signin=el('pilot-signin'),intent=el('pilot-intent'),exit=el('pilot-exit'),notice=el('pilot-notice');
let firebase=null,busy=false;
const api=createPilotApi({session:()=>firebase?.auth.currentUser});
function message(text,error=false){notice.textContent=text;notice.dataset.error=String(error);}
async function run(action){
 if(busy)return;busy=true;
 const controls=[...document.querySelectorAll('button,input,select')];
 controls.forEach(x=>x.disabled=true);
 try{await action();}
 catch(e){message('The private sign-in or submission could not be completed. Please try again or contact your Teyza administrator.',true);}
 finally{busy=false;controls.forEach(x=>x.disabled=false);}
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
 firebase=await import('./registration-pilot-firebase.mjs');await firebase.ready;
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
 intent.hidden=true;signin.hidden=true;api.clear();
 message(result.status==='pending_identity_review'?'Your identity request has been recorded on the VPS and is waiting for independent Admin review. No business account, approval or payment has been created.':'Your linked identity was found on the VPS. Business registration and eligibility are not yet activated.');
 try{await firebase.signOut(firebase.auth);}catch{/* Intake succeeded; keep exit available. */}
});});
exit.addEventListener('click',()=>void run(async()=>{
 api.clear();if(firebase)await firebase.signOut(firebase.auth);
 signin.hidden=true;intent.hidden=true;exit.hidden=true;gate.hidden=false;
 el('pilot-consent').checked=false;el('pilot-intent-choice').value='';
 message('Signed out. The private pilot code is required again.');
}));
