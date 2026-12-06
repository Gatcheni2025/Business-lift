// Combined candidate browser stage. Not imported by the deployed pilot.
// Mounted only after an authenticated, server-configured synthetic-only
// evidence service is ready. Never infer readiness from a browser setting.
const prefix='/api/registration/v1/identity-pilot/evidence-location';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const place=x=>typeof x==='string'&&/^ovt_[a-f0-9]{64}$/.test(x);
const slots=['selfie','frontage','legal'];
const MAX=10*1024*1024;
export function checkedDraft(x){
 if(x?.schema!==1||x.status!=='private_verification_draft'||x.registrationCreated!==false||x.merchantAccess!==false||
    !['company','individual'].includes(x.legalType)||typeof x.province!=='string'||!Array.isArray(x.assets)||x.assets.length>3||
    new Set(x.assets.map(a=>a.slot)).size!==x.assets.length||
    x.assets.some(a=>!a||!slots.includes(a.slot)||
     !(a.slot==='selfie'?a.kind==='selfie':a.slot==='frontage'?a.kind==='shop_front':
       x.legalType==='company'?a.kind==='company_registration':['id','passport'].includes(a.kind)))||
    (x.location!==null&&(!x.location||x.location.reviewRequired!==true||!['existing','new'].includes(x.location.kind)||
      (x.location.kind==='existing'?!place(x.location.placeId):x.location.placeId!==null)||x.assets.length!==3)))
  throw Error('Private verification status unavailable.');
 return x;
}
export function checkedSearch(x){
 if(x?.schema!==1||x.status!=='directory_suggestions'||!uuid(x.searchId)||x.reviewRequired!==true||x.locationReviewRequired!==true||
    !Array.isArray(x.candidates)||x.candidates.length>12||new Set(x.candidates.map(a=>a.placeId)).size!==x.candidates.length||
    x.candidates.some(a=>!a||!place(a.placeId)||typeof a.name!=='string'||!a.name.trim()||a.name.length>250||
      typeof a.address!=='string'||a.address.length>250||!Number.isInteger(a.distanceM)||a.distanceM<0||a.distanceM>1000||typeof a.suggested!=='boolean'))
  throw Error('Directory search could not be confirmed.');
 return x;
}
export function createEvidenceLocationApi({fetchImpl=globalThis.fetch,session,invitation,clock=Date.now}={}){
 async function call(action,body,upload=null){
  const user=session?.(),key=invitation?.();
  if(!user?.uid||!key||!/^[a-f0-9]{64}$/.test(key))throw Error('Sign in to the private pilot.');
  const token=await user.getIdToken(),uid=user.uid;
  if(session()?.uid!==uid||invitation?.()!==key)throw Error('Your session changed.');
  const headers={'X-Teyza-Pilot-Key':key,Authorization:'Bearer '+token,Accept:'application/json'};
  let init={method:action==='readiness'?'GET':'POST',cache:'no-store',credentials:'omit',redirect:'error',headers};
  if(upload){
   if(!['image/jpeg','image/png'].includes(upload.file?.type)||!Number.isSafeInteger(upload.file?.size)||upload.file.size<1||upload.file.size>MAX||
      !slots.includes(upload.slot)||upload.consent!==true)throw Error('Choose a JPEG or PNG up to 10 MB.');
   Object.assign(headers,{'Content-Type':upload.file.type,'X-Teyza-Evidence-Slot':upload.slot,'X-Teyza-Evidence-Kind':upload.kind,'X-Teyza-Evidence-Consent':'true'});
   init.body=upload.file; // raw image only, no original filename
  }else if(action!=='readiness'){headers['Content-Type']='application/json';init.body=JSON.stringify(body||{});}
  const response=await fetchImpl(prefix+'/'+action,init);
  if(session()?.uid!==uid||invitation?.()!==key)throw Error('Your session changed.');
  if(!response.ok)throw Error(response.status===409?'Your draft changed. Refresh your progress.':response.status===429?'Too many requests. Try again later.':'Private verification is unavailable.');
  return response.json();
 }
 async function readiness(){
  const r=await call('readiness');
  if(r?.schema!==1||r.enabled!==true||r.syntheticOnly!==true||r.publicRegistrationEnabled!==false||
     !Number.isSafeInteger(r.expiresAt)||r.expiresAt<=clock())throw Error('Private synthetic verification is not open.');
  return true;
 }
 // Recheck server gate before each action. Do not permit real personal
 // evidence on the candidate route even if the server later changes mode.
 async function gated(action,body,upload){return call(action,body,upload);}
 return {readiness,status:async()=>checkedDraft(await gated('status',{})),
  sample:async slot=>{const r=await gated('sample',{slot});if(r?.schema!==1||r.syntheticOnly!==true||r.slot!==slot||r.mime!=='image/png'||typeof r.base64!=='string'||r.base64.length>90000)throw Error('Test sample unavailable.');return new Blob([Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0))],{type:r.mime});},
  upload:async(file,slot,kind,consent)=>checkedDraft(await gated('upload',null,{file,slot,kind,consent})),
  search:async location=>checkedSearch(await gated('search',{location})),
  saveClaim:async(searchId,kind,placeId,ownerAuthorityDeclared)=>checkedDraft(await gated('claim',{searchId,kind,placeId,ownerAuthorityDeclared}))};
}
export async function mountEvidenceLocationStage(container,{api,geolocation=globalThis.navigator?.geolocation,clock=Date.now,onStage=()=>{}}={}){
 if(!container||!api)throw Error('Private evidence stage dependencies required.');
 await api.readiness();
 const doc=container.ownerDocument;
 const el=(tag,text,parent=container)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;parent.append(n);return n;};
 let draft=checkedDraft(await api.status()),busy=false;
 function render(){
  container.replaceChildren();
  onStage(draft.assets.length===3?5:4);
  el('p','Private pilot — only built-in synthetic samples can be uploaded. Do not provide real identity documents or photographs.').className='help';
  el('h3','Photographs and verification documents');
  const notice=el('p','');notice.setAttribute('role','status');
  const report=text=>{notice.textContent=text;};
  async function run(action){
   if(busy)return;busy=true;
   const controls=[...container.querySelectorAll('button,input,select')].map(n=>[n,n.disabled]);
   controls.forEach(([n])=>n.disabled=true);
   try{await action();}catch{report('The private verification step could not be completed. Check the details or refresh your saved progress.');}
   finally{busy=false;controls.forEach(([n,disabled])=>{if(n.isConnected)n.disabled=disabled;});}
  }
  function field(parent,label,type){const l=el('label',label,parent),i=el('input',undefined,l);i.type=type;return i;}
  const names={selfie:'Owner selfie',frontage:'Shop / business premises',legal:draft.legalType==='company'?'Company registration document':'Identity document'};
  for(const slot of slots){
   const card=el('section',undefined);el('h4',names[slot],card);
   const saved=draft.assets.find(x=>x.slot===slot);
   el('p',saved?'Sample received and saved privately.':'Sample required.',card);
   let kind=slot==='selfie'?'selfie':slot==='frontage'?'shop_front':'company_registration';
   let choice;
   if(slot==='legal'&&draft.legalType==='individual'){
    const l=el('label','Document type',card);choice=el('select',undefined,l);
    for(const [v,label] of [['id','Mock identity document'],['passport','Mock passport']]){const o=el('option',label,choice);o.value=v;}
    if(saved)choice.value=saved.kind;
   }
   const consent=field(card,'I consent to private storage of this built-in test sample.','checkbox');
   const send=el('button',saved?'Replace test sample':'Use test sample',card);send.type='button';send.className='primary block';send.addEventListener('click',()=>void run(async()=>{
    if(!consent.checked){report('Confirm consent for the test sample.');return;}
    const sample=await api.sample(slot);
    draft=checkedDraft(await api.upload(sample,slot,choice?choice.value:kind,true));
    render();
   }));
  }
  if(draft.assets.length!==3){el('p','Complete all three samples to continue to location.');return;}
  el('h3','Confirm your business location');
  el('p','Be at the business premises, or use the fixed synthetic test location below. The address and GPS reading require independent Admin review. Do not enter a private home address for this test.');
  if(draft.location)el('p','A '+(draft.location.kind==='existing'?'business claim':'new business location')+' request is recorded for review. It is not approved.');
  el('p','Province: '+draft.province);
  const address=field(container,'Street address','text'),area=field(container,'Suburb / township','text'),city=field(container,'Town / city','text');
  address.maxLength=240;area.maxLength=100;city.maxLength=100;
  const onsite=field(container,'I confirm I am at the business premises.','checkbox');
  const publication=field(container,'I consent to testing this location privately. Nothing will be published by this pilot.','checkbox');
  const search=el('button','Use my location and find my business');search.type='button';
  const results=el('section',undefined);
  const test=el('button','Use fixed synthetic test location');test.type='button';test.className='secondary block';
  search.className='primary block';
  async function find(useFixture){
   if(!publication.checked){report('Confirm the location consent.');return;}
   if(useFixture&&draft.province!=='KwaZulu-Natal'){report('The built-in test location is in KwaZulu-Natal. Use your business location instead.');return;}
   if(!useFixture&&(!onsite.checked||[address,area,city].some(x=>x.value.trim().length<2))){report('Enter the address and confirm you are at your business.');return;}
   if(!useFixture&&!geolocation)throw Error('Location unavailable');
   const pos=useFixture?{coords:{latitude:-29.8587,longitude:31.0218,accuracy:20},timestamp:clock()}:await new Promise((resolve,reject)=>geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,maximumAge:0,timeout:20000}));
   const c=pos.coords;
   if(!Number.isFinite(c.accuracy)||c.accuracy<=0||c.accuracy>100){report('Location accuracy must be within 100 metres. Move to a clear area and try again.');return;}
   const found=checkedSearch(await api.search({latitude:c.latitude,longitude:c.longitude,accuracyM:c.accuracy,capturedAt:Math.trunc(pos.timestamp||clock()),
    address:useFixture?'Synthetic acceptance address':address.value.trim(),area:useFixture?'Synthetic test area':area.value.trim(),city:useFixture?'Durban':city.value.trim(),onSiteDeclared:true,locationPublicationConsent:true}));
   results.replaceChildren();
   el('h4',found.candidates.length?'Is this your business?':'No matching business found nearby',results);
   el('p','All claims and new businesses require Admin ownership and duplicate review. Test selections are not real claims or publishable registrations.',results);
   const authority=field(results,useFixture?'I confirm this is a synthetic claim test only.':'I am authorised to represent this business.','checkbox');
   function select(kind,id){return run(async()=>{if(!authority.checked){report('Confirm your authority to represent the business first.');return;}
    draft=checkedDraft(await api.saveClaim(found.searchId,kind,id,true));render();});}
   for(const row of found.candidates){
    const card=el('article',undefined,results);el('p',row.suggested?'Possible match nearby':'Nearby business',card);
    el('h4',row.name,card);el('p',[row.address,row.distanceM+' m away'].filter(Boolean).join(' · '),card);
    const b=el('button','Claim my business',card);b.type='button';b.addEventListener('click',()=>void select('existing',row.placeId));
   }
   const fresh=el('button','My business is not listed',results);fresh.type='button';fresh.addEventListener('click',()=>void select('new',null));
  }
  search.addEventListener('click',()=>void run(()=>find(false)));
  test.addEventListener('click',()=>void run(()=>find(true)));
 }
 render();
}
