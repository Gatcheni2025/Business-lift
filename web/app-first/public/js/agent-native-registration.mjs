import {action,readiness,nativeToken,normalisePhone,ownerInvite} from './agent-native-api.mjs';
const $=id=>document.getElementById(id);
let token=null,enabled=false,registration=false,gps=null,invite=null,busy=false,epoch=0;
const notice=(t,error=false)=>{$('notice').textContent=t;$('notice').classList.toggle('error',error);};
const provinces=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape'];
for(const v of provinces){const o=document.createElement('option');o.value=v;o.textContent=v;$('province').append(o);}
const remote=document.createElement('input');
remote.type='checkbox';
const mode=document.createElement('label');
mode.className='check';
mode.append(remote,' Register remotely by phone. The owner will confirm the address. No agent GPS is used.');
$('gps').before(mode);
function resetLocation(){
 gps=null;
 $('gps').hidden=remote.checked;
 $('gpsStatus').textContent=remote.checked?'Remote · address requires verification':'Location not captured';
}
remote.onchange=resetLocation;
$('registration').addEventListener('reset',()=>queueMicrotask(resetLocation));
function reset(){gps=null;invite=null;$('registration').reset();$('gpsStatus').textContent='Location not captured';$('handOff').hidden=true;$('whatsapp').removeAttribute('href');$('caseRows').replaceChildren();$('workspace').hidden=true;$('cases').hidden=true;}
function signedOut(){epoch++;token=null;reset();$('login').hidden=!enabled;$('signout').hidden=true;$('agentPassword').value='';}
async function request(name,body={}){
 if(!nativeToken(token))throw Error('Sign in to continue.');
 const b=token;const r=await action(name,body,b);if(token!==b)throw Error('Session changed.');return r;
}
async function run(fn){
 if(busy||!enabled)return;busy=true;const ticket=epoch;
 const controls=[...document.querySelectorAll('button')].map(b=>[b,b.disabled]);controls.forEach(([b])=>b.disabled=true);
 try{await fn(ticket);}catch(e){if(ticket===epoch){if(e.status===401&&token){signedOut();notice('Session expired. Sign in again.',true);}else notice(e.message||'Try again.',true);}}
 finally{busy=false;controls.forEach(([b,d])=>{if(b.isConnected)b.disabled=d;});}
}
async function list(ticket){
 const r=await request('agent_list');if(ticket!==epoch)return;$('caseRows').replaceChildren();if(!Array.isArray(r.cases))throw Error('Registration status unavailable.');
 for(const x of r.cases){const div=document.createElement('div');div.className='case';const title=document.createElement('strong');title.textContent=String(x.name||'Business registration');const status=document.createElement('p');status.textContent='Status: '+String(x.state||'unknown').replaceAll('_',' ')+' · phone ending '+String(x.last4||'');div.append(title,status);$('caseRows').append(div);}
 if(!r.cases.length)$('caseRows').textContent='No registrations yet.';
}
$('agentLogin').onsubmit=e=>{e.preventDefault();run(async ticket=>{
 const email=$('agentEmail').value.trim(),password=$('agentPassword').value;$('agentPassword').value='';
 const x=await action('agent_login',{email,password});if(!nativeToken(x.sessionToken))throw Error('Sign-in unavailable.');
 if(ticket!==epoch)return;token=x.sessionToken;
 try{
  const me=await request('agent_me');if(me.state!=='approved')throw Error('Agent access could not be confirmed.');
  const flags=await readiness();registration=flags.enabled===true;
  $('login').hidden=true;$('signout').hidden=false;
  if(registration){await list(ticket);$('workspace').hidden=false;$('cases').hidden=false;notice('Welcome, '+String(me.name||'agent')+'. Your field workspace is ready.');}
  else notice('Your agent account is verified. Business registration is not open yet.');
 }catch(e){try{await action('agent_logout',{},token);}catch{}signedOut();notice('Agent access could not be confirmed. Sign in again.',true);}
});};
$('signout').onclick=()=>run(async()=>{const t=token;signedOut();try{if(t)await action('agent_logout',{},t);}catch{}notice('Signed out.');});
$('gps').onclick=()=>run(async ticket=>{if(!registration)return;const p=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,maximumAge:0,timeout:25000}));if(ticket!==epoch)return;gps={latitude:p.coords.latitude,longitude:p.coords.longitude,accuracyM:p.coords.accuracy,capturedAt:p.timestamp};if(gps.accuracyM>100){gps=null;throw Error('Location is not accurate enough. Move outside and try again.');}$('gpsStatus').textContent='Captured · '+Math.round(gps.accuracyM)+' m accuracy';});
$('registration').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async ticket=>{
 if(!registration||!f.reportValidity())return;if(!remote.checked&&(!gps||Date.now()-gps.capturedAt>300000))throw Error('Capture your current location again.');
 invite=null;$('handOff').hidden=true;$('whatsapp').removeAttribute('href');
 const d=Object.fromEntries(new FormData(f));const mobile=normalisePhone(d.ownerPhone);
 if(d.legalType==='company')throw Error('Company evidence requires the dedicated company registration process.');
 const r=await request('create',{...d,ownerPhone:mobile,consent:d.consent==='on',location:remote.checked?{source:"remote"}:gps});
 if(ticket!==epoch)return;
 if(r.otpChannel==='sms'&&r.invitationAccepted===true){
  notice('SMS invitation requested. Ask the owner to open the link and enter their own code. Never ask for the code.');
  f.reset();await list(ticket);return;
 }
 invite=ownerInvite(r.ownerUrl);const wa=new URL('https://wa.me/'+mobile.slice(1));
 wa.searchParams.set('text','Your private Teyza business registration invitation: '+invite+' . Enter the OTP sent to your phone yourself. Do not share it with anyone.');
 $('whatsapp').href=wa.href;$('handOff').hidden=false;
 notice('The OTP was sent to the owner. Share the private invitation directly with them.');f.reset();gps=null;$('gpsStatus').textContent='Location not captured';await list(ticket);
});};
$('copy').onclick=()=>run(async()=>{if(!invite)return;await navigator.clipboard.writeText(invite);notice('Private invitation copied. Share only with the owner.');});
try{const r=await readiness();enabled=r.agentLoginEnabled===true;registration=r.enabled===true;}catch{}
signedOut();notice(enabled?'Sign in with your Admin-created email and password.':'Agent sign-in is not available yet. Contact Teyza Admin.',!enabled);
