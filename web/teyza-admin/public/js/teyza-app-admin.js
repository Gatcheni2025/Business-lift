import {createOperations} from '/js/teyza-operations.js?v=20261204-open-directory-v4';
import {auth} from '/js/teyza-app-admin-firebase.mjs?v=R323';
import {createApi,ReviewState,filteredRows,photoBlob} from '/js/teyza-app-admin-model.mjs?v=20261127-idle-area';
import {onAuthStateChanged,signInWithEmailAndPassword,sendEmailVerification,signOut,setPersistence,browserSessionPersistence}
  from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';

const $=id=>document.getElementById(id),state=new ReviewState();
const IDLE_MS=300000,STORAGE_KEY='teyza-admin-idle-v1';
let sessionToken=null,lastActivity=0,lastTouch=0,lastSentActivity=0,touching=false,closing=false,loginPending=false;
let acquisitionPaused=false,visibilityEpoch=0;
// Admin is a normal browser workspace. Never offer or initiate PWA installation.
window.addEventListener('beforeinstallprompt',event=>event.preventDefault());
function pauseAcquisitionUi(paused){
 acquisitionPaused=paused;document.documentElement.classList.toggle('acq-session-paused',paused);
 $('workspace').inert=paused;
 for(const dialog of document.querySelectorAll('.acq-dialog'))dialog.inert=paused;
}
const rawApi=createApi({user:()=>auth.currentUser,adminSession:()=>sessionToken||undefined});
const idleExpired=()=>!lastActivity||Date.now()<lastActivity||Date.now()-lastActivity>=IDLE_MS;
const api=async(action,data)=>{
  if(!authorised||!sessionToken||idleExpired()){void logout('You were signed out after five minutes of inactivity. Sign in again.');throw Object.assign(Error('Session changed.'),{stale:true});}
  const token=sessionToken,result=await rawApi(action,data);
  if(token!==sessionToken||!authorised)throw Object.assign(Error('Session changed.'),{stale:true});
  return result;
};
let queueLoaded=false;
const operations=createOperations({api,onError:failed,getReviewSummary:()=>({loaded:queueLoaded,count:state.rows.length,hasMore:Boolean(state.next)})});
let activeUser=null,busy=false,objectUrl=null,authorised=false,acquisitionOnly=false;
const controls=['refreshQueue','loadMore','viewIdentity','viewSelfie','approveSeller','rejectSeller','requestPhoto','requestCompliance'];
function notice(message,kind=''){ $('notice').textContent=message;$('notice').className='notice '+kind;$('notice').hidden=false; }
function set(id,value){$(id).textContent=value||'Not supplied';}
function clearPhoto(){
  $('photoDialog').close();$('largePhoto').removeAttribute('src');
  $('evidenceImage').onload=null;$('evidenceImage').onerror=null;
  $('evidenceImage').hidden=true;$('evidenceImage').removeAttribute('src');
  if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;
  $('imageHint').hidden=false;$('imageHint').textContent='Choose a document or selfie above.';
  $('identityDetails').replaceChildren();$('identityDetails').hidden=true;
}
function clearViews(){state.views.clear();clearPhoto();$('reviewConfirmed').checked=false;$('claimConfirmed').checked=false;$('locationConfirmed').checked=false;updateControls();}
function resetDetails(){clearPhoto();$('sellerDetail').hidden=true;$('emptyDetail').hidden=false;$('reviewConfirmed').checked=false;$('claimConfirmed').checked=false;$('claimReview').hidden=true;$('ownerGpsReview').hidden=true;$('locationConfirmed').checked=false;$('reason').value='';}
function savedSession(user){
  try{const row=JSON.parse(sessionStorage.getItem(STORAGE_KEY)||'null');
    return row?.uid===user.uid&&/^[a-f0-9]{64}$/.test(row.token)&&Number.isFinite(row.lastActivity)?row:null;
  }catch{return null;}
}
function persistSession(){
  try{if(sessionToken&&activeUser)sessionStorage.setItem(STORAGE_KEY,JSON.stringify({uid:activeUser.uid,token:sessionToken,lastActivity}));else sessionStorage.removeItem(STORAGE_KEY);}catch{}
}
function clearWorkspace(){
  visibilityEpoch++;pauseAcquisitionUi(false);operations.clear();acquisitionOnly=false;state.clear();queueLoaded=false;busy=false;authorised=false;resetDetails();$('sellerList').replaceChildren();
  $('sectionSearch').value='';$('search').value='';for(const id of ['sellerTitle','sellerCategory','submittedAt','sellerEmail','sellerPhone','sellerAddress','sellerCompany','sellerVoucher','sellerStatus','complianceFollowup'])set(id,'—');$('claimMapLink').removeAttribute('href');$('complianceList').replaceChildren();$('sellerComplianceSummary').replaceChildren();filterSections();$('workspace').hidden=true;$('loginPanel').hidden=false;
  $('email').readOnly=false;$('password').value='';$('signOut').hidden=true;
  set('accountEmail','Secure seller review');set('loginTitle','Welcome back');set('loginHint','Use your authorised administrator email and password.');
}
async function logout(message='',kind='warning'){
  if(closing)return;closing=true;
  const revoke=sessionToken&&auth.currentUser?rawApi('admin_session_end').then(r=>r.signedOut===true,()=>false):Promise.resolve(true);
  sessionToken=null;lastActivity=lastTouch=lastSentActivity=0;touching=false;persistSession();activeUser=null;clearWorkspace();window.scrollTo(0,0);
  if(message)notice(message,kind);
  // Clear local data immediately. Bound the wait for remote invalidation; if
  // offline, do not misrepresent server termination as confirmed.
  let timer;
  try{
    const ended=await Promise.race([revoke,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),5000);})]);
    if(!ended)notice('Private data cleared. Server logout could not be confirmed; the idle session will expire.','warning');
    await signOut(auth);
  }catch{notice('Your private workspace was cleared. Firebase sign-out could not be confirmed; close this tab before continuing.','error');}
  finally{clearTimeout(timer);closing=false;}
}
function failed(error){
  if(error.stale)return;
  if(error.status===401){void logout(error.message);return;}
  if(error.status===403){void logout(error.message+' Administrator access must be assigned by the Teyza project owner.','error');return;}
  notice(error.message||'The request could not be completed. Please try again.','error');
}
function activity(event){
  if(!event.isTrusted||document.hidden||!authorised||acquisitionPaused)return;
  if(idleExpired()){void logout('You were signed out after five minutes of inactivity. Sign in again.');return;}
  lastActivity=Date.now();persistSession();flushActivity();
}
function flushActivity(){
  if(!authorised||document.hidden||acquisitionPaused||touching||idleExpired()||lastActivity<=lastSentActivity)return;
  const now=Date.now(),token=sessionToken,reported=lastActivity;
  if(now-lastTouch<30000||now-reported>60000)return;
  lastTouch=now;touching=true;
  void rawApi('admin_session_touch',{activityLagMs:now-reported,activityId:reported}).then(()=>{if(token===sessionToken)lastSentActivity=reported;}).catch(error=>{if(token===sessionToken&&(error.status===401||error.status===403))failed(error);}).finally(()=>{if(token===sessionToken)touching=false;});
}
const complianceLabels={
  identity:'Current ID, passport or company registration',
  selfie:'Current owner selfie',
  email:'Verified Firebase email for this seller',
  phone:'SMS verification of the registered mobile number',
  shop_front:'Current photo of the physical shop front',
  onboarding:'Completed seller registration and setup',
  shop_location:'Saved, accurate map pin matching the shop address'
};
function missingItems(row){
  if(!row)return [];
  // Older admin/backend revisions sometimes return only the explicit phone
  // flags, not an up-to-date missingCompliance array. Derive safe blockers
  // from both signals so a disabled button never has an unexplained reason.
  const missing=new Set(Array.isArray(row.missingCompliance)?row.missingCompliance.filter(x=>Object.hasOwn(complianceLabels,x)):[]);
  if(!row.evidenceId)missing.add('identity');
  if(row.expired)missing.add('selfie');
  if(row.phoneVerificationRequired===true&&row.phoneVerified!==true)missing.add('phone');
  return [...missing];
}
function correctionMessage(row){
  const missing=missingItems(row);
  if(!missing.length)return 'Please correct the outstanding seller registration details and resubmit for review.';
  return 'Please complete the following in the Teyza seller account: '+missing.map(x=>complianceLabels[x]).join('; ')+'. Return to seller verification after completing them.';
}
function drawCompliance(){
  const s=state.selected,root=$('complianceList');root.replaceChildren();
  const headline=$('sellerComplianceSummary');headline.replaceChildren();
  if(!s)return;
  const missing=missingItems(s);
  if(missing.length){
    headline.className='seller-compliance-summary blocked';
    headline.textContent='Approval not available: '+missing.map(x=>complianceLabels[x]).join('; ')+
      '. Use Send missing requirements below. The seller must complete these steps in their Teyza account.';
  }else if(s.expired){
    headline.className='seller-compliance-summary blocked';
    headline.textContent='Approval not available: the owner selfie has expired. Request a new selfie.';
  }else{
    headline.className='seller-compliance-summary ready';
    headline.textContent='Seller information is on file. Inspect the current ID and selfie, then complete the review checks below.';
  }
  for(const [code,title] of Object.entries(complianceLabels)){
    // The backend provides the authoritative missing requirements. Reviewed
    // evidence remains independently required for final approval.
    if(code==='shop_location'&&!s.googlePlaceId&&!missing.includes(code))continue;
    const issue=missing.includes(code);
    const li=document.createElement('li'),mark=document.createElement('span'),text=document.createElement('span');
    li.className=issue?'compliance-missing':'compliance-ready';
    mark.textContent=issue?'!':'✓';mark.setAttribute('aria-hidden','true');
    text.textContent=title+' — '+(issue?'Missing; seller must complete':'On file; admin review still required');
    li.append(mark,text);root.append(li);
  }
  const awaiting=missing.length?
    'Approval blocked by '+missing.length+' missing requirement'+(missing.length===1?'':'s')+'. Use “Send missing requirements” to record the corrective instructions; no new selfie is required unless the selfie itself is missing or expired.':
    'The seller has the required information on file. Open and inspect both private images, confirm your review and check any business claim before approval.';
  $('complianceFollowup').textContent=s.complianceRequestedAt?
    awaiting+' Previous correction request: '+new Date(s.complianceRequestedAt).toLocaleString('en-ZA')+'.':
    awaiting;
}
function approvalHint(){
  const s=state.selected;
  if(!s)return 'Select a seller to review.';
  if(!authorised)return 'Renew your administrator session to continue the review.';
  if(s.sellerUid===state.uid)return 'Another administrator must review your own seller registration.';
  if(missingItems(s).length)return 'Cannot approve: '+missingItems(s).map(x=>complianceLabels[x]).join('; ')+'. Send missing requirements to the owner.';
  if(s.expired)return 'This selfie has expired. Request a new selfie before approval.';
  if(!s.evidenceId)return 'The seller must submit their current ID, passport or company document in the app.';
  if(!state.views.has('identity'))return 'Step 1 of 3: Open and inspect the current ID or passport document above.';
  if(!state.views.has('selfie'))return 'Step 2 of 3: Open and inspect the current owner selfie above.';
  if(!$('reviewConfirmed').checked)return 'Step 3 of 3: Confirm that you compared both documents with the shop owner.';
  if(s.googlePlaceId&&!$('claimConfirmed').checked)return 'Confirm the Google Maps business claim before approval.';
  if(s.directoryClaim&&!$('claimConfirmed').checked)return 'Confirm the Teyza directory business claim before approval.';
  if(s.ownerGps&&!$('locationConfirmed').checked)return 'Independently review the submitted shop address and GPS pin before approval.';
  if(!state.canApprove())return 'The five-minute evidence review period expired. Open both documents again.';
  return 'All review checks are complete. You may approve this seller.';
}
function updateControls(){
  const s=state.selected,own=s?.sellerUid===state.uid;
  for(const id of controls)$(id).disabled=busy||!authorised;
  $('viewIdentity').disabled||=!s?.evidenceId||own;
  $('viewSelfie').disabled||=!s||own||s.expired;
  $('rejectSeller').disabled||=!s||own;
  $('requestPhoto').disabled||=!s||own;
  $('requestCompliance').disabled||=!s||own;
  $('approveSeller').disabled||=!state.canApprove()||!$('reviewConfirmed').checked||
    (s?.phoneVerificationRequired===true&&s?.phoneVerified===false)||(Boolean(s?.googlePlaceId||s?.directoryClaim)&&!$('claimConfirmed').checked)||(Boolean(s?.ownerGps)&&!$('locationConfirmed').checked);
  $('loadMore').hidden=!state.next;
  if(s){$('decisionHint').textContent=approvalHint();$('approveSeller').title=$('approveSeller').disabled?approvalHint():'Approve the verified seller';drawCompliance();}
  for(const [key,id] of [['identity','Identity'],['selfie','Selfie']]){
    const done=state.views.has(key);$('view'+id).classList.toggle('viewed',done);
    set(key+'State',done?'Viewed in this review':key==='identity'?'Open document':'Open photo');
  }
}
function drawQueue(){
  const rows=filteredRows(state.rows,$('search').value,$('category').value),root=$('sellerList');root.replaceChildren();
  set('queueCount',String(state.rows.length));set('spazaCount',String(state.rows.filter(s=>s.category==='spaza').length));
  set('retailCount',String(state.rows.filter(s=>s.category==='retail').length));
  $('queueHint').textContent=state.next?'More sellers are available. Load more to search additional registrations.':'Showing all loaded pending submissions.';
  if(!rows.length){const p=document.createElement('p');p.className='footnote';
    p.textContent=state.rows.length?'No loaded sellers match your search.':'All caught up. No owner photos are awaiting review.';root.append(p);}
  for(const row of rows){
    const button=document.createElement('button');button.type='button';button.className='seller-row';
    button.setAttribute('aria-current',String(row.sellerUid===state.selected?.sellerUid));button.disabled=busy;
    const avatar=document.createElement('span');avatar.className='seller-avatar';avatar.textContent=String(row.shopName||'T').slice(0,1).toUpperCase();
    const body=document.createElement('span'),name=document.createElement('strong'),email=document.createElement('small'),category=document.createElement('span');
    name.textContent=row.shopName||'Shop registration';email.textContent=row.ownerEmail||row.phone||'';category.className='row-tag';
    category.textContent=row.expired?'Selfie expired · new photo needed':missingItems(row).length?
      missingItems(row).length+' missing compliance item(s)':row.category==='spaza'?'Spaza shop · awaiting review':'Retail / wholesale · awaiting review';
    body.append(name,email,category);button.append(avatar,body);button.addEventListener('click',()=>selectSeller(row));root.append(button);
  }
  updateControls();
}
async function loadQueue(more=false){
  if(acquisitionOnly||busy||!authorised)return;
  const after=more?state.next:null;
  if(!more){state.clear();queueLoaded=false;resetDetails();}
  const ticket=state.ticket();busy=true;updateControls();
  try{
    const r=await api('admin_seller_queue',after?{after}:{});if(!state.current(ticket))return;
    if(!Array.isArray(r.sellers))throw new Error('The seller review queue could not be loaded. Please refresh.');
    const merged=new Map([...state.rows,...(r.sellers||[])].map(s=>[s.sellerUid,s]));
    state.rows=[...merged.values()];state.next=r.next||null;queueLoaded=true;drawQueue();
  }catch(error){if(state.current(ticket))failed(error);}
  finally{if(state.current(ticket)){busy=false;drawQueue();}}
}
function selectSeller(row){
  if(busy)return;state.select(row);resetDetails();$('sellerDetail').hidden=false;$('emptyDetail').hidden=true;
  set('sellerTitle',row.shopName);set('sellerCategory',row.category==='spaza'?'SPAZA SHOP':'RETAIL / WHOLESALE');
  set('submittedAt',row.submittedAt?'Submitted '+new Date(row.submittedAt).toLocaleString('en-ZA'):'Submission date unavailable');
  set('sellerEmail',row.ownerEmail);set('sellerPhone',row.phone);set('sellerAddress',row.address);
  set('sellerCompany',[row.companyName,row.registrationNumber].filter(Boolean).join(' · ')||'Individual shop owner');
  const credit=row.businessListingCredit;
  set('sellerVoucher',credit?.status==='pending_verification'?'R1,188 · 12 months · pending approval':credit?.status==='active'?'R1,188 listing credit active':credit?.status==='expired'?'Listing credit expired':credit?'Listing credit requires review':'Not claimed');
  $('approveSeller').textContent=row.googlePlaceId?'Approve Google match & business':row.directoryClaim?'Approve directory claim & business':'Approve business';
  $('reason').value=row.reviewNote|| (missingItems(row).length?correctionMessage(row):'');
  $('claimReview').hidden=!(row.googlePlaceId||row.directoryClaim);
  $('claimProvider').textContent=row.directoryClaim?'Teyza directory business claim':'Google Maps business claim';
  $('claimListingDetails').textContent=row.directoryClaim?[row.directoryClaim.name,row.directoryClaim.address,row.directoryClaim.placeId].filter(Boolean).join(' · '):'';
  $('claimMapLink').hidden=!!row.directoryClaim;
  $('ownerGpsReview').hidden=!row.ownerGps;
  $('ownerGpsDetails').textContent=row.ownerGps?['Owner submitted',row.ownerGps.province,'Latitude '+row.ownerGps.latitude,'Longitude '+row.ownerGps.longitude,'Reported accuracy '+row.ownerGps.accuracyMeters+' m'].join(' · '):'';
  if(row.ownerGps){const p=row.ownerGps;const u=new URL('https://www.openstreetmap.org/');u.searchParams.set('mlat',p.latitude);u.searchParams.set('mlon',p.longitude);$('ownerGpsMapLink').href=u.href;}
  if(row.googlePlaceId){const u=new URL('https://www.google.com/maps/search/');u.searchParams.set('api','1');u.searchParams.set('query',row.shopName||'Shop');u.searchParams.set('query_place_id',row.googlePlaceId);$('claimMapLink').href=u.href;}
  set('identityLabel',row.evidenceKind==='company'?'Company registration':row.evidenceKind==='passport'?'Passport':'ID / passport');
  $('selfReview').hidden=row.sellerUid!==state.uid;
  set('sellerStatus',row.expired?'New selfie needed':row.approvalStatus==='approved'?
    'Account approved · selfie review pending':'Awaiting ID/selfie review');
  drawQueue();
}
function showIdentityDetails(details){
  const box=$('identityDetails');box.replaceChildren();
  const fields=details.legalType==='company'?[['Company',details.companyName],['Registration number',details.registrationNumber]]:
    [['Document type',details.kind==='passport'?'Passport':'ID'],['Document number',details.documentNumber]];
  for(const [label,value] of fields){const div=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value||'Not supplied';div.append(dt,dd);box.append(div);}
  box.hidden=false;
}
async function viewEvidence(kind){
  if(busy||!state.selected||!authorised)return;const row=state.selected,ticket=state.ticket();
  busy=true;clearPhoto();$('imageHint').textContent='Opening private verification photo…';updateControls();
  try{
    const r=await api(kind==='identity'?'seller_identity_read':'verification_read',kind==='identity'?
      {sellerUid:row.sellerUid,evidenceId:row.evidenceId}:{sellerUid:row.sellerUid,submissionId:row.submissionId});
    if(!state.current(ticket)||document.hidden)return;
    objectUrl=URL.createObjectURL(photoBlob(r.imageBase64));
    await new Promise((resolve,reject)=>{
      $('evidenceImage').onload=resolve;$('evidenceImage').onerror=()=>reject(new Error('This photo could not be displayed. Please open it again.'));
      $('evidenceImage').src=objectUrl;
    });
    if(!state.current(ticket)||document.hidden)return;
    $('evidenceImage').hidden=false;$('imageHint').hidden=true;
    $('evidenceImage').alt=(kind==='identity'?'Private identity document':'Private owner selfie')+' for '+row.shopName;
    if(kind==='identity'&&r.details)showIdentityDetails(r.details);
    state.viewed(kind);$('reviewConfirmed').checked=false;
  }catch(error){if(state.current(ticket)){clearPhoto();failed(error);}}
  finally{if(state.current(ticket)){busy=false;updateControls();}}
}
async function decide(status){
  if(busy||!authorised)return;let data;
  try{data=state.decision(status,$('reason').value);}catch(error){failed(error);return;}
  if(status==='approved'&&(state.selected.googlePlaceId||state.selected.directoryClaim)){if(!$('claimConfirmed').checked){notice('Review the business claim first.','error');return;}data.claimConfirmed=true;}
  if(status==='approved'&&state.selected.ownerGps){if(!$('locationConfirmed').checked){notice('Review the owner-submitted shop location first.','error');return;}data.locationConfirmed=true;data.locationReviewDigest=state.selected.ownerGps.reviewDigest;}
  if(status==='approved'&&!$('reviewConfirmed').checked){notice('Confirm that you inspected both verification photos.','error');return;}
  const name=state.selected.shopName;
  if(!window.confirm(status==='approved'?`Approve ${name} and grant the verified owner badge?`:
    `${status==='needs_new_photo'?'Request a new selfie from':status==='needs_correction'?'Send correction instructions to':'Reject the registration for'} ${name}? The seller can view your note in the app.`))return;
  const ticket=state.ticket();busy=true;updateControls();
  try{
    const result=await api('admin_seller_review',data);if(!state.current(ticket))return;
    resetDetails();state.select(null);busy=false;
    notice(status==='approved'?(result.whatsappStatus==='queued'?'Seller verification approved. WhatsApp is queued, subject to provider setup and delivery.':'Seller verification approved. Products require an active verified membership or an administrator exception.'):status==='needs_correction'?'Missing requirements recorded. Seller can view the instructions in their app; approval remains pending.':'Review saved. The seller can view your note in the app.','success');
    if(status==='approved'&&result.publicationStatus==='active'){
      notice('Business approved and published in Teyza.'+(result.businessListingCredit?.status==='active'?' R1,188 listing credit activated.':'')+(result.whatsappStatus==='queued'?' WhatsApp queued; delivery not confirmed.':'')+' Selling and advertising remain separate.','success');
    }
    await loadQueue();
  }catch(error){if(state.current(ticket)){
    clearViews();failed(error);
    if(error.status===409){busy=false;await loadQueue();
      notice(error.message+' Review the current evidence and registered phone OTP, then retry.','error');
    }
  }}
  finally{if(state.current(ticket)){busy=false;updateControls();}}
}
async function authorise(user,fresh=false){
  clearWorkspace();state.account(user.uid);activeUser=user;const ticket=state.ticket();
  try{
    const token=await user.getIdTokenResult(true);if(!state.current(ticket))return;
    const onboarding=token.claims.teyzaNbcOnboarding===true&&token.claims.teyzaAcquisitionAdmin!==true&&token.claims.teyzaAdmin!==true&&token.claims.teyzaSupportAgent!==true;
    const scoped=onboarding||(token.claims.teyzaAcquisitionAdmin===true&&token.claims.teyzaNbcOnboarding!==true&&token.claims.teyzaAdmin!==true&&token.claims.teyzaSupportAgent!==true);
    const full=token.claims.teyzaAdmin===true&&token.claims.teyzaAcquisitionAdmin!==true&&token.claims.teyzaNbcOnboarding!==true;
    if(!scoped&&!full){
      await logout('This account needs administrator access. The Teyza project owner can grant access to your Firebase user UID.','error');return;}
    if(scoped&&token.claims.email_verified!==true&&fresh&&token.claims.firebase?.sign_in_provider==='password'&&token.claims.teyzaPhoneBootstrap!==true){
      if(window.confirm('Verify your email before opening Business Acquisition. Send a verification email to your own address?')){
        await sendEmailVerification(user);
        await logout('Verification email requested. Open the link in your inbox, then sign in again.','success');
      }else await logout('Verify your email before signing in to Business Acquisition.','warning');
      return;
    }
    if(token.claims.email_verified!==true){await logout('This account needs a verified email before opening Admin.','warning');return;}
    if(token.claims.firebase?.sign_in_provider!=='password'||token.claims.teyzaPhoneBootstrap===true){
      await logout('Sign in to Admin using your authorised email and password.','warning');return;}
    if(fresh){
      sessionToken=null;persistSession();
      const r=await rawApi('admin_session_start');if(!state.current(ticket))return;
      if(!/^[a-f0-9]{64}$/.test(r.sessionToken)||r.idleMs!==IDLE_MS)throw Error('Admin inactivity-session service is not available.');
      if((r.scope==='acquisition')!==scoped)throw Error('The server did not confirm your assigned Admin role.');
      sessionToken=r.sessionToken;lastActivity=lastTouch=lastSentActivity=Date.now();persistSession();
    }else{
      const stored=savedSession(user);
      if(!stored){await logout('Sign in with your email and password to open Admin.');return;}
      sessionToken=stored.token;lastActivity=lastSentActivity=stored.lastActivity;lastTouch=0;
      if(idleExpired()){await logout('You were signed out after five minutes of inactivity. Sign in again.');return;}
      const r=await rawApi('admin_session_status');if(!state.current(ticket))return;
      if(r.active!==true||(r.scope==='acquisition')!==scoped)throw Error('Admin session or assigned role could not be verified.');
    }
    if(idleExpired()){await logout('You were signed out after five minutes of inactivity. Sign in again.');return;}
    acquisitionOnly=scoped;operations.setAcquisitionOnly(scoped,onboarding);filterSections();
    authorised=true;$('signOut').hidden=false;set('accountEmail',(user.email||'Teyza administrator')+(scoped?' · Business Acquisition':''));
    $('loginPanel').hidden=true;$('workspace').hidden=false;$('notice').hidden=true;
    if(!scoped)await loadQueue();
    if(authorised)await operations.load();
  }catch(error){if(state.current(ticket))await logout(error.message||'Admin session could not be verified.','error');}
}
async function login(event){
  event?.preventDefault();if(loginPending||closing)return;loginPending=true;$('loginButton').disabled=true;
  try{
    const email=$('email').value.trim(),password=$('password').value;
    const result=await signInWithEmailAndPassword(auth,email,password);
    await authorise(result.user,true);
  }catch(error){const message=({'auth/invalid-credential':'The email or password was not accepted. Please try again.',
    'auth/unauthorized-domain':'Add teyza.co.za to Firebase Authentication authorised domains.'})[error.code];notice(message||error.message||'Sign-in could not be completed.','error');}
  finally{$('password').value='';$('loginButton').disabled=false;loginPending=false;}
}
$('enlargePhoto').addEventListener('click',()=>{if(!authorised||!objectUrl||$('evidenceImage').hidden)return;$('largePhoto').src=objectUrl;$('photoDialog').showModal();});
$('closePhoto').addEventListener('click',()=>{$('photoDialog').close();$('largePhoto').removeAttribute('src');});
$('emailLogin').addEventListener('submit',login);
$('signOut').addEventListener('click',()=>void logout());
$('refreshQueue').addEventListener('click',()=>loadQueue());$('loadMore').addEventListener('click',()=>loadQueue(true));
$('search').addEventListener('input',drawQueue);$('category').addEventListener('change',drawQueue);
$('viewIdentity').addEventListener('click',()=>viewEvidence('identity'));$('viewSelfie').addEventListener('click',()=>viewEvidence('selfie'));
$('reviewConfirmed').addEventListener('change',updateControls);
$('claimConfirmed').addEventListener('change',updateControls);$('locationConfirmed').addEventListener('change',updateControls);
$('approveSeller').addEventListener('click',()=>decide('approved'));$('rejectSeller').addEventListener('click',()=>decide('rejected'));
$('requestPhoto').addEventListener('click',()=>decide('needs_new_photo'));
$('requestCompliance').addEventListener('click',()=>decide('needs_correction'));
function filterSections(){
  const search=$('sectionSearch');
  if(search.value.includes('@'))search.value=''; // Ignore Chrome email autofill in the section finder.
  const term=search.value.trim().toLocaleLowerCase();let shown=0;
  for(const item of document.querySelectorAll('[data-admin-view]')){
    const match=(!acquisitionOnly||item.dataset.adminView==='acquisition')&&(!term||(item.textContent+' '+(item.dataset.keywords||'')).toLocaleLowerCase().includes(term));
    item.hidden=!match;if(match)shown++;
  }
  $('sectionResults').hidden=shown!==0;
}
$('sectionSearch').addEventListener('input',filterSections);
document.addEventListener('teyza-admin-view-change',()=>{clearViews();$('sectionSearch').value='';filterSections();});
for(const type of ['pointerdown','keydown','input','wheel','touchstart','pointermove'])
  document.addEventListener(type,activity,{capture:true,passive:true});
document.addEventListener('visibilitychange',()=>{
  const stamp=++visibilityEpoch;
  if(document.hidden){
    state.generation++;busy=false;clearViews();
    // Keep the live acquisition DOM and its ephemeral search state, but
    // visually conceal it until the SAME authenticated session is verified.
    // Private identity/mandate views still follow the existing purge path.
    if(authorised&&!idleExpired()&&operations.canPauseAcquisition()){
      pauseAcquisitionUi(true);return;
    }
    pauseAcquisitionUi(false);operations.hideSensitive();return;
  }
  if(!authorised)return;
  if(idleExpired()){void logout('You were signed out after five minutes of inactivity. Sign in again.');return;}
  if(!acquisitionPaused){void operations.load();return;}
  const token=sessionToken,uid=activeUser?.uid;
  void (async()=>{
    try{
      const r=await rawApi('admin_session_status');
      if(stamp!==visibilityEpoch||document.hidden||token!==sessionToken||uid!==activeUser?.uid||!authorised)return;
      if(r.active!==true||(r.scope==='acquisition')!==acquisitionOnly||idleExpired()||auth.currentUser?.uid!==uid)throw Error('Admin session expired or access changed.');
      pauseAcquisitionUi(false);
      // No reload, list refresh, or search. Resume the identical controls.
    }catch(error){
      if(stamp===visibilityEpoch&&token===sessionToken&&authorised&&!document.hidden)void logout(error.message||'Could not verify the Admin session. Sign in again.','warning');
    }
  })();
});
window.addEventListener('pagehide',()=>{visibilityEpoch++;pauseAcquisitionUi(false);state.generation++;clearViews();operations.clear();});
window.addEventListener('pageshow',event=>{if(event.persisted&&auth.currentUser&&!closing)void authorise(auth.currentUser);});
setInterval(()=>{if(!authorised)return;if(idleExpired()){void logout('You were signed out after five minutes of inactivity. Sign in again.');return;}flushActivity();updateControls();},1000);
try{await setPersistence(auth,browserSessionPersistence);}catch(_){notice('Your browser could not save this sign-in session. Allow site storage for teyza.co.za.','warning');}
onAuthStateChanged(auth,user=>{
  if(closing||loginPending)return;
  if(user&&authorised&&user.uid===activeUser?.uid)return;
  if(user){void authorise(user);return;}
  sessionToken=null;lastActivity=lastTouch=lastSentActivity=0;touching=false;activeUser=null;persistSession();clearWorkspace();
});
