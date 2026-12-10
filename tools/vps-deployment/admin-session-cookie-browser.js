// The browser keeps a non-secret session binding only. The actual credential
// is the Secure HttpOnly cookie, inaccessible to JavaScript.
let teyzaRestoring=false,teyzaSessionSeq=-1,teyzaTimingRequest=null;
const teyzaRestoreBlock='teyza-admin-explicit-logout-v1',teyzaRestoreKey='teyza-admin-session-binding-v1';
function teyzaRememberBinding(key){try{sessionStorage.setItem(teyzaRestoreKey,key);}catch{}}
function teyzaPreviousBinding(){try{const k=sessionStorage.getItem(teyzaRestoreKey);return /^[a-f0-9]{64}$/.test(k||'')?k:null;}catch{return null;}}
function teyzaBlockRestore(block){
 try{if(block)sessionStorage.setItem(teyzaRestoreBlock,'1');else sessionStorage.removeItem(teyzaRestoreBlock);}catch{}
}
function teyzaRestoreBlocked(){try{return sessionStorage.getItem(teyzaRestoreBlock)==='1';}catch{return false;}}
function teyzaValidSession(r){
 return typeof r?.sessionKey==='string'&&/^[a-f0-9]{64}$/.test(r.sessionKey)&&
  typeof r.identity?.accountId==='string'&&['admin','nbc','support'].includes(r.identity.role)&&r.identity.idleMs===600000&&
  Number.isSafeInteger(r.remainingMs)&&r.remainingMs>0&&r.remainingMs<=r.identity.idleMs&&
  Number.isSafeInteger(r.activitySeq)&&r.activitySeq>=0;
}
function teyzaApplySessionTiming(r,started){
 if(!teyzaValidSession(r)||r.sessionKey!==token||r.identity.accountId!==identity?.accountId||r.identity.role!==identity?.role||r.identity.scope!==identity?.scope||r.identity.province!==identity?.province)return false;
 const next=started+r.remainingMs;
 if(r.activitySeq<teyzaSessionSeq)return true; // Out-of-order read.
 activityId=Math.max(activityId,r.activitySeq);
 if(r.activitySeq>teyzaSessionSeq)deadline=next;
 else if(deadline<=Date.now()&&next>Date.now())deadline=next; // Correct local clock/network skew from authoritative remaining time.
 else deadline=Math.min(deadline,next); // A read never renews the server's activity.
 teyzaSessionSeq=r.activitySeq;
 return true;
}
function teyzaActivateSession(r,started){
 if(!teyzaValidSession(r)||started+r.remainingMs<=Date.now())throw Error('Session expired. Sign in again.');
 token=r.sessionKey;identity=r.identity;resetAdminIdleActivity();
 deadline=started+r.remainingMs;activityId=r.activitySeq;teyzaSessionSeq=r.activitySeq;
 teyzaRememberBinding(token);teyzaBlockRestore(false);
 $('password').value='';$('login').hidden=true;$('workspace').hidden=false;buildNav();syncAdminIdleControls();
}
async function teyzaRestoreSession(){
 if(token||teyzaRestoring||teyzaRestoreBlocked())return;
 const g=++generation,started=Date.now(),b=$('login-form').querySelector('[type=submit]');
 teyzaRestoring=true;if(b)b.disabled=true;$('login-status').textContent='Restoring session…';
 try{
  // A session check reads the server's remaining idle/absolute lifetime.
  // It never sends an activity event.
  const r=await api('session',undefined,teyzaPreviousBinding());
  if(g!==generation||token)return;
  teyzaActivateSession(r,started);$('login-status').textContent='';
 }catch(e){
  if(g===generation){if(token)reset('Session unavailable. Sign in again.');else $('login-status').textContent=e.status===401?'':e.message||'Session unavailable. Sign in again.';}
 }finally{teyzaRestoring=false;if(b)b.disabled=false;}
}
async function teyzaRefreshSessionTiming(){
 if(!token)return;
 const g=generation,t=token,started=Date.now();
 if(teyzaTimingRequest?.g===g&&teyzaTimingRequest?.t===t)return;
 const request={g,t};teyzaTimingRequest=request;
 try{
  const r=await api('session',undefined,t);
  if(g!==generation||token!==t)return;
  if(!teyzaApplySessionTiming(r,started))reset('Session changed. Sign in again.');
 }catch(e){
  if(g===generation&&token===t){
   if(Date.now()>=deadline)reset('Session expired. Sign in again.');
   else handleError(e,'workspace-status');
  }
 }finally{if(teyzaTimingRequest===request)teyzaTimingRequest=null;}
}
