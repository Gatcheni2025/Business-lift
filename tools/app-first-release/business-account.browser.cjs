'use strict';
// All accounts, verification data, payment references and providers below are
// synthetic. Route every external request; never contact Firebase or Paystack.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('../admin-release/node_modules/playwright');
const root=path.resolve(__dirname,'../..'),publicDir=path.join(root,'web/app-first/public'),output=path.join(root,'premium-site-previews');
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'application/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
const server=http.createServer((req,res)=>{
 try{const p=decodeURIComponent(new URL(req.url,'http://localhost').pathname),f=path.resolve(publicDir,'.'+p);if(!f.startsWith(publicDir+path.sep))throw Error('Invalid path');
 res.writeHead(200,{'Content-Type':types[path.extname(f)]||'application/octet-stream','Cache-Control':'no-store'});res.end(fs.readFileSync(f));}
 catch{res.writeHead(404);res.end('Not found');}
});
const appSource="const apps=[];export function getApps(){return apps;}export function initializeApp(){const a={};apps.push(a);return a;}";
const authSource=String.raw`
const auth={currentUser:null};let listener;
export function getAuth(){return auth;}export const browserSessionPersistence={};
export async function setPersistence(){}
export function onAuthStateChanged(a,fn){listener=fn;queueMicrotask(()=>fn(a.currentUser));return()=>{};}
export class GoogleAuthProvider{} export class OAuthProvider{} export class FacebookAuthProvider{}
function user(){const uid=globalThis.__fixtureNextUser||'fixture-owner';return {uid,email:uid+'@example.test',emailVerified:true,providerData:[{providerId:'google.com'}],phone:false,async reload(){},async getIdToken(){return this.uid+(this.phone?':phone':':email');}};}
export async function signInWithPopup(a){a.currentUser=user();listener(a.currentUser);return {user:a.currentUser};}
export async function signInWithEmailAndPassword(a){return signInWithPopup(a);}
export async function signOut(a){a.currentUser=null;listener(null);}
export class RecaptchaVerifier{constructor(a,id){this.host=document.getElementById(id);this.host.textContent='Fixture captcha';}clear(){this.host.textContent='';}}
export class PhoneAuthProvider{async verifyPhoneNumber(){return 'fixture-otp-id';}static credential(id,code){if(id!=='fixture-otp-id'||code!=='123456')throw Error('Fixture OTP mismatch');return {id,code};}}
export async function linkWithCredential(u){u.phone=true;u.providerData.push({providerId:'phone'});return {user:u};}
export async function updatePhoneNumber(u){u.phone=true;}
`;
const uid='fixture-owner',voucher='Abcdefghijklmnopqrstuv',now=Date.UTC(2026,11,4,10,0),stepIds=['photo','selfie','phone','identity','location'];
const location={countryCode:'ZA',address:'12 Example Road, KwaMashu, Durban, South Africa',area:'KwaMashu',city:'Durban',province:'KwaZulu-Natal',latitude:-29.7402,longitude:30.992,accuracyMeters:15,source:'owner_submitted_gps',locationVerified:false,reviewRequired:true,ownerAddressReceipt:'fixture-signed-address'};
const placeId='ovt_'+'a'.repeat(64);
function fixture(approved=false){
 return {account:approved?{uid,category:'spaza',businessType:'spaza_shop',shopName:'Example General Dealer',address:location.address,phone:'+27712345678',approvalStatus:'approved',listingStatus:'active',companyName:'',registrationNumber:''}:null,
  completed:new Set(approved?stepIds:[]),submitted:approved,legalType:'individual',voucher:null,cancelled:false,requests:[],approved};
}
function registrationProgress(f){
 const steps=stepIds.map(id=>({id,complete:f.completed.has(id)})),complete=steps.every(s=>s.complete);
 return {steps,completed:steps.filter(s=>s.complete).length,total:steps.length,readyToSubmit:complete&&!f.submitted,submitted:f.submitted,status:f.approved?'approved':f.submitted?'pending_review':'in_progress'};
}
function billing(f,owner){
 return {sellerUid:owner,shopName:f.account?.shopName||'',paymentVerified:f.approved,accessActive:f.approved,status:f.approved?'paid':'not_subscribed',renewalStatus:f.approved?'active':'not_started',paidThrough:f.approved?now+86400000*20:null,nextBillingAt:f.approved?now+86400000*20:null,nextBillAmountCents:f.approved?9900:null,paymentRequiredCents:null,transactions:f.approved?[{reference:'fixture-live-receipt',kind:'membership',status:'paid',paymentVerified:true,environment:'live',currency:'ZAR',amountCents:9900,date:now},{reference:'fixture-test-payment',status:'paid',paymentVerified:true,environment:'test',currency:'ZAR',amountCents:9900}]:[]};
}
function listing(f,owner){return {sellerUid:owner,termsVersion:'enhanced-listing-card-verification-v1-20261203',verificationCents:1000,monthlyCents:9900,currency:'ZAR',checkoutAvailable:false,canCancel:f.approved&&!f.cancelled,credit:f.voucher?{status:'pending_verification',active:false,months:12}:null,activePaidListing:f.approved?{active:true,endsAt:now+86400000*20}:null,billing:f.approved?{status:f.cancelled?'cancelled':'active',automaticRenewal:!f.cancelled,refundStatus:'processed'}:null};}
function actionResult(f,owner,action,data,token){
 f.requests.push({action,data,owner});if(token.endsWith(':phone'))f.completed.add('phone');
 if(owner!==uid){if(action==='account_directory_read')return {schema:1,uid:owner,sellerAccount:null,canApplySeller:true};throw Error('Other owner attempted account action: '+action);}
 switch(action){
 case 'account_directory_read':return {schema:1,uid:owner,sellerAccount:f.account,sellerUsable:!!f.account,canApplySeller:!f.account};
 case 'seller_owner_address_preview':assert.equal(data.confirmedOnSite,true);assert.equal(data.locationConsent,true);assert.equal(data.province,location.province);assert.equal(data.latitude,location.latitude);assert.equal(data.longitude,location.longitude);return {selection:location};
 case 'seller_directory_claim_by_id':assert.equal(data.placeId,placeId);return {claim:{provider:'overture_maps',placeId,name:'New Fixture Market',displayAddress:location.address,claimSelection:'fixture-signed-claim'}};
 case 'seller_register':
  assert(!f.account);assert.equal(data.category,'spaza');assert.equal(data.businessType,'spaza_shop');assert.equal(data.phone,'+27712345678');assert.equal(data.ownerAddressReceipt,location.ownerAddressReceipt);assert.equal(data.directoryClaimSelection,'fixture-signed-claim');assert.deepEqual(data.directoryClaimAnswers,{authorized:true,canProvideEvidence:true,canVerifyContact:true});
  assert.equal(data.whatsappConsent,false);assert.equal(data.consent,true);assert.equal(data.locationConsent,true);
  f.account={uid:owner,category:data.category,businessType:data.businessType,shopName:data.shopName,address:location.address,phone:data.phone,approvalStatus:'pending',listingStatus:'not_listed',companyName:'',registrationNumber:''};f.completed.add('location');return {registered:true};
 case 'seller_onboarding':return {legalType:f.legalType,registrationProgress:registrationProgress(f),phoneVerified:f.completed.has('phone')};
 case 'shop_front_submit':assert.equal(data.consent,true);assert(data.imageBase64.length>100);f.completed.add('photo');return {saved:true};
 case 'verification_selfie':assert.equal(data.consent,true);assert(data.imageBase64.length>100);f.completed.add('selfie');return {status:'pending_review'};
 case 'seller_identity_submit':assert.equal(data.consent,true);assert.equal(data.kind,'id');assert.equal(data.documentNumber,'fixture-id-number');assert(data.imageBase64.length>100);f.completed.add('identity');return {saved:true};
 case 'seller_onboarding_complete':assert(stepIds.every(id=>f.completed.has(id)));assert.deepEqual(data,{nbcInviteCode:voucher,nbcReferralConfirmed:true});f.voucher=data.nbcInviteCode;f.submitted=true;return {registrationProgress:registrationProgress(f)};
 case 'seller_billing_overview':return billing(f,owner);
 case 'enhanced_listing_status':return listing(f,owner);
 case 'enhanced_listing_cancel':assert(f.approved&&!f.cancelled);f.cancelled=true;return {cancelled:true};
 case 'seller_billing_statement':return {seller:{sellerUid:owner},entries:f.approved?[{id:'invoice-fixture-2026-12',ownerUid:owner,kind:'subscription_invoice',debitCents:9900,paidCents:9900,createdAt:now,description:'Recorded subscription invoice'},{id:'another-owner',ownerUid:'another',kind:'subscription_invoice',debitCents:9900}]:[]};
 default:throw Error('Unexpected fixture action: '+action);
 }
}
async function makePage(browser,origin,width,f){
 const ctx=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce',permissions:['camera','geolocation'],geolocation:{latitude:location.latitude,longitude:location.longitude,accuracy:15}});
 const page=await ctx.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const req=route.request(),url=req.url();
  if(url.startsWith(origin+'/'))return route.continue();
  const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'POST, GET, OPTIONS'};
  if(url.startsWith('https://www.gstatic.com/firebasejs/')&&url.endsWith('/firebase-app.js'))return route.fulfill({status:200,headers,contentType:'application/javascript',body:appSource});
  if(url.startsWith('https://www.gstatic.com/firebasejs/')&&url.endsWith('/firebase-auth.js'))return route.fulfill({status:200,headers,contentType:'application/javascript',body:authSource});
  if(url.startsWith('https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/')){
   const u=new URL(url);assert.equal(u.pathname,'/teyzaPlaces/shopper-discover.php');assert.equal(u.searchParams.get('q'),'New Fixture Market');return route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify({ok:true,provider:'overture_maps',entries:[{origin:'overture_maps',placeId,name:'New Fixture Market',address:location.address}]})});
  }
  if(url==='https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaMobile'){
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   try{const token=(req.headers().authorization||'').replace(/^Bearer /,''),owner=token.split(':')[0],{action,data}=req.postDataJSON();const result=actionResult(f,owner,action,data,token);return route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify({ok:true,...result})});}
   catch(e){errors.push(e.message);return route.fulfill({status:400,headers,contentType:'application/json',body:JSON.stringify({ok:false,error:'Fixture action failed'})});}
  }
  errors.push('Unexpected external request: '+url);return route.abort();
 });
 return {page,ctx,errors};
}
async function checkLayout(page,label){
 const v=await page.evaluate(()=>({w:innerWidth,scroll:document.documentElement.scrollWidth,headings:[...document.querySelectorAll('h1')].filter(h=>h.getClientRects().length).length}));
 assert(v.scroll<=v.w+2,label+' horizontal overflow '+JSON.stringify(v));assert.equal(v.headings,1,label+' visible h1');
}
async function nav(page,id){await page.locator('#navigation [data-view="'+id+'"]').click();await page.locator('#'+id).waitFor();}
async function waitReady(page){await page.waitForFunction(()=>!document.getElementById('refresh').disabled&&!document.getElementById('workspace').hidden);}
async function main(){
 fs.mkdirSync(output,{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
 try{
  for(const width of [320,390,1365]){
   const f=fixture(true),{page,ctx,errors}=await makePage(browser,origin,width,f);
   try{
    await page.goto(origin+'/business-register.html');await page.locator('#google').waitFor();await checkLayout(page,'Login '+width);await page.screenshot({path:path.join(output,'business-account-login-'+width+'.png'),fullPage:true,animations:'disabled'});
    await page.locator('#google').click();await page.waitForFunction(()=>document.getElementById('overviewName').textContent==='Example General Dealer'&&document.getElementById('overviewSelling').textContent==='Paid selling membership');await waitReady(page);
    await checkLayout(page,'Overview '+width);await page.screenshot({path:path.join(output,'business-account-overview-'+width+'.png'),fullPage:true,animations:'disabled'});
    await nav(page,'registration');assert(await page.locator('#photoStep').isHidden());assert(await page.locator('#selfieStep').isHidden());assert(await page.locator('#submitStep').isHidden());
    await nav(page,'plans');assert(await page.locator('#listingUpgrade').isHidden());assert(await page.locator('#sellingManage').isVisible());assert(await page.locator('#listingCancel').isVisible());await checkLayout(page,'Plans '+width);await page.screenshot({path:path.join(output,'business-account-plans-'+width+'.png'),fullPage:true,animations:'disabled'});
    if(width===390){page.once('dialog',d=>d.accept());await page.locator('#listingCancel').click();await page.waitForFunction(()=>document.getElementById('listingCancel').hidden);assert(f.cancelled);assert((await page.locator('#listingDetails').textContent()).includes('Paid enhanced listing'));}
    await nav(page,'invoices');await page.locator('#loadDocuments').click();await page.waitForFunction(()=>document.getElementById('documentList').textContent.includes('fixture-live-receipt'));await waitReady(page);
    const list=await page.locator('#documentList').textContent();assert(list.includes('invoice-fixture-2026-12')&&!list.includes('another-owner')&&!list.includes('fixture-test-payment'));await page.locator('#documentList button').first().click();
    assert((await page.locator('#printContent').textContent()).includes('Recorded subscription invoice'));await checkLayout(page,'Invoices '+width);await page.screenshot({path:path.join(output,'business-account-invoices-'+width+'.png'),fullPage:true,animations:'disabled'});
    await page.locator('#logout').click();await page.locator('#login').waitFor();await page.evaluate(()=>globalThis.__fixtureNextUser='fixture-other');await page.locator('#google').click();await page.locator('#newRegistration').waitFor();
    assert(!(await page.locator('#overviewDetails').textContent()).includes('Example General Dealer'));assert.equal(await page.locator('#documentList').textContent(),'');assert.deepEqual(errors,[]);
   }finally{await ctx.close();}
  }
  const f=fixture(false),{page,ctx,errors}=await makePage(browser,origin,390,f);
  try{
   await page.goto(origin+'/business-register.html#'+voucher);await page.locator('#google').click();await page.locator('#newRegistration').waitFor();await waitReady(page);
   assert(!page.url().includes(voucher));await page.locator('#shopName').fill('New Fixture Market');await page.locator('#registerForm input[name=phone]').fill('0712345678');
   const address=page.locator('#newAddress');await address.getByRole('textbox',{name:/Full business address/}).fill(location.address);await address.getByRole('textbox',{name:'Suburb or township'}).fill(location.area);await address.getByRole('textbox',{name:'Town or city'}).fill(location.city);await address.getByRole('combobox').selectOption(location.province);await address.getByRole('checkbox').check();await address.getByRole('button',{name:'Use my current shop location'}).click();await page.getByText(/Address and GPS captured for Admin review/).waitFor();await waitReady(page);
   await page.locator('#registerForm input[name=listedOnDirectory][value=yes]').check();await page.locator('#registerForm input[name=consent]').check();await page.locator('#registerForm input[name=locationConsent]').check();
   await checkLayout(page,'New registration 390');await page.screenshot({path:path.join(output,'business-account-register-390.png'),fullPage:true,animations:'disabled'});
   await page.getByRole('button',{name:'Find my existing business'}).click();await page.getByRole('button',{name:/New Fixture Market/}).click();await page.locator('#claimSelection').waitFor();await waitReady(page);
   for(const name of ['authorized','canProvideEvidence','canVerifyContact'])await page.locator('#registerForm input[name='+name+']').check();
   await page.locator('#registerSave').click();await page.locator('#photoStep').waitFor();await waitReady(page);
   const image=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=80;c.height=80;const x=c.getContext('2d');x.fillStyle='green';x.fillRect(0,0,80,80);return c.toDataURL('image/png').split(',')[1];}),'base64');
   await page.locator('#shopPhoto').setInputFiles({name:'fixture-shop.png',mimeType:'image/png',buffer:image});await page.locator('#photoForm input[type=checkbox]').check();await page.locator('#photoForm button').click();await page.locator('#photoStep').waitFor({state:'hidden'});await waitReady(page);
   await page.locator('#openCamera').click();await page.waitForFunction(()=>document.getElementById('camera').videoWidth>0&&!document.getElementById('capture').disabled);await page.locator('#capture').click();await page.locator('#selfieForm input[type=checkbox]').check();await page.locator('#saveSelfie').click();await page.locator('#selfieStep').waitFor({state:'hidden'});await waitReady(page);
   await page.locator('#sendOtp').click();await page.locator('#otpForm').waitFor();await waitReady(page);await page.locator('#otp').fill('123456');await page.locator('#otpForm button').click();await page.locator('#phoneStep').waitFor({state:'hidden'});await waitReady(page);
   await page.locator('#documentNumber').fill('fixture-id-number');await page.locator('#identityPhoto').setInputFiles({name:'fixture-id.png',mimeType:'image/png',buffer:image});await page.locator('#identityForm input[type=checkbox]').check();await page.locator('#identityForm button').click();await page.locator('#submitStep').waitFor();await waitReady(page);
   assert.equal(await page.locator('#voucher').inputValue(),voucher);await page.locator('#voucherConsent').check();await checkLayout(page,'Review 390');await page.screenshot({path:path.join(output,'business-account-review-390.png'),fullPage:true,animations:'disabled'});
   await page.locator('#complete').click();await page.waitForFunction(()=>document.getElementById('reviewStatus').textContent.includes('Submitted for Admin review'));assert(f.submitted);assert.equal(f.voucher,voucher);
   assert(!f.requests.some(x=>/billing_checkout|enhanced_listing_checkout|order_|chat_|catalogue_/.test(x.action)));assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
  console.log('Business portal passed desktop/mobile layout, account isolation, complete synthetic registration, independent directory claim, GPS, camera/OTP, voucher, cancellation and invoice checks. Zero live requests.');
 }finally{await browser.close();server.close();}
}
main().catch(e=>{server.close();console.error(e.stack||e.message);process.exitCode=1;});
