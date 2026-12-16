// Separate real verification candidate. Never import from synthetic-only pilot.
const prefix='/api/registration/v1/private-evidence';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const place=x=>typeof x==='string'&&/^ovt_[a-f0-9]{64}$/.test(x);
const slots=['selfie','frontage','legal'];
const MAX=10*1024*1024;
export function checkedDraft(x){
 if(x?.schema!==1||x.syntheticOnly!==false||x.status!=='private_verification_draft'||x.registrationCreated!==false||x.merchantAccess!==false||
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
export function createRealEvidenceApi({fetchImpl=globalThis.fetch,session,invitation,clock=Date.now}={}){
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
  if(r?.schema!==1||r.enabled!==true||r.syntheticOnly!==false||r.publicRegistrationEnabled!==false||
     !Number.isSafeInteger(r.expiresAt)||r.expiresAt<=clock())throw Error('Private real verification is not open.');
  readyUntil=r.expiresAt;return true;
 }
 // The server rechecks its current invitation and identity on every action. Do not permit real personal
 // evidence on the candidate route even if the server later changes mode.
 async function gated(action,body,upload){if(clock()>=readyUntil)throw Error('Private real verification is not open.');return call(action,body,upload);}
 return {readiness,status:async()=>checkedDraft(await gated('status',{})),
  upload:async(file,slot,kind,consent)=>checkedDraft(await gated('upload',null,{file,slot,kind,consent})),
  search:async location=>checkedSearch(await gated('search',{location})),
  saveClaim:async(searchId,kind,placeId,ownerAuthorityDeclared)=>checkedDraft(await gated('claim',{searchId,kind,placeId,ownerAuthorityDeclared})),
  reviewStatus:async()=>checkedReview(await gated('review-status',{})),
  submit:async()=>checkedReview(await gated('submit',{confirm:true})),
  withdraw:async()=>{const r=await gated('withdraw',{confirm:true});if(r?.withdrawn!==true||r.businessApproved!==false)throw Error('Withdrawal not confirmed.');readyUntil=0;return r;}};
}

function checkedReview(x){
 if(!x||!['draft','pending_review','evidence_accepted','needs_correction','rejected','context_changed'].includes(x.state)||
 !Number.isSafeInteger(x.revision)||x.revision<0||x.businessApproved!==false)throw Error('Private review status unavailable.');
 return x;
}
export function evidenceNextPage(draft){const i=slots.findIndex(slot=>!draft.assets.some(a=>a.slot===slot));return i>=0?i:draft.location?4:3;}
export async function mountRealEvidence(container,{api,geolocation=globalThis.navigator?.geolocation,onStage=()=>{},onHandoff=()=>{}}={}){
 if(!container||!api)throw Error('Private evidence dependencies required.');
 container.replaceChildren();
 await api.readiness();
 let draft=checkedDraft(await api.status()),review=checkedReview(await api.reviewStatus()),busy=false,page=review.state==='needs_correction'&&evidenceNextPage(draft)===4?3:evidenceNextPage(draft);
 const doc=container.ownerDocument;
 function el(tag,text,parent=container){const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;parent.append(n);return n;}
 function check(label,parent){const l=el('label',undefined,parent),i=el('input',undefined,l);i.type='checkbox';l.append(doc.createTextNode(' '+label));return i;}
 function button(label,parent,action){const b=el('button',label,parent);b.type='button';b.className='primary block';b.addEventListener('click',()=>void run(action));return b;}
 let notice;
 async function run(action){
  if(busy)return;busy=true;
  const controls=[...container.querySelectorAll('button,input,select')].map(n=>[n,n.disabled]);controls.forEach(([n])=>n.disabled=true);
  try{await action();}catch{if(notice?.isConnected)notice.textContent='The request was not confirmed. Check your details or refresh progress. Do not upload documents in the chat.';}
  finally{busy=false;controls.forEach(([n,disabled])=>{if(n.isConnected)n.disabled=disabled;});}
 }
 async function refresh(){draft=checkedDraft(await api.status());review=checkedReview(await api.reviewStatus());page=review.state==='needs_correction'&&evidenceNextPage(draft)===4?3:evidenceNextPage(draft);render();}
 function stepPage(n){page=Math.max(0,Math.min(n,evidenceNextPage(draft)));render();}
 function render(){
  container.replaceChildren();notice=el('p','');notice.setAttribute('role','status');
  const finalOnly=api.finalApprovalOnly===true;
  if(!finalOnly||!['pending_review','evidence_accepted'].includes(review.state)){el('h3','Private business verification');el('p','Your documents stay private and are used only to verify your business.');}
  if(['pending_review','evidence_accepted','rejected','context_changed'].includes(review.state)){
   const readyForMembership=review.state==='evidence_accepted'||(finalOnly&&review.state==='pending_review');
   onStage(readyForMembership?8:7);
   if(!finalOnly||!readyForMembership){
    el('p',({pending_review:'Awaiting independent Admin evidence review.',evidence_accepted:'Evidence review accepted. Business registration and membership are not yet complete.',rejected:'Your application was not approved. '+(review.reason||'Contact Teyza support.'),context_changed:'Your verification context changed. Contact Teyza support before continuing.'})[review.state]);
    button('Refresh review status',container,refresh);
   }
   if(readyForMembership&&typeof api.membershipStatus==='function'&&typeof api.chooseMembership==='function'){
    const panel=el('section'),panelTitle=el('h4','Choose your business listing',panel);
    const message=el('p','Checking membership availability.',panel);message.setAttribute('role','status');
    const choices=el('div',undefined,panel);
    const serviceDraft={selling:false,advertising:false,aboutBusiness:''};let savedMembership=null;
    function renderFinalForm(){
     choices.replaceChildren();panelTitle.textContent='Complete your application';message.textContent='Choose the Teyza services you would like to use. Your business listing is included; selling and advertising are optional.';
     onStage(9);
     const free=savedMembership?.state==='voucher_reserved';
     let aboutInput=null;
     if(finalOnly){
      const field=el('label','About the business',choices);field.className='field';
      aboutInput=el('textarea',undefined,field);aboutInput.rows=5;aboutInput.maxLength=1000;aboutInput.required=true;aboutInput.style.cssText='width:100%;min-height:110px;padding:12px;border:1px solid #c8ded5;border-radius:12px;font:inherit;resize:vertical';
      aboutInput.placeholder='Tell customers what you sell or what services you offer.';aboutInput.value=serviceDraft.aboutBusiness;
      aboutInput.addEventListener('input',()=>{serviceDraft.aboutBusiness=aboutInput.value;});
      el('p','This description will be shown publicly after approval. Keep private information and documents out of it.',choices);
     }
     const options=el('fieldset',undefined,choices);options.className='teyza-service-options';
     el('legend','Choose your Teyza services',options);
     function option(title,price,benefits){
      const label=el('label',undefined,options);label.className='teyza-service-option';
      const box=el('input',undefined,label);box.type='checkbox';box.setAttribute('aria-label',title);
      const copy=el('span',undefined,label);copy.className='teyza-service-copy';
      el('strong',title,copy);const priceEl=el('span',price,copy);priceEl.className='teyza-service-price';
      for(const benefit of benefits){const detail=el('span',benefit,copy);detail.className='teyza-service-benefit';}
      return {label,box};
     }
     const listing=option('Shop listing',free?'FREE for 12 months · R1,188 voucher':'R99 / month · selected listing plan',['Be discoverable by customers in your local area.','Show your business profile, contact details and verified location.']);
     if(free){const usual=el('s','R99 / month',listing.label.children[1]);usual.className='teyza-service-usual-price';}
     listing.box.checked=true;listing.box.disabled=true;
     const selling=option('Sell on Teyza','R99 / month · optional',['Add your own products, photos and prices in the Teyza App.','Receive customer orders and manage your sales.']);
     const advertising=option('Advertise on Teyza','R29 / 7 days · optional',['Promote your business, products and special offers.','Reach customers in your area and attract attention to your business.']);
     const all=option('All of the above','Listing + selling + advertising',['Use all three Teyza services to help customers discover, shop with and learn about your business.']);
     const summary=el('p','',choices);summary.className='teyza-service-summary';summary.setAttribute('role','status');
     selling.box.checked=serviceDraft.selling;advertising.box.checked=serviceDraft.advertising;
     function sync(){
      serviceDraft.selling=selling.box.checked;serviceDraft.advertising=advertising.box.checked;
      all.box.checked=serviceDraft.selling&&serviceDraft.advertising;
      for(const option of [listing,selling,advertising,all])option.label.setAttribute('data-selected',String(option.box.checked));
      const selected=['Shop listing',...(serviceDraft.selling?['Sell on Teyza']:[]),...(serviceDraft.advertising?['Advertise on Teyza']:[])];
      summary.textContent='Selected: '+selected.join(' · ')+(free?' | Due today for listing: R0.':' | Existing listing payment terms apply.');
     }
     selling.box.addEventListener('change',sync);advertising.box.addEventListener('change',sync);
     all.box.addEventListener('change',()=>{selling.box.checked=advertising.box.checked=all.box.checked;sync();});
     sync();
     el('p','Optional services are requests only. Selling and advertising require separate activation and payment approval after registration. No additional charge is authorised here.',choices);
     const agree=check('I accept the listing terms and confirm the business details are correct. Verification images stay private.',choices);
     button('Submit business application',choices,async()=>{
      if(!agree.checked){message.textContent='Confirm the declaration before submitting.';return;}
      const about=aboutInput?.value.trim().replace(/\s+/g,' ');
      if(aboutInput&&(!about||about.length<10||about.length>1000)){message.textContent='Enter 10–1,000 characters about the business.';aboutInput.focus();return;}
      sync();
      const services=['teyza:listing',...(serviceDraft.selling?['teyza:selling']:[]),...(serviceDraft.advertising?['teyza:advertising']:[])];
      const r=await api.finalSubmit(review.revision,services,about);showFinal(r,true);
     });
     if(free){const back=button('Previous step',choices,()=>{sync();showMembership(savedMembership,true);});back.className='secondary block wizard-back';}
    }
    function showFinal(r,newSubmission=false){
     onStage(r.state==='approved'?10:9,'status');panelTitle.textContent='Application status';choices.replaceChildren();
     if(r.state==='pending_review'&&r.membership?.paymentState==='card_required'){
      panelTitle.textContent='Verify your card · R0 today';
      message.textContent='Finish registration with Paystack. Only a verified card can go to final approval. No charge or hold today.';
      button('Verify card at R0',choices,async()=>{
       try{await api.startCard(r.membership.tier);}catch{message.textContent='Refresh to check verification. If you stopped during card setup, wait 10 minutes before trying again.';}
      });
      button('Refresh verification',choices,async()=>showFinal(await api.finalStatus()));
      return;
     }
     message.textContent=({pending_review:finalOnly?'Registration submitted successfully. You have completed all registration steps. Teyza will review your application and notify you of the decision.':'Application submitted. Waiting for independent final Admin approval.',approved:r.membershipActive?(r.mapPublicationPending?'Your business is approved and your listing membership is active. Map placement still needs verification.':'Your business is approved and your listing membership is active.'):'Approved. Listing activation is still pending.',needs_correction:'Admin requested a correction. '+(r.reason||''),rejected:'Application not approved. '+(r.reason||'Contact Teyza support.'),verification_expired:'Verification expired. Contact Teyza before restarting.',withdrawn:'Application withdrawn.',not_submitted:'No final application has been submitted.'})[r.state];
     if(finalOnly){panelTitle.textContent=r.state==='pending_review'?'Registration complete!':r.state==='approved'?'Welcome to Teyza':r.state==='needs_correction'?'Action required':'Application status';message.className='teyza-decision-status';}
     if(r.state==='needs_correction'&&finalOnly)button('Update your application',choices,refresh);
     if(r.state==='approved'||(!finalOnly&&r.state==='pending_review')){for(const [label,url] of [['Download for Android','https://teyza.co.za/a.html'],['Download for iPhone','https://teyza.co.za/i.html']]){const a=el('a',label,choices);a.href=url;a.className='secondary block';}}
     if(finalOnly&&['pending_review','approved'].includes(r.state))onHandoff(choices,newSubmission);
     button('Refresh application status',choices,async()=>showFinal(await api.finalStatus()));
    }
    function showCard(p){
     if(p.state==='verification_refunded'){message.textContent='R10 verification refund confirmed. You can submit your application.';choices.replaceChildren();renderFinalForm();return;}
     if(p.checkoutUrl){const a=el('a','Continue to secure Paystack checkout',choices);a.href=p.checkoutUrl;a.className='primary block';message.textContent='Complete the original R10 verification checkout.';return;}
     message.textContent=p.state==='refund_required'?'Refund is being processed. Refresh status before submitting.':p.state==='refunded_card_not_eligible'?'Refund completed, but this card requires support review.':'Verification is not yet confirmed. Resume the original checkout only.';
    }
    function showMembership(m,stay=false){
     if(!panel.isConnected)return;savedMembership=m;onStage(8);panelTitle.textContent='Choose your business listing';choices.replaceChildren();
     if(finalOnly&&api.savePlan&&((m.state==='choose_membership'&&!m.welcomeReference)||m.paidPlan)){
      onStage(8);panelTitle.textContent='Choose your membership';
      message.textContent='R0 today. Pay only after Teyza approves your business.';
      const group=el('fieldset',undefined,choices);group.className='teyza-service-options';
      el('legend','Monthly membership',group);
      let selected;
      for(const [tier,title,rate,details] of [
       ['listing','Business Listing','R59 per month','Verified profile, map visibility, calls and enquiries. Online selling is excluded.'],
       ['plus','Business Plus','R59 first month, then R99 per month','Everything in Listing, plus online selling, bookings and order management.']]){
       const label=el('label',undefined,group);
       label.style.cssText='display:block;border:1px solid #bdd6cb;border-radius:16px;padding:16px;margin:10px 0;cursor:pointer';
       const radio=el('input',undefined,label);radio.type='radio';radio.name='teyza-plan';radio.value=tier;
       el('strong',' '+title,label);el('h3',rate,label);el('span',details,label);
       radio.addEventListener('change',()=>{
        selected=tier;agree.checked=false;
        summary.textContent='R59 after approval. Monthly renewal '+(tier==='plus'?'R99':'R59')+'. Advertising is optional and billed separately.';
       });
      }
      const summary=el('p','Select a plan to see your renewal amount.',choices);
      summary.setAttribute('aria-live','polite');
      el('p','Next, verify your card with Paystack at R0. We will collect R59 automatically only if Teyza approves your business.',choices);
      const about=el('textarea',undefined,el('label','About your business',choices));about.maxLength=1000;about.required=true;about.value=serviceDraft.aboutBusiness;
      about.placeholder='Tell customers what you sell or offer.';about.style.cssText='width:100%;min-height:100px;padding:12px;font:inherit';
      const agree=check('I confirm my business details and authorise R59 on approval and automatic monthly renewals at the selected rate until I cancel.',choices);
      button('Continue to card setup · R0 today',choices,async()=>{
       if(!selected||!agree.checked){message.textContent='Select your membership and confirm the payment terms.';return;}
       const description=about.value.trim().replace(/\s+/g,' ');
       if(description.length<10){message.textContent='Enter at least 10 characters about your business.';about.focus();return;}
       serviceDraft.aboutBusiness=description;
       try{
        await api.savePlan(selected);
        const services=selected==='plus'?['teyza:listing','teyza:selling']:['teyza:listing'];
        showFinal(await api.finalSubmit(review.revision,services,description),true);
       }catch{message.textContent='Submission could not be confirmed. Refresh your status before trying again. No payment was requested.';}
      });
      return;
     }
     if(m.state==='voucher_reserved'){message.textContent='Your R1,188 voucher is reserved. Enjoy 12 months free listing from final approval. No card is required and no automatic renewal is authorised.';if(m.welcomeReference)el('p','Your voucher: '+m.welcomeReference,choices);if(m.finalSubmissionEnabled){if(stay){panelTitle.textContent='Your reserved voucher';button('Continue to Teyza services',choices,renderFinalForm);}else renderFinalForm();}return;}
     if(m.state==='card_selected'){
      if(!m.paymentsEnabled){message.textContent='Your card verification option is saved. Paystack checkout is not enabled. You have not been charged.';return;}
      message.textContent='Verify your card with Paystack. The R10 is refundable. R99 monthly billing starts only after approval.';
      const agree=check('I authorize the refundable R10 verification, recurring R99 only after approval, and understand I can cancel future charges.',choices);
      button('Start or resume R10 verification',choices,async()=>{if(!agree.checked){message.textContent='Confirm the payment terms first.';return;}showCard(await api.cardStart());});
      button('Check payment and refund status',choices,async()=>showCard(await api.cardStatus()));return;
     }
     if(m.state==='needs_support'){message.textContent='Your previous selection needs Teyza support review. No payment has been made.';return;}
     message.textContent='Your 12 months free listing offer is available after approval. No card payment is required.';
     el('s','R99 / month',choices);el('h3','R0 / month for 12 months',choices);el('p','R1,188 welcome voucher · one per eligible business · no automatic renewal.',choices);
     if(typeof m.welcomeReference!=='string'||!/^TZ-WELCOME-[a-f0-9]{32}$/.test(m.welcomeReference)){
      message.textContent='Your welcome voucher could not be confirmed. Refresh membership options; no payment has been collected.';return;
     }
     const label=el('label','Your unique welcome voucher (automatically issued)',choices),reference=el('input',undefined,label);reference.type='text';reference.readOnly=true;reference.value=m.welcomeReference;reference.autocomplete='off';reference.spellcheck=false;
     const consent=check('I accept 12 months free business listing from approval. No payment or automatic renewal is authorised.',choices);
     button('Apply free voucher and continue',choices,async()=>{
      if(!consent.checked){message.textContent='Confirm the free listing offer first.';return;}
      try{showMembership(await api.chooseMembership('voucher',m.welcomeReference));}catch{message.textContent='Your welcome voucher could not be reserved. Refresh the options; no payment has been collected.';}
     });
     const alternate=el('details',undefined,choices);el('summary','Already have an NBC voucher?',alternate);
     const alt=el('input',undefined,el('label','Existing NBC voucher reference',alternate));alt.type='text';alt.maxLength=160;alt.autocomplete='off';alt.spellcheck=false;
     button('Use existing NBC voucher',alternate,async()=>{
      if(!consent.checked||!alt.value.trim()){message.textContent='Enter your existing code and confirm the offer.';return;}
      try{showMembership(await api.chooseMembership('voucher',alt.value.trim()));}catch{message.textContent='This voucher could not be matched. Your welcome voucher remains available.';}
     });
    }
    async function loadMembership(){try{if(finalOnly){const f=await api.finalStatus();if(!panel.isConnected)return;if(!['not_submitted','withdrawn','needs_correction'].includes(f.state)){showFinal(f);return;}}const m=await api.membershipStatus();if(!panel.isConnected)return;if(!finalOnly&&m.finalSubmissionEnabled){const f=await api.finalStatus();if(!panel.isConnected)return;if(!['not_submitted','withdrawn','needs_correction'].includes(f.state)){showFinal(f);return;}}showMembership(m);}catch{if(panel.isConnected)message.textContent='Membership options are temporarily unavailable. Your registration details are saved.';}}
    const refreshOptions=button('Refresh membership options',panel,loadMembership);if(finalOnly)refreshOptions.className='secondary block wizard-back';
    message.textContent='Checking your membership options. Registration is free.';
    void loadMembership();
   }
  }else{
   page=Math.min(page,evidenceNextPage(draft));onStage(page<3?4:page===3?5:7,page<3?page:page===4?'submit':undefined);
   if(review.state==='needs_correction'){const action=el('p','Action required: '+(typeof review.reason==='string'?review.reason:'Review your details.'));action.className='teyza-decision-status';}
   const titles=['Owner selfie','Business premises photograph','Legal document','Business location and claim','Confirm and submit evidence'];
   el('h4','Verification step '+(page+1)+' of 5 · '+titles[page]);const progress=el('progress');progress.max=5;progress.value=page+1;progress.style.width='100%';progress.setAttribute('aria-label','Verification progress');
   el('p',draft.assets.length+' of 3 required documents saved. '+(draft.location?'Business location saved.':'Business location not yet saved.'));
   if(page<3){const slot=slots[page];
    const card=el('section',undefined);
    el('h4',({selfie:'Owner selfie',frontage:'Business premises photograph',legal:draft.legalType==='company'?'Company registration document':'Identity document or passport'})[slot],card);
    const saved=draft.assets.find(a=>a.slot===slot);el('p',saved?'Private image saved.':'Image required.',card);
    let choice;
    if(slot==='legal'&&draft.legalType==='individual'){
     const l=el('label','Document type ',card);choice=el('select',undefined,l);
     for(const [v,label] of [['id','Identity document'],['passport','Passport']]){const o=el('option',label,choice);o.value=v;}
     if(saved)choice.value=saved.kind;
    }
    const file=el('input',undefined,card);file.type='file';file.accept='image/jpeg,image/png';
    if(slot==='selfie')file.setAttribute('capture','user');if(slot==='frontage')file.setAttribute('capture','environment');
    const consent=check('I agree to private storage and independent review of this image.',card);
    button(saved?'Replace image and continue':'Upload and continue',card,async()=>{
     if(!consent.checked||!file.files?.[0]){notice.textContent='Choose an image and confirm consent.';return;}
     const kind=slot==='selfie'?'selfie':slot==='frontage'?'shop_front':choice?.value||'company_registration';
     draft=checkedDraft(await api.upload(file.files[0],slot,kind,true));file.value='';stepPage(page+1);
    });
    if(saved)button('Continue with saved document',card,()=>stepPage(page+1));
    else el('p','Upload this required document before continuing.',card);
   }
   if(page===3){
    el('h3','Confirm business location');
    if(draft.location)el('p','Location and '+(draft.location.kind==='existing'?'claim':'new listing request')+' saved for review.');
    const flexible=api.manualLocation===true, savedLocation=draft.location?.details;
    el('p','Original declaration province: '+draft.province+'. Use your current location only when you are at the business premises.');
    let province;
    if(flexible){const label=el('label','Business province ',container);province=el('select',undefined,label);for(const v of ['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']){const o=el('option',v,province);o.value=v;}province.value=savedLocation?.province||draft.province;}
    const field=(label,max)=>{const l=el('label',label),n=el('input',undefined,l);n.type='text';n.maxLength=max;return n;};
    const address=field('Street address',240),area=field('Area / township',100),city=field('City / town',100);
    address.value=savedLocation?.address||'';area.value=savedLocation?.area||'';city.value=savedLocation?.city||'';
    const onsite=check('I am at these business premises.',container),publication=check('I agree that this business location may be published after final approval.',container);
    onsite.checked=savedLocation?.onSiteDeclared===true;publication.checked=savedLocation?.locationPublicationConsent===true;
    const results=el('section');
    function addressReady(){return publication.checked&&address.value.trim().length>=5&&area.value.trim().length>=2&&city.value.trim().length>=2;}
    function requestLocation(coords,source){return {...coords,address:address.value.trim(),area:area.value.trim(),city:city.value.trim(),onSiteDeclared:onsite.checked,locationPublicationConsent:true,...(flexible?{locationSource:source,province:province.value}:{})};}
    const emptyPin={latitude:null,longitude:null,accuracyM:null,capturedAt:null};
    const signature=()=>JSON.stringify([address.value,area.value,city.value,province?.value,onsite.checked,publication.checked]);
    let locationSignature=signature();
    function clearResults(){results.replaceChildren();notice.textContent='';locationSignature=signature();}
    for(const n of [address,area,city,province,onsite,publication].filter(Boolean)){
     const changed=()=>{if(locationSignature!==signature())clearResults();};
     n.addEventListener('input',changed);n.addEventListener('change',changed);
    }
    async function displaySearch(loc){
     results.replaceChildren();notice.textContent='Finding businesses in the Teyza directory...';
     locationSignature=signature();
     const found=checkedSearch(await api.search(loc));
     notice.textContent=found.directorySearchPending===true?'Location needs independent Admin assistance. Save the draft to continue.':'Location captured. Confirm your business below to continue.';
     el('h4',found.directorySearchPending===true?'Confirm address for Admin assistance':found.candidates.length?'Is this your business?':'Confirm your business location',results);
     if(loc.latitude!==null)el('p',loc.locationSource==='manual'?'Approximate device pin supplied for independent review.':'Device location captured'+(Number.isFinite(loc.accuracyM)?' (accuracy about '+Math.round(loc.accuracyM)+' m).':'.'),results);
     el('p',[loc.address,loc.area,loc.city,loc.province].filter(Boolean).join(', '),results);
     const authority=check('I am authorized to represent this business.',results);
     function claim(kind,id){return async()=>{if(!authority.checked){notice.textContent='Confirm authority to represent the business.';return;}if(locationSignature!==signature()){clearResults();notice.textContent='Location details changed. Capture your location again.';return;}draft=checkedDraft(await api.saveClaim(found.searchId,kind,id,true));stepPage(4);};}
     for(const row of found.candidates){
      const card=el('article',undefined,results);el('h4',row.name,card);el('p',[row.address,row.distanceM+' m away'].filter(Boolean).join(' · '),card);
      button('Claim my business',card,claim('existing',row.placeId));
     }
     button(found.directorySearchPending===true?'Save address for review':'My business is not listed',results,claim('new',null));
    }
    el('p','Use the location of your business premises. Your device supplies the map pin automatically; you do not need to enter coordinates.');
    button('Use my location and find businesses',container,async()=>{
     clearResults();
     if(!addressReady()||!onsite.checked){notice.textContent='Enter the business address and confirm on-site location and publication consent.';return;}
     if(!geolocation){notice.textContent='Device location is unavailable. Use a location-enabled phone at the premises or save the address for Admin assistance.';return;}
     notice.textContent='Getting your device location. Allow location access when asked.';
     let pos;try{pos=await new Promise((resolve,reject)=>geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,maximumAge:0,timeout:20000}));}
     catch{notice.textContent='Location could not be captured. Enable browser location permissions and try again, or save your address for Admin assistance.';return;}
     const c=pos?.coords;
     if(!c||!Number.isFinite(c.latitude)||c.latitude< -35||c.latitude> -22||!Number.isFinite(c.longitude)||c.longitude<16||c.longitude>33||!Number.isFinite(c.accuracy)||c.accuracy<=0){
      notice.textContent='The device did not supply a valid South African location. Try again at the premises or save your address for Admin assistance.';return;
     }
     const stamp=Math.round(pos.timestamp),now=Date.now();
     if(!Number.isSafeInteger(stamp)||stamp>now+30000||now-stamp>600000){notice.textContent='The device location is out of date. Capture your location again.';return;}
     if(c.accuracy<=100){
      await displaySearch(requestLocation({latitude:c.latitude,longitude:c.longitude,accuracyM:c.accuracy,capturedAt:stamp},'gps'));return;
     }
     notice.textContent='Your device location is approximate (about '+Math.round(c.accuracy)+' m). Try again using a phone at the premises for a more accurate pin.';
     if(flexible&&c.accuracy<=250){
      el('p','If this is your business premises, you may submit the approximate pin for independent Admin review. It is not verified GPS and cannot be published until approved.',results);
      button('Use approximate pin for Admin review',results,async()=>{
       if(!addressReady()||!onsite.checked||locationSignature!==signature()||Date.now()-stamp>300000){clearResults();notice.textContent='Capture your location again before confirming the pin.';return;}
       await displaySearch(requestLocation({latitude:c.latitude,longitude:c.longitude,accuracyM:null,capturedAt:null},'manual'));
      });
     }
    });
    if(flexible){
     el('h4','Location unavailable?');el('p','You can save your street address and submit it for Admin assistance. Admin can verify the saved address without GPS. A map pin will be added only after the location is independently established.');
     button('Save address for Admin assistance',container,async()=>{
      clearResults();
      if(!addressReady()){notice.textContent='Enter your business address and confirm publication consent.';return;}
      await displaySearch(requestLocation(emptyPin,'manual'));
     });
    }
    container.append(results);
    if(savedLocation?.directorySearchPending===true)el('p','Address saved; location/directory verification is pending. You can retry the search or submit the draft for Admin assistance.');
    if(draft.location)button('Continue with saved location',container,()=>stepPage(4));
   }
   if(page===4){
    el('p','All three required documents and the business location have been saved. Confirm the details before submitting.');
    if(draft.location?.details?.directorySearchPending===true)el('p',finalOnly?'Your saved address will be reviewed after you submit the complete application. A verified map pin is needed for map publication.':'Admin will review the saved address. You can continue to membership after evidence acceptance; map publication may still be pending.');
    const confirm=check('I confirm the evidence is genuine and the business information is correct.',container);
    button(finalOnly?'Save details and continue':'Submit for private evidence review',container,async()=>{if(!confirm.checked){notice.textContent='Confirm your declaration.';return;}review=checkedReview(await api.submit());render();});
   }
   if(page>0){const back=button('Previous step',container,()=>stepPage(page-1));back.className='secondary block wizard-back';}
  }
  const withdrawal=el('details');el('summary','Withdraw registration evidence',withdrawal);
  const withdraw=check('I understand withdrawal removes this private pilot evidence and cancels its review.',withdrawal);
  button('Withdraw private verification',withdrawal,async()=>{if(!withdraw.checked){notice.textContent='Confirm withdrawal.';return;}await api.withdraw();container.replaceChildren();el('p','Private verification withdrawal recorded. No business was approved.');});
 }
 render();
}
