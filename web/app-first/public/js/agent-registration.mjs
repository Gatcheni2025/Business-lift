import {auth,ready} from './work-auth.mjs';
import {normalisePhone} from './work-phone.mjs';
import {onAuthStateChanged,signOut,signInWithEmailAndPassword,sendPasswordResetEmail} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
const $=id=>document.getElementById(id),endpoint='/api/registration/v1/agent-assist/';
let enabled=false,gps=null,busy=false,epoch=0,invite=null;
const notice=(t,error=false)=>{$('notice').textContent=t;$('notice').classList.toggle('error',error);};
const provinces=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'];
for(const v of provinces){const o=document.createElement('option');o.value=v;o.textContent=v;$('province').append(o);}
async function request(action,body={}){
 const user=auth.currentUser,uid=user?.uid;if(!enabled||!uid)throw Error('Sign in to continue.');
 const token=await user.getIdToken();if(auth.currentUser?.uid!==uid)throw Error('Session changed.');
 const r=await fetch(endpoint+action,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(auth.currentUser?.uid!==uid)throw Error('Session changed.');
 const data=await r.json();if(!r.ok||data.schema!==1)throw Error(data.message||'Registration unavailable.');
 return data;
}
async function run(fn){if(busy||!enabled)return;busy=true;const ticket=epoch;const controls=[...document.querySelectorAll('button')].map(b=>[b,b.disabled]);controls.forEach(([b])=>b.disabled=true);try{await fn(ticket);}catch(e){if(ticket===epoch)notice(e.message||'Try again.',true);}finally{busy=false;controls.forEach(([b,d])=>{if(b.isConnected)b.disabled=d;});}}
function reset(){gps=null;invite=null;$('registration').reset();$('gpsStatus').textContent='Location not captured';$('handOff').hidden=true;$('caseRows').replaceChildren();$('workspace').hidden=true;$('cases').hidden=true;}
async function list(ticket){const r=await request('agent_list');if(ticket!==epoch)return;$('caseRows').replaceChildren();if(!Array.isArray(r.cases))throw Error('Registration status unavailable.');
 for(const x of r.cases){const div=document.createElement('div');div.className='case';const title=document.createElement('strong');title.textContent=String(x.name||'Business registration');const status=document.createElement('p');status.textContent='Status: '+String(x.state||'unknown').replaceAll('_',' ')+' · phone ending '+String(x.last4||'');div.append(title,status);$('caseRows').append(div);}
 if(!r.cases.length)$('caseRows').textContent='No registrations yet.';
}
$('agentLogin').onsubmit=e=>{e.preventDefault();run(async()=>{const email=$('agentEmail').value.trim(),password=$('agentPassword').value;$('agentPassword').value='';try{await signInWithEmailAndPassword(auth,email,password);}catch{throw Error('Sign-in failed. Use your Admin-created email account or reset your password.');}});};
$('resetPassword').onclick=()=>run(async()=>{const email=$('agentEmail').value.trim();if(!$('agentEmail').reportValidity())return;try{await sendPasswordResetEmail(auth,email);}catch{}notice('If an account exists, a password setup or reset email will be sent.');});
$('signout').onclick=()=>run(()=>signOut(auth));
$('gps').onclick=()=>run(async ticket=>{const p=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,maximumAge:0,timeout:25000}));if(ticket!==epoch)return;gps={latitude:p.coords.latitude,longitude:p.coords.longitude,accuracyM:p.coords.accuracy,capturedAt:p.timestamp};if(gps.accuracyM>100)throw Error('Location is not accurate enough. Move outside and try again.');$('gpsStatus').textContent='Captured · '+Math.round(gps.accuracyM)+' m accuracy';});
$('registration').onsubmit=e=>{e.preventDefault();run(async ticket=>{const f=e.currentTarget||$('registration');if(!f.reportValidity())return;if(!gps||Date.now()-gps.capturedAt>300000)throw Error('Capture your current location again.');
 const d=Object.fromEntries(new FormData(f));const mobile=normalisePhone(d.ownerPhone);
 const r=await request('create',{...d,ownerPhone:mobile,consent:d.consent==='on',location:gps});
 if(ticket!==epoch)return;
 const u=new URL(r.ownerUrl);if(u.origin!=='https://teyza.co.za'||u.pathname!=='/agent-registration-owner.html'||!/^#[A-Za-z0-9_-]{43}$/.test(u.hash))throw Error('Private invitation unavailable.');
 invite=u.href;const wa=new URL('https://wa.me/'+mobile.slice(1));wa.searchParams.set('text','Your Teyza business registration invitation: '+invite+' . Enter the OTP sent to your phone yourself. Do not share it with anyone.');$('whatsapp').href=wa.href;$('handOff').hidden=false;
 notice('The OTP was sent to the owner. Share the private invitation now.');f.reset();gps=null;$('gpsStatus').textContent='Location not captured';await list(ticket);
 });};
$('copy').onclick=()=>run(async()=>{if(!invite)return;await navigator.clipboard.writeText(invite);notice('Private invitation copied. Share only with the owner.');});
try{await ready;const r=await fetch(endpoint+'readiness',{cache:'no-store',redirect:'error'});const x=await r.json();enabled=r.ok&&x.schema===1&&x.enabled===true;}catch{}
if(!enabled)notice('Agent registration is not enabled. Contact Teyza Admin.',true);
else onAuthStateChanged(auth,async user=>{const ticket=++epoch;reset();$('agentPassword').value='';$('login').hidden=!!user;$('signout').hidden=!user;if(!user){notice('Sign in with your Admin-created email and password.');return;}try{await list(ticket);if(ticket!==epoch)return;$('workspace').hidden=false;$('cases').hidden=false;notice('Your approved field agent account is ready.');}catch(e){if(ticket===epoch)notice('Agent access could not be confirmed. Contact Admin.',true);}});
