import {auth,ready} from './business-growth-auth.mjs';
import {onAuthStateChanged,signInWithPopup,signOut,GoogleAuthProvider,OAuthProvider,FacebookAuthProvider} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
const $=id=>document.getElementById(id),q=new URLSearchParams(location.search);
const business=q.get('business')||'',service=q.get('service');
const valid=/^[a-f0-9-]{36}$/.test(business)&&['advertise','sell'].includes(service);
let generation=0,owner=null,drafts=null,busy=false,paymentReady=false,paymentEligible=false,payment=null,paymentBusy=false;
let locationBusy=false,locationState=null;
const notice=s=>{$('notice').textContent=s;};
function clear(){
 owner=null;drafts=null;busy=false;paymentReady=false;paymentEligible=false;payment=null;paymentBusy=false;$('paymentPanel').hidden=true;$('paymentLocationHelp').hidden=true;$('paymentConsent').checked=false;
 locationBusy=false;locationState=null;$('locationFollowup').hidden=true;$('locationCapture').hidden=true;$('locationConsent').checked=false;$('captureLocation').disabled=true;$('shopPinLink').value='';$('pinPreview').textContent='';$('savedShopAddress').textContent='';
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

async function locationApi(capture){
 const uid=auth.currentUser?.uid,g=generation;
 if(!uid||!valid||!owner)throw Error('Approved business required.');
 const token=await auth.currentUser.getIdToken(true);if(!current(uid,g))throw Error('Account changed.');
 const res=await fetch('/api/commerce/v1/location',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+token},
  body:JSON.stringify({business,capture}),redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20000)});
 if(!current(uid,g)||!res.ok)throw Error('Location could not be submitted. Check status or contact Teyza support.');
 const x=await res.json();
 if(!current(uid,g)||x.ok!==true||x.registrationId!==business||!['not_required','capture_required','pending_review','needs_correction'].includes(x.state))throw Error('Location verification unavailable.');
 return x;
}
// Only accept explicit marker coordinates. Never use a map camera center,
// resolve a shortened link, call a geocoder, or send the pasted URL to a server.
function parseShopPin(value){
 try{
  const url=new URL(String(value).trim());
  if(url.protocol!=='https:'||url.username||url.password||url.port)return null;
  let lat,lon;
  if(['www.openstreetmap.org','openstreetmap.org'].includes(url.hostname)){
   if(url.searchParams.getAll('mlat').length!==1||url.searchParams.getAll('mlon').length!==1)return null;
   lat=url.searchParams.get('mlat');lon=url.searchParams.get('mlon');
  }else if(['www.google.com','maps.google.com','www.google.co.za'].includes(url.hostname)&&/^\/maps(?:\/|$)/.test(url.pathname)){
   const keys=['q','query'].filter(k=>url.searchParams.has(k));
   if(keys.length!==1||url.searchParams.getAll(keys[0]).length!==1)return null;
   const pair=url.searchParams.get(keys[0]).split(',');
   if(pair.length!==2)return null;[lat,lon]=pair;
  }else return null;
  const numeric=v=>typeof v==='string'&&/^-?\d{1,3}(?:\.\d{1,12})?$/.test(v.trim());
  if(!numeric(lat)||!numeric(lon))return null;
  const latitude=Number(lat),longitude=Number(lon);
  if(latitude< -35||latitude> -22||longitude<16||longitude>34)return null;
  return {latitude,longitude};
 }catch{return null;}
}
function refreshPin(){
 const pin=parseShopPin($('shopPinLink').value);
 $('pinPreview').textContent=pin?'Map marker selected. Confirm this is your shop.':$('shopPinLink').value?'Use a full map link with a marker in South Africa, not a shortened link or map centre.':'';
 $('captureLocation').disabled=locationBusy||!pin||!$('locationConsent').checked||!['capture_required','pending_review','needs_correction'].includes(locationState);
}
function renderLocation(x){
 locationState=x.state;
 const capture=['capture_required','pending_review','needs_correction'].includes(x.state);
 $('locationFollowup').hidden=x.state==='not_required';
 $('locationCapture').hidden=!capture;
 $('locationFollowupStatus').textContent='Confirm the saved address and select your shop pin. No device GPS or new Admin location review.';
 refreshPin();
}
async function loadLocation(uid,g){
 if(owner?.mapPublicationPending!==true)return;
 $('locationFollowup').hidden=false;
 $('savedShopAddress').textContent=[owner.businessProfile.address,owner.businessProfile.area,owner.businessProfile.city,owner.businessProfile.province].filter(Boolean).join(', ');
 try{
  const x=await locationApi(null);
  if(current(uid,g))renderLocation(x);
 }catch(e){if(current(uid,g)){$('locationCapture').hidden=true;$('locationFollowupStatus').textContent=e.message;}}
}
async function requestLocation(){
 const pin=parseShopPin($('shopPinLink').value);
 if(locationBusy||!owner||!pin||!['capture_required','pending_review','needs_correction'].includes(locationState)||!$('locationConsent').checked)return;
 const uid=auth.currentUser?.uid,g=generation;
 locationBusy=true;refreshPin();
 $('locationFollowupStatus').textContent='Confirming your shop location...';
 try{
  const x=await locationApi({method:'owner_pin',...pin,publicationConsent:true,addressConfirmed:true});
  if(!current(uid,g))return;
  if(x.state!=='not_required')throw Error('The shop location could not be confirmed.');
  owner={...owner,mapPublicationPending:false};locationState=x.state;
  $('locationCapture').hidden=true;$('locationConsent').checked=false;
  $('locationFollowup').hidden=false;
  $('locationFollowupStatus').textContent='Shop location confirmed. Checkout eligibility is refreshing automatically. No new location approval is required.';
  await loadPayment(uid,g);
  if(!current(uid,g))return;
  // The existing server-side admission timer normally runs every minute.
  // Keep the live owner status authoritative; never start a payment automatically.
  if(service==='advertise'&&!paymentEligible&&typeof setTimeout==='function'){
   for(let i=0;i<15&&current(uid,g)&&!paymentEligible;i++){
    await new Promise(resolve=>setTimeout(resolve,5000));
    if(current(uid,g)&&!paymentBusy)await loadPayment(uid,g);
   }
  }
  if(current(uid,g))$('locationFollowupStatus').textContent=paymentEligible?'Location confirmed. You can proceed to checkout.':'Location confirmed. If checkout is not available, check status or contact support for account eligibility.';
 }catch(e){if(current(uid,g))$('locationFollowupStatus').textContent=e.message||'Location could not be confirmed.';}
 finally{if(current(uid,g)){locationBusy=false;refreshPin();}}
}
$('shopPinLink').addEventListener('input',()=>{$('locationConsent').checked=false;refreshPin();});
$('locationConsent').onchange=refreshPin;
$('captureLocation').onclick=()=>void requestLocation();
$('refreshLocation').onclick=()=>{if(auth.currentUser&&!paymentBusy){if(locationBusy&&locationState==='not_required')void loadPayment(auth.currentUser.uid,generation);else if(!locationBusy)void load(auth.currentUser);}};
const TERMS='teyza-selling-r99-monthly-v1',paymentUrl='/api/commerce/v1/payment';
const checkoutLink=value=>typeof value==='string'&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9/_-]+$/.test(value);
const validRef=value=>typeof value==='string'&&/^TZG-[a-f0-9]{32}$/.test(value);
async function paymentApi(action,data){
 const uid=auth.currentUser?.uid,g=generation;
 if(!uid||!valid||!paymentReady)throw Error('Secure checkout is not ready.');
 const token=await auth.currentUser.getIdToken(true);
 if(!current(uid,g))throw Error('Account changed.');
 const res=await fetch(paymentUrl,{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+token},
  body:JSON.stringify({action,business,data}),redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(30000)});
 if(!current(uid,g))throw Error('Account changed.');
 if(!res.ok)throw Error(res.status===409?'This business payment needs reconciliation, or the draft changed. Contact Teyza support before retrying.':'Secure checkout could not be verified.');
 const result=await res.json();
 if(!current(uid,g)||result.ok!==true||result.registrationId!==business)throw Error('Payment account could not be verified.');
 return result;
}
function savedOffer(){
 const d=drafts?.[service];
 if(!Number.isInteger(d?.revision)||d.revision<1)return null;
 if(service==='sell')return d.details?.interested===true?{revision:d.revision,amount:9900}:null;
 const x=d.details;
 if(x?.mode!=='once'||x.capped!==true||!Number.isInteger(x.blocks)||x.blocks<1||x.blocks>52||
 $('mode').value!=='once'||Number($('blocks').value)!==x.blocks||$('title').value.trim()!==x.title||$('message').value.trim()!==x.message)return null;
 return {revision:d.revision,amount:2900*x.blocks,blocks:x.blocks};
}
function renderPayment(){
 if(!paymentReady||!owner){$('paymentPanel').hidden=true;return;}
 $('paymentPanel').hidden=false;
 const offer=savedOffer(),active=owner.membershipActive===true;
 const canBuy=active&&offer!==null&&paymentEligible&&(service!=='advertise'||owner.mapPublicationPending!==true);
 const ongoing=service==='advertise'&&$('mode').value==='continuous';
 $('paymentLocationHelp').hidden=service!=='advertise'||owner.mapPublicationPending!==true;
 const outstanding=payment&&['initializing','pending','refund_review'].includes(payment.state);
 const existingSell=service==='sell'&&payment!==null;
 const canResume=payment?.state==='pending'&&checkoutLink(payment.authorizationUrl)&&active;
 $('paymentConsentText').textContent=service==='sell'?'I authorise R99 now and R99 monthly thereafter until I cancel. This is separate from my listing membership.':
  !offer?'Save a once-off campaign to confirm the final price.':'I authorise a once-off R'+(offer.amount/100).toFixed(2)+' payment for '+(offer.blocks*7)+' days of advertising, after campaign review.';
 $('paymentConsentRow').hidden=Boolean(existingSell||outstanding)||!canBuy;
 $('paymentStart').hidden=!(canResume||canBuy&&!outstanding&&!existingSell);
 $('paymentStart').textContent=canResume?'Resume Paystack checkout':offer&&service==='advertise'?'Pay R'+(offer.amount/100).toFixed(2)+' with Paystack':'Continue to Paystack';
 $('paymentStart').disabled=paymentBusy||busy||(!canResume&&!$('paymentConsent').checked);
 $('paymentVerify').hidden=!(payment&&validRef(payment.reference)&&(['initializing','pending'].includes(payment.state)||payment.renewalState==='setup_required'));
 $('paymentVerify').disabled=paymentBusy;
 $('paymentManage').hidden=!(service==='sell'&&payment?.manageAvailable===true);
 $('paymentManage').disabled=paymentBusy;
 if(!payment){$('paymentSummary').textContent=!active?'Listing membership is inactive; no new purchase can start.':service==='advertise'&&owner.mapPublicationPending===true?'Confirm your shop location above before paying.':ongoing?'Ongoing advertising is a saved preference only. Weekly automatic payment is not yet available. Choose once-off to pay for a fixed period.':!paymentEligible?'This business is not yet cleared for '+(service==='sell'?'selling checkout.':'advertising checkout.')+' Contact Teyza support.':canBuy?'Review the confirmed price and tick the consent box to continue to Paystack.':'Save your request before checkout.';return;}
 const total='R'+(payment.amountCents/100).toFixed(2);
 let summary=payment.state==='paid'?total+' payment verified.':payment.state==='refund_review'?'Payment requires manual review. Do not pay again.':payment.state==='initializing'?'Payment setup is being reconciled. Do not pay again.':total+' payment pending verification.';
 if(service==='sell'&&payment.state==='paid'){
  if(payment.renewalState==='scheduled'&&Number.isSafeInteger(payment.nextBillingAt))summary+=' Next billing date: '+new Date(payment.nextBillingAt).toLocaleDateString('en-ZA',{timeZone:'Africa/Johannesburg'})+'.';
  else if(['non_renewing','cancelled'].includes(payment.renewalState))summary+=' Automatic renewal is cancelled.';
  else summary+=' Recurring billing status: '+payment.renewalState.replaceAll('_',' ')+'.';
 }else if(service==='advertise'&&payment.state==='paid')summary+=' Campaign publication follows review.';
 $('paymentSummary').textContent=summary;
}
function acceptPayment(p){
 if(p===null){payment=null;renderPayment();return;}
 if(p?.registrationId!==business||p.service!==service||!validRef(p.reference)||p.currency!=='ZAR'||!Number.isInteger(p.amountCents)||p.amountCents<1||
  !['initializing','pending','paid','refund_review'].includes(p.state)||(p.state==='pending'&&!checkoutLink(p.authorizationUrl))||
  (service==='sell'&&(p.amountCents!==9900||typeof p.renewalState!=='string'))||
  (service==='advertise'&&(p.amountCents%2900!==0||p.amountCents>2900*52)))throw Error('Payment information could not be verified.');
 payment=p;renderPayment();
}
async function loadPayment(uid,g){
 try{
  const res=await fetch(paymentUrl+'/health',{headers:{Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(!res.ok||!current(uid,g))return;
  const h=await res.json();
  if(!current(uid,g)||h.schema!==1||h.ok!==true||h.provider!=='paystack'||h.checkoutReady!==true||
   h.sellingMonthlyCents!==9900||h.advertisingSevenDaysCents!==2900||h.termsVersion!==TERMS)return;
  paymentReady=true;
  const state=await paymentApi('payment_status',{service});
  if(!current(uid,g))return;
  paymentEligible=state[service==='sell'?'sellingCheckoutEligible':'advertisingCheckoutEligible']===true;
  acceptPayment(state.payment);
  const callback=q.get('reference')||q.get('trxref');
  if(callback&&callback===payment?.reference&&validRef(callback))await verifyPayment();
 }catch{if(current(uid,g)){paymentReady=false;$('paymentPanel').hidden=true;}}
}
async function startPayment(){
 if(!owner||!paymentReady||paymentBusy||busy)return;
 if(payment?.state==='pending'&&checkoutLink(payment.authorizationUrl)&&owner.membershipActive===true){location.assign(payment.authorizationUrl);return;}
 const offer=savedOffer();
 if(!paymentEligible||!$('paymentConsent').checked||!offer||owner.membershipActive!==true||(service==='advertise'&&owner.mapPublicationPending===true)||(service==='sell'&&payment)||
  (payment&&['initializing','pending','refund_review'].includes(payment.state)))return;
 const uid=auth.currentUser.uid,g=generation;
 paymentBusy=true;renderPayment();
 try{
  const data={service,revision:offer.revision,confirm:true};
  if(service==='sell')Object.assign(data,{recurringConsent:true,termsVersion:TERMS});
  const result=await paymentApi('payment_start',data);
  if(!current(uid,g))return;
  if(result.payment?.amountCents!==offer.amount)throw Error('The server price differs from the confirmed price. Do not pay; contact Teyza support.');
  acceptPayment(result.payment);
  if(payment.state==='pending'&&checkoutLink(payment.authorizationUrl))location.assign(payment.authorizationUrl);
 }catch(e){if(current(uid,g))notice(e.message);}
 finally{if(current(uid,g)){paymentBusy=false;$('paymentConsent').checked=false;renderPayment();}}
}
async function verifyPayment(){
 if(!payment||!paymentReady||paymentBusy)return;
 const uid=auth.currentUser.uid,g=generation,reference=payment.reference;
 paymentBusy=true;renderPayment();
 try{
  const r=await paymentApi('payment_verify',{service,reference});
  if(current(uid,g))acceptPayment(r.payment);
 }catch(e){if(current(uid,g))notice(e.message);}
 finally{if(current(uid,g)){paymentBusy=false;renderPayment();}}
}
async function managePayment(){
 if(!payment?.manageAvailable||!paymentReady||paymentBusy)return;
 const uid=auth.currentUser.uid,g=generation;
 paymentBusy=true;renderPayment();
 try{
  const result=await paymentApi('selling_manage',{reference:payment.reference});
  const uri=new URL(result.manageUrl);
  if(!current(uid,g)||uri.protocol!=='https:'||uri.hostname!=='paystack.com'||uri.username||uri.password||uri.port)throw Error('Subscription management link could not be verified.');
  location.assign(uri.toString());
 }catch(e){if(current(uid,g))notice(e.message);}
 finally{if(current(uid,g)){paymentBusy=false;renderPayment();}}
}
$('paymentConsent').onchange=renderPayment;$('paymentStart').onclick=()=>void startPayment();
$('paymentVerify').onclick=()=>void verifyPayment();$('paymentManage').onclick=()=>void managePayment();
for(const field of ['title','message','mode','blocks','capped'])$(field).addEventListener('input',()=>{$('paymentConsent').checked=false;renderPayment();});

function price(){
 const once=$('mode').value==='once';$('capRow').hidden=once;$('ongoingNotice').hidden=once;
 if(once)$('capped').checked=true;
 const capped=$('capped').checked;
 $('blocksRow').hidden=!capped;$('blocks').disabled=!capped;
 for(const days of [7,14,28,56])$('days'+days).disabled=!capped;
 const n=Number($('blocks').value),ok=Number.isInteger(n)&&n>=1&&n<=52;
 $('durationLabel').textContent=ok?(n*7)+' days · '+n+(n===1?' week':' weeks'):'Choose a duration';
 $('blocks').setAttribute?.('aria-valuetext',ok?(n*7)+' days':'Choose a duration');
 $('price').textContent=(!ok&&capped)?'Choose 1–52 seven-day blocks':once?'Total once-off: R'+(n*29).toFixed(2)+' for '+(n*7)+' days':capped?'Planned weekly price: R29.00 · maximum R'+(n*29).toFixed(2)+' over '+(n*7)+' days':'Planned weekly price: R29.00 every 7 days until cancelled';
 $('saveAd').textContent=once?'Save campaign and review payment':'Save ongoing campaign preference';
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
  if(status.state!=='approved'||status.businessApproved!==true||!status.businessProfile?.name)throw Error('Approved business required.');
  if(status.membershipActive!==true){owner=status;$('businessName').textContent=status.businessProfile.name;$('owner').hidden=false;notice('Listing membership is inactive. Existing selling subscription management remains available when the payment service is connected.');await loadPayment(user.uid,g);return;}
  const data=await api('owner-operations');
  if(!current(user.uid,g))return;
  if(data.checkoutReady!==false)throw Error('Unexpected checkout state.');
  owner=status;drafts=data;
  $('businessName').textContent=status.businessProfile.name;
  $('businessLocation').textContent=[status.businessProfile.area,status.businessProfile.city].filter(Boolean).join(', ');
  $('owner').hidden=false;$('workspace').hidden=false;
  $('adForm').hidden=service!=='advertise';$('selling').hidden=service!=='sell';
  if(service==='advertise')fill();
  notice('Your approved business account is verified. Saving a draft does not initiate payment.');
  await loadLocation(user.uid,g);
  await loadPayment(user.uid,g);
 }catch(e){if(current(user.uid,g))notice(e.message);}
}
async function save(details){
 if(!owner||!drafts||busy||paymentBusy)return;busy=true;renderPayment();
 const uid=auth.currentUser.uid,g=generation;
 $('saveAd').disabled=true;$('saveSell').disabled=true;
 try{
  const data=await api('owner-operations',{revision:drafts[service]?.revision||0,draft:{registrationId:business,service,details}});
  if(!current(uid,g))return;
  if(data.checkoutReady!==false||!data[service])throw Error('Draft could not be verified.');
  drafts=data;$('paymentConsent').checked=false;renderPayment();notice(service==='advertise'?(details.mode==='continuous'?'Ongoing campaign preference saved. No automatic debit has been authorised.':'Campaign saved. Review the exact price and confirm payment below when eligible.'):'Selling request saved. No new debit has been authorised.');
 }catch(e){if(current(uid,g))notice(e.message);}
 finally{if(current(uid,g)){busy=false;$('saveAd').disabled=false;$('saveSell').disabled=false;renderPayment();}}
}
$('heading').textContent=service==='advertise'?'Advertise your shop':'Sell on Teyza';
$('intro').textContent=service==='advertise'?'Prepare a local campaign. R29 per seven-day block.':'Review the R99 monthly selling plan.';
for(const [id,provider] of [['google',()=>new GoogleAuthProvider()],['apple',()=>new OAuthProvider('apple.com')],['facebook',()=>new FacebookAuthProvider()]]){
 $(id).onclick=async()=>{try{await signInWithPopup(auth,provider());}catch{notice('Sign-in did not complete. Use your original provider and try again.');}};
}
$('logout').onclick=()=>signOut(auth);
for(const id of ['mode','blocks','capped'])$(id).addEventListener('input',()=>{price();$('paymentConsent').checked=false;renderPayment();});
for(const days of [7,14,28,56])$('days'+days).onclick=()=>{if($('blocks').disabled)return;$('blocks').value=String(days/7);$('paymentConsent').checked=false;price();renderPayment();};
$('adForm').onsubmit=e=>{e.preventDefault();const mode=$('mode').value,capped=mode==='once'||$('capped').checked,blocks=Number($('blocks').value);if(!Number.isInteger(blocks)||blocks<1||blocks>52)return notice('Choose 1–52 seven-day blocks.');void save({title:$('title').value.trim(),message:$('message').value.trim(),mode,capped,blocks});};
$('saveSell').onclick=()=>void save({interested:true});
try{await ready;onAuthStateChanged(auth,user=>void load(user));}catch{notice('Secure sign-in is unavailable. Refresh to try again.');}
