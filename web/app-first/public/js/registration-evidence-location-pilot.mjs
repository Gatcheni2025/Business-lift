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
 let readyUntil=0;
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
  readyUntil=0;
  const r=await call('readiness');
  if(r?.schema!==1||r.enabled!==true||r.syntheticOnly!==true||r.publicRegistrationEnabled!==false||
     !Number.isSafeInteger(r.expiresAt)||r.expiresAt<=clock())throw Error('Private synthetic verification is not open.');
  readyUntil=r.expiresAt;return true;
 }
 // The server rechecks its current invitation and identity on every action. Do not permit real personal
 // evidence on the candidate route even if the server later changes mode.
 async function gated(action,body,upload){if(clock()>=readyUntil)throw Error('Private synthetic verification is not open.');return call(action,body,upload);}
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
  el('p','This test uses a fixed public location in KwaZulu-Natal. No actual address or device GPS coordinates are collected. Nothing is published.');
  if(draft.location)el('p','Your synthetic '+(draft.location.kind==='existing'?'business claim':'new listing')+' request is saved. This is not an actual claim or approval.');
  el('p','Province: '+draft.province);
  const consent=field(container,'I consent to the fixed-location test.','checkbox');
  const test=el('button','Find nearby businesses at test location');test.type='button';test.className='primary block';
  const results=el('section',undefined);
  async function find(){
   if(!consent.checked){report('Confirm the test consent.');return;}
   if(draft.province!=='KwaZulu-Natal'){report('This private test location is in KwaZulu-Natal. Your business details are unchanged.');return;}
   const found=checkedSearch(await api.search({testFixture:true}));
   results.replaceChildren();
   el('h4',found.candidates.length?'Is this your business?':'No matching business found nearby',results);
   el('p','All claims and new businesses require Admin ownership and duplicate review. Test selections are not real claims or publishable registrations.',results);
   const authority=field(results,'I confirm this is a synthetic claim test only.','checkbox');
   function select(kind,id){return run(async()=>{if(!authority.checked){report('Confirm that this is a test claim first.');return;}
    draft=checkedDraft(await api.saveClaim(found.searchId,kind,id,true));render();});}
   for(const row of found.candidates){
    const card=el('article',undefined,results);el('p',row.suggested?'Possible match nearby':'Nearby business',card);
    el('h4',row.name,card);el('p',[row.address,row.distanceM+' m away'].filter(Boolean).join(' · '),card);
    const b=el('button','Claim my business',card);b.type='button';b.addEventListener('click',()=>void select('existing',row.placeId));
   }
   const fresh=el('button','My business is not listed',results);fresh.type='button';fresh.addEventListener('click',()=>void select('new',null));
  }
  test.addEventListener('click',()=>void run(find));
 }
 render();
}
