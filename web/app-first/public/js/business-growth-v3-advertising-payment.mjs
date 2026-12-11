import {auth,ready} from './business-growth-auth.mjs';
import {onAuthStateChanged,signInWithPopup,signOut,GoogleAuthProvider,OAuthProvider,FacebookAuthProvider} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
const $=id=>document.getElementById(id),q=new URLSearchParams(location.search);
const business=q.get('business')||'',service=q.get('service');
const valid=/^[a-f0-9-]{36}$/.test(business)&&['advertise','sell'].includes(service);
let generation=0,owner=null,drafts=null,busy=false,paymentReady=false,paymentEligible=false,payment=null,paymentBusy=false,paymentChecking=false;
let locationBusy=false,locationState=null,addressConfirmed=false,step=1,imageBase64='',imageDirty=true,campaign=null,imageBusy=false,imageSequence=0;
const notice=s=>{$('notice').textContent=s;};
function clear(){
 owner=null;drafts=null;busy=false;paymentReady=false;paymentEligible=false;payment=null;paymentBusy=false;paymentChecking=false;$('paymentPanel').hidden=true;$('paymentLocationHelp').hidden=true;$('paymentConsent').checked=false;
 locationBusy=false;locationState=null;addressConfirmed=false;$('locationFollowup').hidden=true;$('locationCapture').hidden=true;$('locationConsent').checked=false;$('captureLocation').disabled=true;$('savedShopAddress').textContent='';$('refreshLocation').hidden=true;
 $('owner').hidden=true;$('workspace').hidden=true;$('adForm').hidden=true;$('selling').hidden=true;
 $('title').value='';$('message').value='';$('businessName').textContent='';$('businessLocation').textContent='';imageBase64='';imageDirty=true;campaign=null;imageBusy=false;++imageSequence;$('offerPrice').value='';$('adArea').value='';$('adImage').value='';$('imageConsent').checked=false;$('previewConsent').checked=false;$('adStepper').hidden=true;$('previewPane').hidden=true;step=1;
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
function renderLocation(x){
 locationState=x.state;addressConfirmed=x.state==='not_required';
 $('locationFollowup').hidden=addressConfirmed;
 $('locationCapture').hidden=addressConfirmed;
 if(addressConfirmed&&service==='advertise')setStep(2);
 $('locationFollowupStatus').textContent='';
 $('captureLocation').disabled=locationBusy||addressConfirmed||!$('locationConsent').checked;
}
async function loadLocation(uid,g){
 if(service!=='advertise')return;
 $('locationFollowup').hidden=false;
 const p=owner.businessProfile;
 // The stored street address is authoritative; don't append duplicate area/city or incorrect province metadata.
 $('savedShopAddress').textContent=p.address||[p.area,p.city].filter(Boolean).join(', ');
 try{
  const x=await locationApi({method:'confirm_address',confirm:false});
  if(current(uid,g))renderLocation(x);
 }catch(e){if(current(uid,g)){$('locationCapture').hidden=true;$('locationFollowupStatus').textContent=e.message;$('refreshLocation').hidden=false;}}
}
async function requestLocation(){
 if(locationBusy||!owner||addressConfirmed||locationState!=='capture_required'||!$('locationConsent').checked)return;
 const uid=auth.currentUser?.uid,g=generation;
 locationBusy=true;$('captureLocation').disabled=true;
 try{
  const x=await locationApi({method:'confirm_address',confirm:true});
  if(!current(uid,g))return;
  if(x.state!=='not_required')throw Error('Address confirmation could not be saved.');
  addressConfirmed=true;locationState=x.state;$('locationCapture').hidden=true;setStep(2);
  $('locationFollowupStatus').textContent='Address confirmed. You can prepare your advertisement and continue to payment.';
  await loadPayment(uid,g);
  if(current(uid,g)){renderPayment();if(!paymentEligible)notice('Address confirmed. Advertising eligibility is still being checked.');}
 }catch(e){if(current(uid,g))$('locationFollowupStatus').textContent=e.message||'Address could not be confirmed.';}
 finally{if(current(uid,g)){locationBusy=false;$('captureLocation').disabled=addressConfirmed||!$('locationConsent').checked;}}
}
$('locationConsent').onchange=()=>{$('captureLocation').disabled=locationBusy||addressConfirmed||!$('locationConsent').checked;};
$('captureLocation').onclick=()=>void requestLocation();
$('refreshLocation').onclick=()=>{if(auth.currentUser&&!locationBusy&&!paymentBusy)void load(auth.currentUser);};
// Images are previewed locally, then scanned and saved on the server together with the exact campaign revision.
const stepNames=['Business','Create advertisement','Duration','Review preview','Payment'];
const editingPaid=()=>service==='advertise'&&campaign&&['published','paid_pending_publication'].includes(campaign.state)&&Number.isInteger(campaign.blocks)&&campaign.blocks>=1&&campaign.blocks<=52;
function setStep(n){
 if(service!=='advertise')return;
 step=n;if($('previewPane').dataset)$('previewPane').dataset.step=String(n);$('adStepper').hidden=false;$('stepLabel').textContent=n+' of 5 · '+stepNames[n-1];$('stepPercent').textContent=(n*20)+'%';$('stepProgress').value=n;
 for(let i=1;i<=5;i++){const d=$('stepDot'+i);if(i===n)d.setAttribute?.('aria-current','step');else d.removeAttribute?.('aria-current');}
 $('locationFollowup').hidden=n!==1;$('workspace').hidden=n===1||n===5;$('designStep').hidden=n!==2;$('durationStep').hidden=n!==3;$('previewStep').hidden=n!==4;$('previewPane').hidden=n===1;
 $('backPreview').hidden=n!==5||Boolean(payment&&['initializing','pending','refund_review'].includes(payment.state));$('backPreview').textContent=editingPaid()?'Edit advertisement':'Edit advertisement / draft';
 if(editingPaid()){$('mode').value='once';$('capped').checked=true;$('blocks').value=String(campaign.blocks);}
 $('paymentHeading').textContent=editingPaid()?'Manage your paid advertisement':'Secure Paystack checkout';
 $('saveAd').textContent=editingPaid()?'Submit changes for approval':'Save and continue to payment';
 $('toDuration').textContent=editingPaid()?'Preview changes':'Continue to duration';$('backDuration').textContent=editingPaid()?'Back to editor':'Back';
 $('previewConsent').checked=false;$('saveAd').disabled=true;$('paymentConsent').checked=false;
 updatePreview();renderPayment();
}
function b64(value){return typeof value==='string'&&value.replace(/\s/g,'').length<=700000&&/^[A-Za-z0-9+/]+={0,2}$/.test(value.replace(/\s/g,''))?value.replace(/\s/g,''):'';}
const teyzaAdTemplates=[["classic_teyza","Classic Sponsored","All businesses","#ffffff","#075b43","#075b43","#233e32","#eef5ef",false],["corporate_blue","Corporate Blue","Professional services / finance","#08355d","#ffffff","#7de5ff","#e6f5ff","#165f8b",false],["retail_sale","Retail & Furniture","Retail / wholesale","#173b39","#ffffff","#c7ef61","#e5f6e3","#315950",false],["food_dark","Restaurant Special","Food / takeaways","#171717","#ffffff","#ffd032","#fff5df","#39352b",true],["food_bright","Fresh Food Offer","Food / daily specials","#fff1d6","#59200b","#a12b1d","#59200b","#f9d18e",true],["training_workshop","Training & Events","Education / events","#242424","#ffffff","#ffad43","#fff4e9","#414141",false]];
const teyzaAdStyle=key=>teyzaAdTemplates.find(x=>x[0]===key)||teyzaAdTemplates[0];
function teyzaTemplateBanner(card,copy,photo,headline,accents,key){
 const t=teyzaAdStyle(key);
 Object.assign(card.style,{display:'grid',gridTemplateColumns:t[8]?'minmax(0,44%) minmax(0,1fr)':'minmax(0,1fr) minmax(0,44%)',background:t[3],color:t[6],borderColor:t[0]==='classic_teyza'?'#c4d8c8':t[3],gap:'10px',padding:'11px',borderRadius:'18px',alignItems:'center'});
 Object.assign(copy.style,{gridColumn:t[8]?'2':'1',gridRow:'1',color:t[6],minWidth:'0'});
 Object.assign(photo.style,{gridColumn:t[8]?'1':'2',gridRow:'1',background:t[7],height:'155px',borderRadius:'12px'});
 if(headline)headline.style.color=t[4];for(const node of accents)if(node)node.style.color=t[5];
}
function teyzaTemplateChooser(host,onSelect,initial='classic_teyza'){
 const buttons=new Map();let selected=teyzaAdStyle(initial)[0];
 Object.assign(host.style,{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,138px),1fr))',gap:'8px',margin:'8px 0 16px'});
 const select=(key,notify=true)=>{selected=teyzaAdStyle(key)[0];for(const [k,b] of buttons){b.setAttribute('aria-pressed',String(k===selected));b.style.border=k===selected?'2px solid #007e61':'1px solid #cfddd2';b.style.boxShadow=k===selected?'0 0 0 2px #c9ebdd':'none';}if(notify)onSelect(selected);};
 for(const t of teyzaAdTemplates){
  const b=document.createElement('button');b.type='button';Object.assign(b.style,{display:'block',minWidth:'0',textAlign:'left',padding:'7px',borderRadius:'12px',background:'#fff',color:'#163a34',minHeight:'0'});
  const mini=document.createElement('div');Object.assign(mini.style,{height:'62px',borderRadius:'8px',background:t[3],display:'flex',flexDirection:t[8]?'row-reverse':'row',gap:'4px',alignItems:'stretch',padding:'5px',overflow:'hidden'});
  const copy=document.createElement('div');Object.assign(copy.style,{flex:'1',minWidth:'0',display:'grid',alignContent:'center',gap:'4px'});
  const line=document.createElement('strong');line.textContent='SAMPLE OFFER';Object.assign(line.style,{fontSize:'8px',lineHeight:'1.1',color:t[4]});copy.append(line);
  const price=document.createElement('strong');price.textContent='R15';Object.assign(price.style,{fontSize:'14px',lineHeight:'1',color:t[5]});copy.append(price);
  const bar=document.createElement('div');Object.assign(bar.style,{height:'5px',width:'65%',background:t[5],borderRadius:'3px'});copy.append(bar);
  const art=document.createElement('div');art.textContent='IMAGE';Object.assign(art.style,{width:'43%',display:'grid',placeItems:'center',background:t[7],color:t[0]==='classic_teyza'?'#075b43':t[4],borderRadius:'5px',fontSize:'8px',fontWeight:'700'});
  mini.append(copy,art);const name=document.createElement('strong');name.textContent=t[1];Object.assign(name.style,{display:'block',fontSize:'11px',marginTop:'5px'});const cat=document.createElement('small');cat.textContent=t[2];Object.assign(cat.style,{display:'block',fontSize:'9px',color:'#52645a'});b.append(mini,name,cat);host.append(b);buttons.set(t[0],b);b.onclick=()=>select(t[0]);
 }
 select(selected,false);return {select,get value(){return selected;}};
}

let selectedAdTemplate='classic_teyza',ownerTemplateChooser=null;
function updatePreview(){
 if(service!=='advertise')return;
 const name=owner?.businessProfile?.name||'Your business';
 const t=teyzaAdStyle(selectedAdTemplate);const card=$('previewPane')?.querySelector?.('.ad-preview');if(card){const copy=card.querySelector('.ad-content'),photo=card.querySelector('.ad-visual');teyzaTemplateBanner(card,copy,photo,$('previewTitle'),[card.querySelector('.sponsored-label'),$('previewOffer'),card.querySelector('.view-offer')],t[0]);for(const n of copy.querySelectorAll('.ad-business strong,.ad-business small,p'))n.style.color=t[6];}
 $('previewBusiness').textContent=name;$('previewInitial').textContent=name.slice(0,1).toUpperCase();
 $('previewTitle').textContent=$('title').value.trim()||'Your offer headline';
 $('previewMessage').textContent=$('message').value.trim()||'Your offer information appears here.';
 $('previewOffer').textContent=$('offerPrice').value.trim()||'Your price';
 $('previewArea').textContent=$('adArea').value.trim()||'Your area';
 $('descriptionCount').textContent=$('message').value.length+' / 240';
 $('previewImage').hidden=!imageBase64;$('previewPlaceholder').hidden=!!imageBase64;
 if(imageBase64)$('previewImage').src='data:image/jpeg;base64,'+imageBase64;else $('previewImage').removeAttribute?.('src');
 $('reviewDuration').textContent=(Number($('blocks').value)*7)+' days';$('reviewTotal').textContent=editingPaid()?'No new charge — existing paid duration retained':$('price').textContent;
}
function validDesign(){
 const t=$('title').value.trim(),m=$('message').value.trim(),p=$('offerPrice').value.trim(),a=$('adArea').value.trim();
 return !!imageBase64&&!imageBusy&&$('imageConsent').checked&&t.length>=5&&t.length<=80&&m.length>=12&&m.length<=240&&p.length>=1&&p.length<=40&&a.length>=2&&a.length<=80&&![t,m,p,a].some(s=>/[\u0000-\u001f\u007f]/.test(s));
}
async function creativeApi(action,data={}){
 const uid=auth.currentUser?.uid,g=generation;
 if(!uid||!owner)throw Error('Approved business required.');
 const token=await auth.currentUser.getIdToken(true);if(!current(uid,g))throw Error('Account changed.');
 const r=await fetch('/api/commerce/v1/ad-builder',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,business,...data}),redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(65000)});
 if(!current(uid,g))throw Error('Account changed.');
 if(!r.ok)throw Error(r.status===409?'Campaign or account status changed. Refresh before retrying.':'Advertisement could not be saved. Use a clear JPG or PNG and retry.');
 const x=await r.json();if(!current(uid,g)||x.ok!==true||x.schema!==1||x.registrationId!==business||x.checkoutReady!==false)throw Error('Campaign could not be verified.');
 return x;
}
async function chooseImage(){
 const file=$('adImage').files?.[0],uid=auth.currentUser?.uid,g=generation,seq=++imageSequence;
 if(!file)return;
 if(!['image/jpeg','image/png'].includes(file.type)||file.size>10485760){imageBusy=false;imageDirty=true;imageBase64='';$('imageConsent').checked=false;$('imageStatus').textContent='Choose a JPG or PNG no larger than 10 MB.';updatePreview();renderPayment();return;}
 imageBusy=true;imageDirty=true;imageBase64='';$('imageConsent').checked=false;$('paymentConsent').checked=false;$('imageStatus').textContent='Preparing photo…';updatePreview();
 try{
  const bitmap=await createImageBitmap(file);if(!current(uid,g)||seq!==imageSequence){bitmap.close();return;}
  try{
   if(bitmap.width<320||bitmap.height<320)throw Error('Choose a photo at least 320 × 320 pixels.');
   const canvas=document.createElement('canvas');canvas.width=800;canvas.height=500;
   const ctx=canvas.getContext('2d');if(!ctx)throw Error('Image preview unavailable.');
   ctx.fillStyle='#fff';ctx.fillRect(0,0,800,500);const scale=Math.min(800/bitmap.width,500/bitmap.height);
   const w=bitmap.width*scale,h=bitmap.height*scale;ctx.drawImage(bitmap,(800-w)/2,(500-h)/2,w,h);
   const result=canvas.toDataURL('image/jpeg',.86).split(',')[1];imageBase64=b64(result);
   if(!imageBase64)throw Error('Choose a smaller photo.');
   $('imageStatus').textContent='Photo ready. Full artwork retained without cropping.';
  }finally{bitmap.close();}
 }catch(e){if(current(uid,g)&&seq===imageSequence){$('imageStatus').textContent=e.message||'Image could not be opened.';imageBase64='';}}
 finally{if(current(uid,g)&&seq===imageSequence){imageBusy=false;updatePreview();renderPayment();}}
}
$('adImage').onchange=()=>void chooseImage();
if($('adTemplateChoices')?.append)ownerTemplateChooser=teyzaTemplateChooser($('adTemplateChoices'),key=>{selectedAdTemplate=key;$('paymentConsent').checked=false;$('previewConsent').checked=false;$('saveAd').disabled=true;updatePreview();renderPayment();});
for(const field of ['title','message','offerPrice','adArea'])$(field).addEventListener('input',()=>{updatePreview();$('paymentConsent').checked=false;$('previewConsent').checked=false;$('saveAd').disabled=true;renderPayment();});
$('imageConsent').onchange=()=>{$('paymentConsent').checked=false;renderPayment();};
$('toDuration').onclick=()=>{if(!validDesign()){$('imageStatus').textContent='Upload a permitted photo and complete the headline, price, area and description.';return;}setStep(editingPaid()?4:3);};
$('backDesign').onclick=()=>setStep(2);$('backDuration').onclick=()=>setStep(editingPaid()?2:3);
$('toPreview').onclick=()=>{if(validDesign())setStep(4);};
$('previewConsent').onchange=()=>{$('saveAd').disabled=!$('previewConsent').checked||busy;};
$('backPreview').onclick=()=>setStep(!editingPaid()&&$('mode').value==='continuous'?3:2);
$('refreshCampaign').onclick=()=>{
 const user=auth.currentUser;if(!user||paymentBusy||paymentChecking||busy)return;
 if(service==='advertise'&&payment?.state!=='paid')void loadPayment(user.uid,generation);
 else void load(user);
};
async function saveCreative(){
 if(!validDesign()||!addressConfirmed||step!==4||!$('previewConsent').checked||busy||paymentBusy)return;
 const paidEdit=editingPaid(),uid=auth.currentUser.uid,g=generation,mode=paidEdit?'once':$('mode').value,blocks=paidEdit?campaign.blocks:Number($('blocks').value),capped=paidEdit||mode==='once'||$('capped').checked;
 if(!Number.isInteger(blocks)||blocks<1||blocks>52)return;
 busy=true;$('saveAd').disabled=true;$('saveStatus').textContent='Saving and securely checking your image…';
 try{
  const x=await creativeApi('save',{revision:drafts.advertise?.revision||0,details:{title:$('title').value.trim(),message:$('message').value.trim(),offerPrice:$('offerPrice').value.trim(),area:$('adArea').value.trim(),mode,capped,blocks,templateKey:selectedAdTemplate},imageBase64,consent:true});
  if(!current(uid,g))return;
  drafts=x;campaign=x.campaign;imageBase64=b64(x.imageBase64);if(!imageBase64||!x.advertise?.details?.creativeId)throw Error('Saved creative unavailable.');
  imageDirty=false;$('saveStatus').textContent=paidEdit?'Changes submitted for approval. No new payment.':'Advertisement saved.';setStep(5);await loadPayment(uid,g);
 }catch(e){if(current(uid,g))$('saveStatus').textContent=e.message;}
 finally{if(current(uid,g)){busy=false;$('saveAd').disabled=!$('previewConsent').checked;renderPayment();}}
}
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
 // A selling request is internal bookkeeping, not a customer-facing step.
 if(service==='sell'){
  if(!drafts)return null;
  if(d==null)return {revision:0,amount:9900};
  if(!Number.isSafeInteger(d.revision)||d.revision<1||d.revision>1000000000)return null;
  return {revision:d.revision,amount:9900};
 }
 if(!Number.isInteger(d?.revision)||d.revision<1)return null;
 const x=d.details;
 if(x?.mode!=='once'||x.capped!==true||!Number.isInteger(x.blocks)||x.blocks<1||x.blocks>52||
 $('mode').value!=='once'||Number($('blocks').value)!==x.blocks||$('title').value.trim()!==x.title||$('message').value.trim()!==x.message||!x.creativeId||imageDirty||!imageBase64||!$('imageConsent').checked||$('offerPrice').value.trim()!==x.offerPrice||$('adArea').value.trim()!==x.area||selectedAdTemplate!==teyzaAdStyle(x.templateKey)[0])return null;
 return {revision:d.revision,amount:2900*x.blocks,blocks:x.blocks};
}
function renderPayment(){
 // Keep the advertising payment stage visible, even when eligibility or network checks fail.
 const ad=service==='advertise',atPayment=ad&&step===5;
 if(!owner||(!paymentReady&&!atPayment)){ $('paymentPanel').hidden=true;return; }
 if(atPayment&&(!paymentReady||paymentChecking)){
  $('paymentPanel').hidden=false;$('paymentConsentRow').hidden=true;
  $('paymentStart').hidden=false;$('paymentStart').disabled=true;
  const offer=savedOffer();
  $('paymentStart').textContent=offer?'Pay R'+(offer.amount/100).toFixed(2)+' with Paystack':'Continue to advertising payment';
  $('paymentVerify').hidden=true;$('paymentManage').hidden=true;
  $('refreshCampaign').hidden=false;$('refreshCampaign').disabled=paymentChecking||paymentBusy||busy;
  $('refreshCampaign').textContent='Check payment availability';
  $('paymentSummary').textContent=paymentChecking?'Checking secure advertising checkout…':payment?'Payment status could not be confirmed. Check payment availability before paying again.':'Secure advertising checkout could not be confirmed. Check payment availability; no payment was started by this check.';
  return;
 }
 $('paymentPanel').hidden=service==='advertise'&&step!==5;
 $('paymentReference').textContent=payment?.reference?'Payment reference: '+payment.reference:'';
 $('refreshCampaign').hidden=!atPayment;$('refreshCampaign').disabled=paymentBusy||busy||paymentChecking;
 if(ad)$('refreshCampaign').textContent=payment?.state==='paid'?'Refresh campaign status':'Check payment availability';
 const offer=savedOffer(),active=owner.membershipActive===true;
 const campaignHeld=service==='advertise'&&campaign&&['paid_pending_publication','published'].includes(campaign.state);
 const canBuy=active&&offer!==null&&paymentEligible&&(service!=='advertise'||addressConfirmed&&step===5&&!campaignHeld);
 const ongoing=service==='advertise'&&$('mode').value==='continuous';
 $('paymentLocationHelp').hidden=service!=='advertise'||addressConfirmed;
 const outstanding=payment&&['initializing','pending','refund_review'].includes(payment.state);
 const existingSell=service==='sell'&&payment!==null;
 const canResume=payment?.state==='pending'&&checkoutLink(payment.authorizationUrl)&&active;
 $('paymentConsentText').textContent=service==='sell'?'I authorise R99 now and R99 monthly thereafter until I cancel. This is separate from my listing membership.':
  !offer?'Save a once-off campaign to confirm the final price.':'I authorise a once-off R'+(offer.amount/100).toFixed(2)+' payment for '+(offer.blocks*7)+' days of advertising, after campaign review.';
 $('paymentConsentRow').hidden=Boolean(existingSell||outstanding)||!canBuy;
 $('paymentStart').hidden=ad?(!atPayment||Boolean(campaignHeld&&!canResume)):!(canResume||canBuy&&!outstanding&&!existingSell);
 $('paymentStart').textContent=canResume?'Resume Paystack checkout':ad?(offer?'Pay R'+(offer.amount/100).toFixed(2)+' with Paystack':'Continue to advertising payment'):'Pay R99 with Paystack';
 $('paymentStart').disabled=paymentBusy||busy||paymentChecking||(!canResume&&(!canBuy||Boolean(outstanding)||existingSell||!$('paymentConsent').checked));
 if(ad){$('backPreview').hidden=!atPayment||Boolean(outstanding);$('backPreview').textContent=editingPaid()?'Edit advertisement':ongoing?'Choose fixed duration':'Edit advertisement / draft';}
 $('paymentVerify').hidden=!(payment&&validRef(payment.reference)&&(['initializing','pending'].includes(payment.state)||payment.renewalState==='setup_required'));
 $('paymentVerify').disabled=paymentBusy;
 $('paymentManage').hidden=!(service==='sell'&&payment?.manageAvailable===true);
 $('paymentManage').disabled=paymentBusy;
 if(!payment){$('paymentSummary').textContent=!active?'Listing membership is inactive; no new purchase can start.':service==='advertise'&&!addressConfirmed?'Confirm your business address above before paying.':ongoing?'Ongoing advertising is a saved preference only. Weekly automatic payment is not yet available. Choose once-off to pay for a fixed period.':!paymentEligible?'This business is not yet cleared for '+(service==='sell'?'selling checkout.':'advertising checkout.')+' Contact Teyza support.':campaignHeld?'Your advertisement has already been paid. Refresh campaign status; no new payment is required.':canBuy?'Review the confirmed advertising fee and tick the consent box to continue to Paystack.':(service==='sell'?'Refresh your verified business account before checkout.':'Save your advertisement before checkout.');return;}
 const total='R'+(payment.amountCents/100).toFixed(2);
 let summary=payment.state==='paid'?total+' payment verified.':payment.state==='refund_review'?'Payment requires manual review. Do not pay again.':payment.state==='initializing'?'Payment setup is being reconciled. Do not pay again.':total+' payment pending verification.';
 if(service==='sell'&&payment.state==='paid'){
  if(payment.renewalState==='scheduled'&&Number.isSafeInteger(payment.nextBillingAt))summary+=' Next billing date: '+new Date(payment.nextBillingAt).toLocaleDateString('en-ZA',{timeZone:'Africa/Johannesburg'})+'.';
  else if(['non_renewing','cancelled'].includes(payment.renewalState))summary+=' Automatic renewal is cancelled.';
  else summary+=' Recurring billing status: '+payment.renewalState.replaceAll('_',' ')+'.';
 }else if(service==='advertise'&&payment.state==='paid')summary+=campaign?.reference===payment.reference&&campaign.state==='published'?' Your advertisement is live.':campaign?.reference===payment.reference&&campaign.state==='expired'?' Campaign completed.':' Advertisement submitted. Awaiting Admin review or publication. Check campaign status.';
 if(editingPaid()&&campaign.editPending===true)summary+=' Updated advertisement awaiting approval. No additional payment is required.';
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
 const ad=service==='advertise';
 if(ad){if(paymentChecking||!current(uid,g))return;paymentChecking=true;paymentReady=false;paymentEligible=false;$('paymentConsent').checked=false;renderPayment();}
 try{
  const res=await fetch(paymentUrl+'/health',{headers:{Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(!current(uid,g))return;
  if(!res.ok)throw Error('Checkout health unavailable');
  const h=await res.json();
  if(!current(uid,g)||h.schema!==1||h.ok!==true||h.provider!=='paystack'||h.checkoutReady!==true||
   h.sellingMonthlyCents!==9900||h.advertisingSevenDaysCents!==2900||h.termsVersion!==TERMS)throw Error('Checkout health differs');
  paymentReady=true;
  const state=await paymentApi('payment_status',{service});
  if(!current(uid,g))return;
  paymentEligible=state[service==='sell'?'sellingCheckoutEligible':'advertisingCheckoutEligible']===true;
  acceptPayment(state.payment);
  const callback=q.get('reference')||q.get('trxref');
  if(callback&&callback===payment?.reference&&validRef(callback))await verifyPayment();
 }catch{if(current(uid,g)){paymentReady=false;if(ad)paymentEligible=false;else $('paymentPanel').hidden=true;}}
 finally{if(ad&&current(uid,g)){paymentChecking=false;renderPayment();}}
}
async function startPayment(){
 if(!owner||!paymentReady||paymentBusy||paymentChecking||busy||(service==='advertise'&&step!==5))return;
 if(payment?.state==='pending'&&checkoutLink(payment.authorizationUrl)&&owner.membershipActive===true){location.assign(payment.authorizationUrl);return;}
 const offer=savedOffer();
 if(!paymentEligible||!$('paymentConsent').checked||!offer||owner.membershipActive!==true||(service==='advertise'&&(!addressConfirmed||campaign&&['paid_pending_publication','published'].includes(campaign.state)))||(service==='sell'&&payment)||
  (payment&&['initializing','pending','refund_review'].includes(payment.state)))return;
 const uid=auth.currentUser.uid,g=generation;
 paymentBusy=true;renderPayment();
 try{
  let revision=offer.revision;
  if(service==='sell'&&drafts?.sell?.details?.interested!==true){
   // Only after the owner explicitly consents and clicks the payment button.
   // Reuse the existing owner-bound optimistic revision operation; do not
   // change the server's price, terms, eligibility or payment claim.
   const saved=await api('owner-operations',{revision,draft:{registrationId:business,service:'sell',details:{interested:true}}});
   if(!current(uid,g))return;
   if(saved.checkoutReady!==false||!Number.isSafeInteger(saved.sell?.revision)||saved.sell.revision!==revision+1||saved.sell.details?.interested!==true)throw Error('Selling checkout preparation could not be verified. Refresh your account.');
   drafts=saved;revision=saved.sell.revision;
  }
  if(!current(uid,g)||!$('paymentConsent').checked||!paymentEligible||owner.membershipActive!==true)return;
  const data={service,revision,confirm:true};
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
  if(current(uid,g)){acceptPayment(r.payment);if(service==='advertise'&&payment?.state==='paid'){try{const x=await creativeApi('read');if(current(uid,g)){campaign=x.campaign;renderPayment();}}catch{}}}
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
 $('saveAd').textContent=editingPaid()?'Submit changes for approval':once?'Save and continue to payment':'Save ongoing campaign preference';updatePreview();
}
function fill(){
 const d=drafts.advertise?.details;selectedAdTemplate=teyzaAdStyle(d?.templateKey)[0];ownerTemplateChooser?.select(selectedAdTemplate,false);
 $('title').value=d?.title||'';$('message').value=d?.message||'';$('offerPrice').value=d?.offerPrice||'';$('adArea').value=d?.area||[owner.businessProfile.area,owner.businessProfile.city].filter(Boolean).join(', ');
 $('mode').value=d?.mode||(q.get('mode')==='continuous'?'continuous':'once');
 $('capped').checked=d?.capped??q.get('capped')!=='false';
 const n=d?.blocks??Number(q.get('blocks'));$('blocks').value=Number.isInteger(n)&&n>=1&&n<=52?n:1;
 price();updatePreview();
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
  if(service==='advertise'){
   setStep(1);const x=await creativeApi('read');if(!current(user.uid,g))return;drafts=x;campaign=x.campaign;imageBase64=b64(x.imageBase64);imageDirty=!imageBase64;$('imageConsent').checked=!!imageBase64;if(imageBase64)$('imageStatus').textContent='Saved campaign photo loaded.';fill();
  }
  notice(service==='sell'?'Your approved business account is verified. Review the R99 monthly terms and continue to Paystack.':'Your approved business account is verified. Saving a draft does not initiate payment.');
  await loadLocation(user.uid,g);
  await loadPayment(user.uid,g);
  if(service==='advertise'&&current(user.uid,g)&&addressConfirmed){if(payment&&['initializing','pending','refund_review'].includes(payment.state)||campaign&&['published','paid_pending_publication'].includes(campaign.state))setStep(5);else if(imageBase64)setStep(4);}
 }catch(e){if(current(user.uid,g))notice(e.message);}
}
$('sampleAd').hidden=service!=='advertise';
$('heading').textContent=service==='advertise'?'Create a winning advertisement':'Sell on Teyza';
$('intro').textContent=service==='advertise'?'Reach more customers. Create, preview and promote your offer from R29 per week.':'Review the R99 monthly selling plan.';
for(const [id,provider] of [['google',()=>new GoogleAuthProvider()],['apple',()=>new OAuthProvider('apple.com')],['facebook',()=>new FacebookAuthProvider()]]){
 $(id).onclick=async()=>{try{await signInWithPopup(auth,provider());}catch{notice('Sign-in did not complete. Use your original provider and try again.');}};
}
$('logout').onclick=()=>signOut(auth);
for(const id of ['mode','blocks','capped'])$(id).addEventListener('input',()=>{price();$('paymentConsent').checked=false;renderPayment();});
for(const days of [7,14,28,56])$('days'+days).onclick=()=>{if($('blocks').disabled)return;$('blocks').value=String(days/7);$('paymentConsent').checked=false;price();renderPayment();};
$('adForm').onsubmit=e=>{e.preventDefault();void saveCreative();};
try{await ready;onAuthStateChanged(auth,user=>void load(user));}catch{notice('Secure sign-in is unavailable. Refresh to try again.');}
