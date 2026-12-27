import {action,readiness,nativeToken,normalisePhone,ownerInvite} from './agent-native-api.mjs';
import {mountGrowth} from './agent-growth.mjs';
let growth=null,growthRegistrationId=null;
const growthStyle=document.createElement('link');growthStyle.rel='stylesheet';growthStyle.href='/assets/agent-growth.css';document.head.append(growthStyle);
const $=id=>document.getElementById(id);
let token=null,enabled=false,registration=false,production=false,gps=null,invite=null,busy=false,epoch=0;
const notice=(t,error=false)=>{$('notice').textContent=t;$('notice').classList.toggle('error',error);};
const provinces=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape'];
for(const v of provinces){const o=document.createElement('option');o.value=v;o.textContent=v;$('province').append(o);}
function reset(){growth?.clear();growth=null;growthRegistrationId=null;gps=null;invite=null;$('registration').reset();$('gpsStatus').textContent='Location not captured';$('handOff').hidden=true;$('whatsapp').removeAttribute('href');$('caseRows').replaceChildren();$('workspace').hidden=true;$('cases').hidden=true;}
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
  const flags=await readiness();production=flags.enabled===true&&flags.ownerLoginEnabled===true&&flags.approvalEnabled===true&&flags.paymentMode==='agent_free_listing_optional_selling';
  registration=(production&&me.registrationAllowed===true)||(!production&&flags.pilotEnabled===true&&me.pilotAllowed===true);
  $('login').hidden=true;$('signout').hidden=false;
  if(registration){await list(ticket);$('workspace').hidden=false;$('cases').hidden=false;notice('Welcome, '+String(me.name||'agent')+'. '+(production?'Capture the business details and obtain the owner’s consent. Business registration is free.':'Your controlled test workspace is ready. The owner can upload verification images after OTP.'));}
  else notice('Your agent is verified. Business registration is not open for this account yet.');
  growth=mountGrowth({getToken:()=>token,isRegistrationAvailable:()=>registration,onRegister:rec=>{
   if(!registration||!token||rec.consent.signup!==true||rec.answers.teyzaStatus!=='new'||rec.case_id)return false;
   const f=$('registration'),a=rec.answers;
   if(f.elements.name.value&&!confirm('Replace current registration form details with this business assessment?'))return false;
   f.reset();gps=null;invite=null;$('gpsStatus').textContent='Location not captured';$('handOff').hidden=true;$('whatsapp').removeAttribute('href');
   f.elements.name.value=a.name;f.elements.category.value=a.category;f.elements.about.value=a.offer;f.elements.city.value=a.town;
   if(a.businessModel==='services')f.elements.role.value='service_provider';
   // Never check registration/OTP consent or reuse a phone without the owner confirming it.
   growthRegistrationId=rec.id;$('workspace').scrollIntoView({behavior:'smooth'});f.elements.name.focus({preventScroll:true});return true;
  }});
 }catch(e){try{await action('agent_logout',{},token);}catch{}signedOut();notice('Agent access could not be confirmed. Sign in again.',true);}
});};
$('signout').onclick=()=>run(async()=>{const t=token;signedOut();try{if(t)await action('agent_logout',{},t);}catch{}notice('Signed out.');});
$('gps').onclick=()=>run(async ticket=>{
 if(!registration)return;gps=null;const status=$('gpsStatus');status.textContent='Finding your current location…';
 try{
  if(!navigator.geolocation)throw Error('Location services are not supported by this browser. Use a mobile phone at the business.');
  const p=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,maximumAge:0,timeout:25000}));
  if(ticket!==epoch)return;
  const v={latitude:p.coords.latitude,longitude:p.coords.longitude,accuracyM:p.coords.accuracy,capturedAt:p.timestamp};
  if(![v.latitude,v.longitude,v.accuracyM,v.capturedAt].every(Number.isFinite)||v.accuracyM<=0||v.accuracyM>100||v.latitude< -35||v.latitude> -22||v.longitude<16||v.longitude>34)throw Error('Location is outside the supported area or is not accurate enough. Move outside or use a mobile phone at the premises.');
  gps=v;status.textContent='Captured · '+Math.round(gps.accuracyM)+' m accuracy';
 }catch(e){
  if(ticket!==epoch)return;
  const text=e?.code===1?'Location permission was denied. Allow Location in your browser site settings and try again.':e?.code===2?'Your device could not determine its location. Enable location services or use a mobile phone at the business.':e?.code===3?'Location capture timed out. Move outside at the business and try again.':e?.message||'Location capture failed.';
  status.textContent=text;throw Error(text);
 }
});
$('registration').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async ticket=>{
 if(!registration||!f.reportValidity())return;if(!gps||Date.now()-gps.capturedAt>300000)throw Error('Capture your current location again.');
 invite=null;$('handOff').hidden=true;$('whatsapp').removeAttribute('href');
 const d=Object.fromEntries(new FormData(f));const mobile=normalisePhone(d.ownerPhone);
 if(production&&d.legalType!=='individual')throw Error('Company registration requires additional documents. Use the existing company registration process.');
 const r=await request('create',{...d,ownerPhone:mobile,consent:d.consent==='on',whatsappConsent:d.whatsappConsent==='on',location:gps});
 if(ticket!==epoch)return;
 const assessmentId=growthRegistrationId;growthRegistrationId=null;
 if(assessmentId&&typeof r.id==='string'){try{await growth?.link(assessmentId,r.id);}catch{notice('Registration invitation created. Assessment linkage unavailable; check My registrations.',true);}}
 if(ticket!==epoch)return;
 invite=ownerInvite(r.ownerUrl);const wa=new URL('https://wa.me/'+mobile.slice(1));
 wa.searchParams.set('text','Your private Teyza business registration invitation: '+invite+' . Enter the OTP sent to your phone yourself. Do not share it with anyone.');
 $('whatsapp').href=wa.href;$('handOff').hidden=false;
 notice(r.invitationAccepted===true?'WhatsApp accepted the owner invitation. Ask the owner to open it on their phone and enter their own verification code.':r.otpChannel==='whatsapp_with_sms_fallback'?'Verification requested by WhatsApp with SMS fallback. Automatic invitation delivery was not confirmed; share the private link directly with the owner.':'SMS verification requested. Share the private invitation directly with the owner.');f.reset();gps=null;$('gpsStatus').textContent='Location not captured';await list(ticket);
});};
$('copy').onclick=()=>run(async()=>{if(!invite)return;await navigator.clipboard.writeText(invite);notice('Private invitation copied. Share only with the owner.');});
try{const r=await readiness();enabled=r.agentLoginEnabled===true;registration=r.pilotEnabled===true||r.enabled===true;}catch{}
signedOut();notice(enabled?'Sign in with your Admin-created email and password.':'Agent sign-in is not available yet. Contact Teyza Admin.',!enabled);

