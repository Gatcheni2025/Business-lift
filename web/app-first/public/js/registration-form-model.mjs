// Browser presentation only. Never construct persisted verification proofs here.
export const steps=Object.freeze(['account','phone','whatsapp','business','selfie','frontage','documents','location','services','membership','verification']);
export const businessTypes=Object.freeze({"spaza":["spaza_shop","tuck_shop","mini_market","general_dealer","small_grocery","fruit_vegetables","butchery","bakery","takeaway","restaurant","cafe","clothing_shop","hardware_store","cellphone_shop","furniture_store","electronics_shop","beauty_products_shop","household_goods_shop","sporting_goods_shop","stationery_shop","agricultural_products_shop","automotive_parts_shop","building_supplies_shop","food_products_shop","other_product_seller"],"retail":["manufacturing_food","manufacturing_clothing","manufacturing_furniture","manufacturing_building_materials","manufacturing_metal","manufacturing_packaging","manufacturing_household","manufacturing_other","salon","barber","beauty_nails","tailoring","laundry","upholstery","car_wash","mechanic","tyre_repair","phone_repair","printing","cleaning","plumber","electrician","building","photography","catering","professional_services","financial_services","tech_services","logistics","education_training","health_wellness","agriculture","events","accommodation","other_services"],"wholesale":["wholesale_supplier"]});
export const provinces=Object.freeze(['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']);
export const capabilities=Object.freeze(['identity','primarySms','secondarySms','privateEvidence','location','claim','voucher','cardVerification','adminReview','submission','ownerStatus']);
export const registrationPrefix='/api/registration/v1';
export const termsVersion='enhanced-listing-card-verification-v1-20261203';
export function registrationGateReady(value){
 return value?.schema===1&&value.enabled===true&&capabilities.every(key=>value.capabilities?.[key]===true);
}
export function normalizeMobile(value){
 const number=String(value??'').trim().replace(/[\s()-]/g,'').replace(/^0/,'+27');
 if(!/^\+27[1-9]\d{8}$/.test(number))throw Error('Enter a valid South African mobile number.');
 return number;
}
export function safeCheckout(value){
 try{
  const u=new URL(value);
  return u.protocol==='https:'&&u.hostname==='checkout.paystack.com'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.pathname.length>1?u.href:null;
 }catch{return null;}
}
export function selectedFile(file){
 if(!file||!['image/jpeg','image/png'].includes(file.type)||!Number.isSafeInteger(file.size)||file.size<1||file.size>10*1024*1024)throw Error('Choose a JPEG or PNG image up to 10 MB.');
 return file;
}
export function serviceNames(value){
 const parts=String(value??'').split(/[,\n]/).map(s=>s.trim()).filter(Boolean);
 if(parts.length<1||parts.length>20||parts.some(s=>s.length<2||s.length>80)||new Set(parts.map(s=>s.toLowerCase())).size!==parts.length)throw Error('Enter 1–20 different services or products (2–80 characters each).');
 return parts;
}
export function businessPayload(value){
 const name=String(value.name??'').trim(),companyName=String(value.companyName??'').trim(),registrationNumber=String(value.registrationNumber??'').trim();
 if(name.length<2||name.length>120||!Object.hasOwn(businessTypes,value.category)||!businessTypes[value.category].includes(value.businessType)||
 !provinces.includes(value.province)||!['individual','company'].includes(value.legalType)||value.termsAccepted!==true||value.locationPublicationConsent!==true||
 value.legalType==='company'&&(companyName.length<2||companyName.length>160||registrationNumber.length<2||registrationNumber.length>50))throw Error('Complete your business details and consent choices.');
 return {name,category:value.category,businessType:value.businessType,province:value.province,legalType:value.legalType,
 ...(value.legalType==='company'?{companyName,registrationNumber}:{}),termsAccepted:true,locationPublicationConsent:true};
}
export function planPayload(value){
 if(!['voucher','request_voucher','card'].includes(value.mode))throw Error('Choose a voucher or card verification option.');
 if(value.listingAccepted!==true)throw Error('Confirm the business listing terms.');
 // No prices, entitlement or provider verification proof is supplied by the browser.
 return {mode:value.mode,listingAccepted:true,sellingInterest:value.sellingInterest===true,advertisingInterest:value.advertisingInterest===true};
}
export function checkedSnapshot(value){
 if(!value||typeof value.registrationId!=='string'||!(/^[A-Za-z0-9_.:-]{1,160}$/).test(value.registrationId)||!Number.isSafeInteger(value.revision)||value.revision<1)throw Error('Registration progress could not be verified.');
 return value;
}
const routes=new Set(['draft','progress','step/whatsapp','step/business','step/selfie','step/frontage','step/documents','step/location','step/services','step/membership','phone/permit','phone/bind','phone/confirm','location/search','voucher/redeem','voucher/request','card/start','card/reconcile','submit','receipt']);
export function createRegistrationApi({fetchImpl=globalThis.fetch,getSession}={}){
 let ready=false;
 async function gate(){
  ready=false;
  try{
   const r=await fetchImpl(registrationPrefix+'/readiness',{method:'GET',redirect:'error',cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}});
   if(r.ok)ready=registrationGateReady(await r.json());
  }catch{/* Unavailable is a blocked gate. */}
  return ready;
 }
 async function request(route,{method='POST',body}={}){
  if(!ready||!routes.has(route))throw Error('Secure registration is not available.');
  if(!['GET','POST'].includes(method)||method==='GET'&&body!==undefined)throw Error('Invalid registration request.');
  const user=getSession?.(),uid=user?.uid;
  if(!uid)throw Error('Sign in with your original account to continue.');
  const token=await user.getIdToken();
  if(getSession()?.uid!==uid)throw Error('Your account changed. Sign in again.');
  const headers={Accept:'application/json',Authorization:'Bearer '+token};
  const multipart=typeof FormData!=='undefined'&&body instanceof FormData;
  if(body!==undefined&&!multipart)headers['Content-Type']='application/json';
  const response=await fetchImpl(registrationPrefix+'/'+route,{method,redirect:'error',cache:'no-store',credentials:'same-origin',headers,
   ...(body===undefined?{}:{body:multipart?body:JSON.stringify(body)})});
  if(getSession()?.uid!==uid)throw Error('Your account changed. Sign in again.');
  if(!response.ok){
   if(response.status===401||response.status===403)throw Error('Your identity or session could not be verified. Sign in again with your original account.');
   if(response.status===409)throw Error('Your registration has changed or requires review. Refresh your status.');
   if(response.status===429)throw Error('Too many attempts. Please try again later.');
   if(response.status===400||response.status===422)throw Error('The submitted information could not be verified. Check the details and try again.');
   throw Error('The secure registration service is temporarily unavailable.');
  }
  const data=await response.json();
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Unexpected registration response.');
  return data;
 }
 return {gate,request};
}

// Only the original provider is carried across the app handoff. No token,
// owner identifier, approval status, voucher or document is in the URL.
export function registrationHandoffLinks(provider,{userAgent='',platform='',maxTouchPoints=0}={}){
 if(!['google','apple','facebook'].includes(provider))return null;
 const app='teyza://open/business-registration/login?provider='+provider;
 const android='https://teyza.co.za/a.html',iphone='https://teyza.co.za/i.html';
 const device=/Android/i.test(userAgent)?'android':/iPhone|iPad|iPod/i.test(userAgent)||(platform==='MacIntel'&&maxTouchPoints>1)?'ios':'desktop';
 const store=device==='android'?android:device==='ios'?iphone:null;
 const manualApp=device==='android'?'intent://open/business-registration/login?provider='+provider+'#Intent;scheme=teyza;package=com.asiyedriver.asiye;S.browser_fallback_url='+encodeURIComponent(android)+';end':app;
 return {device,app,manualApp,store,android,iphone};
}
// Browsers cannot reliably inspect installed apps. Try the registered scheme,
// then fall back only if this page stayed visible. A real user-gesture link
// remains available when a browser blocks automatic scheme navigation.
export function startRegistrationHandoff(links,{doc=globalThis.document,win=globalThis.window,stillCurrent=()=>true,navigate=url=>win.location.assign(url),schedule=(fn,ms)=>win.setTimeout(fn,ms),clear=id=>win.clearTimeout(id),now=Date.now,delay=750,fallbackDelay=3000}={}){
 if(!links?.store||!doc||!win)return ()=>{};
 let stopped=false,launchTimer=null,fallbackTimer=null;
 const cancel=()=>{
  if(stopped)return;
  stopped=true;
  if(launchTimer!==null)clear(launchTimer);
  if(fallbackTimer!==null)clear(fallbackTimer);
  doc.removeEventListener('visibilitychange',visibility);
  win.removeEventListener('pagehide',cancel);
 };
 function visibility(){if(doc.visibilityState!=='visible')cancel();}
 function valid(){return !stopped&&doc.visibilityState==='visible'&&stillCurrent();}
 doc.addEventListener('visibilitychange',visibility);win.addEventListener('pagehide',cancel);
 launchTimer=schedule(()=>{
  if(!valid()){cancel();return;}
  const started=now();
  fallbackTimer=schedule(()=>{
   // A throttled timer that runs after the owner returns from another app
   // must not open a store. Require a current, uninterrupted page.
   if(!valid()||now()-started>fallbackDelay+1500){cancel();return;}
   cancel();navigate(links.store);
  },fallbackDelay);
  try{navigate(links.app);}catch{/* Continue to the official store fallback. */}
 },delay);
 return cancel;
}
