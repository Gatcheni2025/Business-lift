// Standalone owner portal. No mobile checkout link, provider keys, raw card
// data, stored Firebase token, client-supplied UID or trusted redirect receipt.
import {initializeApp,getApps} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js';
import {getAuth,setPersistence,browserSessionPersistence,onAuthStateChanged,signInWithPopup,signOut,GoogleAuthProvider,FacebookAuthProvider,OAuthProvider} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
const API='https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaMobile',TERMS='enhanced-listing-card-verification-v1-20261203';
const config={apiKey:'AIzaSyC0dFsNcfwuYUbdCN6K2xrG3Ycx6tPvl_U',authDomain:'business-lift-3c19c.firebaseapp.com',projectId:'business-lift-3c19c',appId:'1:983479810697:web:bd021d86bbe6d787db2458'};
const el=id=>document.getElementById(id),notice=s=>el('status').textContent=s;
const auth=getAuth(getApps()[0]||initializeApp(config));let generation=0,busy=false,state=null;
const current=(u,g)=>auth.currentUser?.uid===u&&generation===g;
function render(){
 const user=auth.currentUser,matched=!!user&&state?.sellerUid===user.uid,valid=matched&&state.termsVersion===TERMS&&state.verificationCents===1000&&state.monthlyCents===9900&&state.currency==='ZAR';
 el('account').hidden=!matched;el('logout').hidden=!user;el('introPanel').hidden=!(matched&&(state.activePaidListing?.active||state.credit?.active));
 for(const id of ['google','apple','facebook'])el(id).disabled=busy||!!user;
 el('checkout').disabled=busy||!valid||state.checkoutAvailable!==true||!el('own').checked||!el('agree').checked;
 el('resume').hidden=!(valid&&state.canResumeCheckout===true);el('resume').disabled=busy||el('resume').hidden;
 el('refresh').disabled=busy||!matched;el('cancel').hidden=!(matched&&state.canCancel);el('cancel').disabled=busy||el('cancel').hidden;
 el('saveIntro').disabled=busy||el('introPanel').hidden;
 if(!matched)return;
 el('shop').textContent=state.shopName||'No matching registered business';
 el('state').textContent='Business approval: '+(state.approvalStatus||'Not available')+' · Payment status: '+(state.billing?.status||'Not enrolled');
 el('refund').textContent='R10 refund: '+(state.billing?.refundStatus||'Not requested');
 const date=state.billing?.paidThrough;el('paidThrough').textContent=Number.isSafeInteger(date)?'Verified paid access through '+new Date(date).toLocaleDateString('en-ZA',{timeZone:'Africa/Johannesburg'}):'No verified paid listing period';
 el('credit').textContent=state.credit?'Your invitation credit is separate from paid enrollment: '+state.credit.status+'. No payment is required for a valid voucher.':'';
}
async function request(action,data={}){
 const user=auth.currentUser,g=generation;if(!user)throw Error('Sign in first.');
 const token=await user.getIdToken(true);const res=await fetch(API,{method:'POST',cache:'no-store',credentials:'omit',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,data})});
 const value=await res.json().catch(()=>null);if(!current(user.uid,g))throw Error('Account changed.');
 if(!res.ok||value?.ok!==true)throw Error(value?.error||'Secure listing service unavailable. Do not repeat a payment.');
 return value;
}
async function work(fn){
 if(busy)return;const user=auth.currentUser?.uid,g=generation;busy=true;render();
 try{await fn(user,g);}catch(e){if(current(user,g))notice(e.message||'Request stopped. Review your original payment.');}
 finally{if(current(user,g)){busy=false;render();}}
}
async function load(action='enhanced_listing_status'){
 const result=await request(action);if(result.sellerUid!==auth.currentUser?.uid)throw Error('Account mismatch.');
 state=result;notice(state.checkoutAvailable?'Review the terms and confirm your business to start card verification.':state.billing?.reviewRequired?'Original payment requires support review. Do not repeat it.':state.credit?'Your invitation credit is separate and requires no payment.':'Only eligible explicitly enabled business accounts can start paid listing.');
 if(state.activePaidListing?.active||state.credit?.active){
  try{const summary=await request('seller_summary');el('intro').value=typeof summary.businessListingIntroduction==='string'?summary.businessListingIntroduction:'';}catch{}
 }
 render();
}
function checkedCheckout(v){
 try{const u=new URL(v);return u.origin==='https://checkout.paystack.com'&&!u.username&&!u.password&&/^\/[A-Za-z0-9_-]+$/.test(u.pathname)&&!u.search&&!u.hash;}catch{return false;}
}
async function checkout(resume){
 if(!resume&&el('checkout').disabled||resume&&el('resume').disabled)return;
 await work(async(uid,g)=>{
  const consent={accepted:el('own').checked&&el('agree').checked,termsVersion:TERMS,planId:'enhanced_listing_monthly',verificationCents:1000,monthlyCents:9900,currency:'ZAR',refundVerification:true,recurringAfterApproval:true,cancelFutureCharges:true};
  const r=await request('enhanced_listing_checkout',{checkoutChannel:'web',consent});
  if(!current(uid,g)||!checkedCheckout(r.checkoutUrl))throw Error('Unexpected checkout destination.');
  location.assign(r.checkoutUrl);
 });
}
try{
 await setPersistence(auth,browserSessionPersistence);
 onAuthStateChanged(auth,user=>{
  generation++;busy=false;state=null;el('own').checked=false;el('agree').checked=false;el('intro').value='';render();
  if(user){const returned=new URLSearchParams(location.search).get('payment')==='return';history.replaceState(null,'',location.pathname);void work(()=>load(returned?'enhanced_listing_refresh':'enhanced_listing_status'));}
  else notice('Sign in using the original verified business owner account.');
 });
 for(const [id,provider] of [['google',new GoogleAuthProvider()],['apple',new OAuthProvider('apple.com')],['facebook',new FacebookAuthProvider()]])el(id).onclick=async()=>{try{await signInWithPopup(auth,provider);}catch{notice('Sign-in did not complete. Use your original registered account.');}};
 el('logout').onclick=()=>signOut(auth);
 el('own').onchange=render;el('agree').onchange=render;
 el('checkout').onclick=()=>void checkout(false);el('resume').onclick=()=>void checkout(true);
 el('refresh').onclick=()=>void work(()=>load('enhanced_listing_refresh'));
 el('cancel').onclick=()=>{if(confirm('Cancel future R99 enhanced listing renewals? A payment already dispatched may still settle.'))void work(async()=>{await request('enhanced_listing_cancel');await load();notice('Future renewal requests cancelled. Check support if an in-flight payment settles.');});};
 el('saveIntro').onclick=()=>void work(async()=>{await request('seller_listing_intro_save',{introduction:el('intro').value});notice('Business introduction saved.');});
}catch{notice('Secure sign-in is unavailable. No payment initiated.');}
