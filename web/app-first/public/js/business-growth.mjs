import {auth,ready} from './business-growth-auth.mjs';
import {onAuthStateChanged,signInWithPopup,signOut,GoogleAuthProvider,OAuthProvider,FacebookAuthProvider} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
const $=id=>document.getElementById(id),q=new URLSearchParams(location.search);
const business=q.get('business')||'',service=q.get('service');
const valid=/^[a-f0-9-]{36}$/.test(business)&&['advertise','sell'].includes(service);
let generation=0,owner=null,drafts=null,busy=false;
const notice=s=>{$('notice').textContent=s;};
function clear(){
 owner=null;drafts=null;busy=false;
 $('owner').hidden=true;$('workspace').hidden=true;$('adForm').hidden=true;$('selling').hidden=true;
 $('title').value='';$('message').value='';$('businessName').textContent='';$('businessLocation').textContent='';
}
function current(uid,g){return auth.currentUser?.uid===uid&&generation===g;}
async function api(route,body){
 const user=auth.currentUser,uid=user?.uid,g=generation;
 if(!uid||!valid)throw Error('Use the link from your approved business account.');
 const token=await user.getIdToken(true);if(!current(uid,g))throw Error('Account changed.');
 const headers={Accept:'application/json',Authorization:'Bearer '+token};
 if(route==='owner-operations')headers['X-Teyza-Growth-Version']='1';
 if(body)headers['Content-Type']='application/json';
 const res=await fetch('/api/registration/v1/public-evidence/'+route,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000)});
 if(!current(uid,g))throw Error('Account changed.');
 if(!res.ok)throw Error(res.status===409?'Your draft changed elsewhere. Refresh this page.':'Business access could not be verified. Sign in with your original business account.');
 const x=await res.json();if(!current(uid,g)||x.schema!==1||x.registrationId!==business)throw Error('This business does not belong to the signed-in account.');
 return x;
}
function price(){
 const once=$('mode').value==='once';$('capRow').hidden=once;
 if(once)$('capped').checked=true;
 $('blocksRow').hidden=!$('capped').checked;$('blocks').disabled=!$('capped').checked;
 const n=Number($('blocks').value),ok=Number.isInteger(n)&&n>=1&&n<=52;
 $('price').textContent=!ok?'Choose 1–52 seven-day blocks':once?'Estimated R'+(n*29)+'.00 for '+(n*7)+' days':$('capped').checked?'R29 every 7 days · maximum R'+(n*29)+'.00':'R29 every 7 days until cancelled';
}
function fill(){
 const d=drafts.advertise?.details;
 $('title').value=d?.title||'';$('message').value=d?.message||'';
 $('mode').value=d?.mode||(q.get('mode')==='continuous'?'continuous':'once');
 $('capped').checked=d?.capped??q.get('capped')!=='false';
 const n=d?.blocks??Number(q.get('blocks'));$('blocks').value=Number.isInteger(n)&&n>=1&&n<=52?n:1;
 price();
}
async function load(user){
 const g=++generation;clear();$('login').hidden=!!user;
 if(!valid){notice('Open Advertise your shop or Sell now in the Teyza app.');return;}
 if(!user){notice('Sign in using the original verified business account.');return;}
 try{
  const status=await api('final-status');
  if(!current(user.uid,g))return;
  if(status.state!=='approved'||status.businessApproved!==true||status.membershipActive!==true||!status.businessProfile?.name)throw Error('Approved listing membership required.');
  const data=await api('owner-operations');
  if(!current(user.uid,g))return;
  if(data.checkoutReady!==false)throw Error('Unexpected checkout state.');
  owner=status;drafts=data;
  $('businessName').textContent=status.businessProfile.name;
  $('businessLocation').textContent=[status.businessProfile.area,status.businessProfile.city].filter(Boolean).join(', ');
  $('owner').hidden=false;$('workspace').hidden=false;
  $('adForm').hidden=service!=='advertise';$('selling').hidden=service!=='sell';
  if(service==='advertise')fill();
  notice('Your approved business account is verified. Save your draft without payment.');
 }catch(e){if(current(user.uid,g))notice(e.message);}
}
async function save(details){
 if(!owner||busy)return;busy=true;
 const uid=auth.currentUser.uid,g=generation;
 $('saveAd').disabled=true;$('saveSell').disabled=true;
 try{
  const data=await api('owner-operations',{revision:drafts[service]?.revision||0,draft:{registrationId:business,service,details}});
  if(!current(uid,g))return;
  if(data.checkoutReady!==false||!data[service])throw Error('Draft could not be verified.');
  drafts=data;notice(service==='advertise'?'Advertisement draft saved to your verified business. No charge or publication has started.':'Selling interest saved. No subscription or payment has been activated.');
 }catch(e){if(current(uid,g))notice(e.message);}
 finally{if(current(uid,g)){busy=false;$('saveAd').disabled=false;$('saveSell').disabled=false;}}
}
$('heading').textContent=service==='advertise'?'Advertise your shop':'Sell on Teyza';
$('intro').textContent=service==='advertise'?'Prepare a local campaign. R29 per seven-day block.':'Review the R99 monthly selling plan.';
for(const [id,provider] of [['google',()=>new GoogleAuthProvider()],['apple',()=>new OAuthProvider('apple.com')],['facebook',()=>new FacebookAuthProvider()]]){
 $(id).onclick=async()=>{try{await signInWithPopup(auth,provider());}catch{notice('Sign-in did not complete. Use your original provider and try again.');}};
}
$('logout').onclick=()=>signOut(auth);
for(const id of ['mode','blocks','capped'])$(id).addEventListener('input',price);
$('adForm').onsubmit=e=>{e.preventDefault();const mode=$('mode').value,capped=mode==='once'||$('capped').checked,blocks=Number($('blocks').value);if(!Number.isInteger(blocks)||blocks<1||blocks>52)return notice('Choose 1–52 seven-day blocks.');void save({title:$('title').value.trim(),message:$('message').value.trim(),mode,capped,blocks});};
$('saveSell').onclick=()=>void save({interested:true});
try{await ready;onAuthStateChanged(auth,user=>void load(user));}catch{notice('Secure sign-in is unavailable. Refresh to try again.');}
