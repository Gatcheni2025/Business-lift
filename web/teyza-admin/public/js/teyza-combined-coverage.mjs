// Google Maps is the only basemap on which Google Places results may appear.
// Results remain ephemeral, scoped to one searched area, and are never exported.
const ENDPOINT='https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/shopper-discover';
const CONFIG='/assets/teyza-maps-config.json';
const LOCALITIES='https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/locality-suggest';
const independent=p=>p?.origin==='overture_maps'||p?.origin==='foursquare_os'||/^(ovt_|fsq_)/.test(String(p?.placeId||''));
const sourceName=p=>p?.origin==='foursquare_os'?'Foursquare Open Source Places':p?.origin==='overture_maps'?'Overture Maps':p?.origin==='google_places'?'Google Maps':'Public directory';
export function directorySourceLabel(p){return p?._googleOnly?sourceName(p)+' listing only':p?.directoryPlaceId?'Teyza directory + registered':p?.googlePlaceId?'Google + Teyza':'Teyza registered';}
const CONTACT='https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/shopper-place-contact.php';
const pageLength=30;
const ADMIN_SCOPE='admin-local-v1';
// Independently sourced approximate locality centres (not Google Places data).
// City/Soweto: GeoNames https://www.geonames.org/za/largest-cities-in-south-africa.html
// Durban townships and Gauteng main places: Statistics SA main-place pages, IDs below.
// Lamontville: SAPS public station location (a local reference point).
const pilotAreas=[
 ['Durban','KwaZulu-Natal',-29.8579,31.0292,20000,'GeoNames 1007311',['ethekwini','durban central']],
 ['Johannesburg','Gauteng',-26.202,28.044,20000,'GeoNames largest cities',['joburg','jo burg','johannesburg cbd']],
 ['Umlazi','KwaZulu-Natal',-29.9662,30.8875,5000,'Stats SA 10459',[]],
 ['KwaMashu','KwaZulu-Natal',-29.7416,30.9902,5000,'Stats SA 10351',['kwa mashu']],
 ['Inanda','KwaZulu-Natal',-29.6962,30.9437,5000,'Stats SA 10333 (Inanda A)',['inanda a']],
 ['Ntuzuma','KwaZulu-Natal',-29.7382,30.943,5000,'Stats SA 10352',[]],
 ['Clermont','KwaZulu-Natal',-29.793,30.9055,5000,'Stats SA 10410',[]],
 ['Lamontville','KwaZulu-Natal',-29.94046,30.93923,5000,'SAPS station 642',[]],
 ['KwaDabeka','KwaZulu-Natal',-29.7697,30.9104,5000,'Stats SA 10409',['kwa dabeka']],
 ['Soweto','Gauteng',-26.268,27.858,8000,'GeoNames largest cities',[]],
 ['Alexandra','Gauteng',-26.1016,28.1052,5000,'Stats SA 11305',['alex']],
 ['Diepsloot','Gauteng',-25.9379,28.0185,5000,'Stats SA 11294',[]],
 ['Orange Farm','Gauteng',-26.469,27.8648,5000,'Stats SA 11325',['orangefarm']],
 ['Tembisa','Gauteng',-26.0106,28.2219,5000,'Stats SA 11262 (Ekurhuleni)',['thembisa']]
];
const areaKey=value=>String(value||'').normalize('NFKC').toLowerCase().trim().replace(/[-\s]+/g,' ');
export function resolvePilotArea(town,province='All provinces'){
 const key=areaKey(town),prov=areaKey(province);
 const row=pilotAreas.find(([name,p,,, , ,aliases])=>[name,...aliases].some(n=>areaKey(n)===key)&&(prov==='all provinces'||areaKey(p)===prov));
 return row?{area:row[0],province:row[1],label:row[0]+', '+row[1],lat:row[2],lng:row[3],radius:row[4],source:row[5]}:null;
}
const SA={lat:-28.8,lng:24.6};
const good=p=>Number.isFinite(p?.latitude)&&Number.isFinite(p?.longitude)&&p.latitude>=-35&&p.latitude<=-22&&p.longitude>=16&&p.longitude<=34;
const elt=(tag,txt)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;return e;};
export function matchGoogle(places,registered){
 const ids=new Set(registered.map(p=>p.googlePlaceId).filter(Boolean)),openIds=new Set(registered.map(p=>p.directoryPlaceId).filter(id=>/^ovt_[a-f0-9]{64}$/.test(id||'')));
 const seen=new Set();return places.filter(p=>{if(!good(p)||!p.placeId||seen.has(p.placeId))return false;seen.add(p.placeId);return true;})
 .reduce((group,p)=>{((independent(p)?openIds.has(p.placeId):ids.has(p.placeId))?group.linked:group.potential).push(p);return group;},{linked:[],potential:[]});
}
export function unmatchedGoogle(places,registered){
 const ids=new Set(registered.map(p=>p.googlePlaceId).filter(Boolean)),openIds=new Set(registered.map(p=>p.directoryPlaceId).filter(id=>/^ovt_[a-f0-9]{64}$/.test(id||''))),seen=new Set();
 return places.filter(p=>{if(!good(p)||!p.placeId||(independent(p)?openIds.has(p.placeId):ids.has(p.placeId))||seen.has(p.placeId))return false;seen.add(p.placeId);return true;});
}
export function categoryCounts(places){
 const counts={spaza:0,variety:0,wholesale:0};
 for(const place of places)if(Object.hasOwn(counts,place.shopCategory))counts[place.shopCategory]++;
 return counts;
}
export function whatsappCheckUrl(value){
 const raw=String(value||'').replace(/[\s().-]/g,'');
 const digits=/^0\d{9}$/.test(raw)?'27'+raw.slice(1):/^\+27\d{9}$/.test(raw)?raw.slice(1):/^27\d{9}$/.test(raw)?raw:null;
 return digits?'https://wa.me/'+digits:null;
}
// Explicit suggestions, never an automatic first-result geocode for acquisition.
export function pilotAreaSuggestions(query,province='All provinces'){
 const q=areaKey(query),prov=areaKey(province);
 if(!q)return [];
 return pilotAreas.filter(([name,p,,,,,aliases])=>(prov==='all provinces'||areaKey(p)===prov)&&[name,...aliases].some(n=>areaKey(n).startsWith(q))).slice(0,6).map(r=>resolvePilotArea(r[0],r[1]));
}
export function withinSearchRadius(place,area){
 if(!good(place)||!Number.isFinite(area?.lat)||!Number.isFinite(area?.lng)||!Number.isFinite(area?.radius))return false;
 const rad=Math.PI/180,dLat=(place.latitude-area.lat)*rad,dLng=(place.longitude-area.lng)*rad;
 const a=Math.sin(dLat/2)**2+Math.cos(area.lat*rad)*Math.cos(place.latitude*rad)*Math.sin(dLng/2)**2;
 return 6371000*2*Math.asin(Math.min(1,Math.sqrt(a)))<=area.radius;
}
export function attachAreaAutocomplete(input,{api,onSelect=()=>{},onEdit=()=>{},province=()=> 'All provinces',initialArea=null}={}){
 const wrap=elt('div');wrap.className='acq-area-autocomplete';
 const anchor=input.parentElement?.tagName==='LABEL'?input.parentElement:input;
 anchor.replaceWith(wrap);wrap.append(anchor);
 const menu=elt('div');menu.className='acq-area-suggestions';menu.hidden=true;wrap.append(menu);
 const status=elt('p','');status.className='acq-area-status';status.setAttribute('role','status');wrap.append(status);
 input.autocomplete='off';
 let serial=0,timer=null,sessionToken=null,selection=initialArea,buttons=[],index=-1;
 const validProvince=a=>province()==='All provinces'||areaKey(a.province)===areaKey(province());
 function close(){clearTimeout(timer);serial++;menu.hidden=true;menu.replaceChildren();buttons=[];index=-1;}
 function selected(){return selection&&input.value===selection.label&&validProvince(selection)?selection:null;}
 async function choose(item){
  const stamp=++serial;clearTimeout(timer);menu.hidden=true;status.textContent='Confirming selected area…';
  try{
   const area=item.area;
   if(stamp!==serial||!input.isConnected)return;
   if(!area||!validProvince(area)||typeof area.label!=='string'||!Number.isFinite(area.lat)||!Number.isFinite(area.lng)||area.lat< -35||area.lat> -22||area.lng<16||area.lng>34||![5000,8000,10000,20000].includes(area.radius))throw Error('Choose a specific locality in the selected province.');
   selection=area;input.value=area.label;sessionToken=null;status.textContent='Selected: '+area.label;close();onSelect(area);
  }catch(error){if(stamp===serial&&input.isConnected){status.textContent=error.message||'Area could not be confirmed. Try again.';}}
 }
 function render(items,credit=false){
  menu.replaceChildren();buttons=[];index=-1;menu.hidden=!items.length;
  for(const item of items){const b=elt('button',item.label);b.type='button';b.className='acq-area-option';b.onclick=()=>void choose(item);menu.append(b);buttons.push(b);}
  if(credit&&items.length)menu.append(elt('small','Area suggestions: Overture business localities (approximate centres). Confirm the community.'));
 }
 function suggest(){
  close();selection=null;onEdit();status.textContent='';
  const q=input.value.trim(),stamp=serial;if(q.length<2)return;
  const local=pilotAreaSuggestions(q,province()).map(area=>({label:area.label,area}));
  render(local);
  if(q.length<3||resolvePilotArea(q,province()))return;
  timer=setTimeout(async()=>{
   if(stamp!==serial||!input.isConnected)return;
   status.textContent='Finding South African areas…';
   try{
    const url=new URL(LOCALITIES);url.searchParams.set('q',q);url.searchParams.set('province',province());
    const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error('Independent locality directory unavailable.');const r=await response.json();
    if(stamp!==serial||!input.isConnected)return;
    const remote=(r.provider==='overture_maps'&&Array.isArray(r.suggestions)?r.suggestions:[]).filter(x=>typeof x.label==='string'&&x.area?.label===x.label&&validProvince(x.area));
    const labels=new Set(local.map(x=>areaKey(x.label)));
    const items=[...local,...remote.filter(x=>!labels.has(areaKey(x.label)))].slice(0,8);
    render(items,remote.length>0);status.textContent=items.length?'Select the correct town and province.':'No matching areas. Try a more specific name.';
   }catch(error){if(stamp===serial&&input.isConnected)status.textContent='Area suggestions unavailable. Choose a known pilot area or try again.';}
  },400);
 }
 input.addEventListener('input',suggest);
 input.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!menu.hidden){e.preventDefault();e.stopPropagation();close();return;}
  if(menu.hidden||!buttons.length)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();index=index<0?(e.key==='ArrowDown'?0:buttons.length-1):(index+(e.key==='ArrowDown'?1:buttons.length-1)+buttons.length)%buttons.length;buttons.forEach((b,i)=>b.classList.toggle('highlighted',i===index));return;}
  if(e.key==='Enter'&&index>=0){e.preventDefault();e.stopImmediatePropagation();buttons[index].click();}
 },{capture:true});
 return {selected,suggest,selectLocal:area=>choose({area}),clear:()=>{close();selection=null;sessionToken=null;status.textContent='';}};
}
// A failed or pending details request is not proof of an absent phone number.
// Keep a previously listed phone available if the optional refresh fails.
export function contactPhoneState(place,entry){
 const phone=entry?.state==='ready'?entry.phone:place?.phone;
 if(typeof phone==='string'&&phone.trim())return 'number';
 if(entry?.state==='loading')return 'loading';
 if(entry?.state==='error')return 'failed';
 if(entry?.state==='ready')return 'missing';
 return 'unchecked';
}
const phoneLabels={number:'Phone available',loading:'Checking contact',failed:'Contact check unavailable',missing:'No phone listed',unchecked:'Not yet checked'};
const rank={number:0,loading:1,unchecked:2,failed:3,missing:4};
export function contactLookupIssue(status){
 if(status===403)return 'Request blocked (HTTP 403). Check access or the trial allowance.';
 if(status===429)return 'Request limit reached (HTTP 429). Try again later.';
 if(Number.isInteger(status)&&status>=400&&status<=599)return 'Contact service returned HTTP '+status+'.';
 return 'Contact service did not return a valid response.';
}
// Admin display-only interpretation of provider fields; not an ownership or business verification.
const fuelName=/\b(?:petrol station|fuel station|service station|filling station|total\s*energies)\b/i;
const fuelBrand=/\b(?:total\s*energies|engen|shell|bp|sasol|caltex|astron energy|puma energy|gulf|vivo energy)\b/i;
const knownChain=/\b(?:shoprite|checkers|pick\s*['’]?n\s*['’]?pay|pnp|spar|superspar|woolworths|makro|boxer|pep(?:\s*stores)?|kfc|mcdonald['’]?s|chicken\s*licken|steers|debonairs|hungry lion|nando['’]?s|burger king|dis-chem|dischem|clicks|game stores|cashbuild|build it|builders warehouse|usave|shoprite liquor|capitec|standard bank|absa|fnb|nedbank)\b/i;
export function classifyAdminListing(place){
 const name=String(place?.name||'').normalize('NFKC'),primary=String(place?.primaryType||'');
 const types=new Set(Array.isArray(place?.types)?place.types:[]);
 const has=(values)=>values.includes(primary)||(!primary&&values.some(t=>types.has(t)));
 const fuel=has(['gas_station'])||fuelName.test(name)||(fuelBrand.test(name)&&types.has('gas_station'));
 const out=(category,label,confidence)=>({category,label,confidence});
 if(fuel)return out('variety','Fuel station',3);
 if(has(['wholesaler','warehouse_store'])||/\b(?:wholesal(?:e|er|ers)|cash\s*(?:&|and|n)\s*carry|bulk food supplier)\b/i.test(name))return out('wholesale','Wholesaler',3);
 if(has(['beauty_salon','hair_care','barber_shop','nail_salon'])||/\b(?:salon|barber|hairdresser)\b/i.test(name))return out('variety','Salon / personal care',3);
 if(has(['restaurant','fast_food_restaurant','meal_takeaway','meal_delivery','cafe','coffee_shop','bakery'])||/\b(?:restaurant|take[\s-]?away|fast food|shisanyama|bakery)\b/i.test(name))return out('variety','Food / takeaway',3);
 if(has(['car_repair','car_wash','tire_shop','auto_parts_store'])||/\b(?:car wash|tyre repair|motor spares|mechanic)\b/i.test(name))return out('variety','Automotive service',3);
 if(has(['pharmacy','drugstore'])||/\bpharmacy\b/i.test(name))return out('variety','Pharmacy',3);
 if(has(['plumber','electrician','hardware_store','furniture_store','clothing_store','shopping_mall','bank','department_store','home_goods_store','laundry','dry_cleaner','courier_service']))return out('variety','Retail / services',3);
 if(/\b(?:spaza|tuck[\s-]?shop)\b/i.test(name))return out('spaza','Spaza / tuck shop',3);
 if(has(['convenience_store','grocery_store','supermarket','food_store'])||/\b(?:mini[\s-]?market|general dealer|corner shop|supermarket|superette|grocery|groceries)\b/i.test(name))return out('spaza','Grocery / local shop',2);
 const category=['spaza','variety','wholesale'].includes(place?.shopCategory)?place.shopCategory:'variety';
 return out(category,({spaza:'Spaza / local shop',variety:'Other local business',wholesale:'Wholesaler'})[category]+' · verify type',0);
}
export function isRecognisedChain(place){
 const name=String(place?.name||'').normalize('NFKC');
 return knownChain.test(name)||(classifyAdminListing(place).label==='Fuel station'&&fuelBrand.test(name));
}
export function adminListing(place){
 const info=classifyAdminListing(place);
 return {...place,shopCategory:info.category,adminCategoryLabel:info.label,adminCategoryConfidence:info.confidence};
}
export function preferAdminListing(previous,next){
 const candidate=adminListing(next);
 return !previous||candidate.adminCategoryConfidence>previous.adminCategoryConfidence?candidate:previous;
}
// UI-only allowance for deliberate requests, including failed attempts. This
// does not replace Google project quotas or cap charges from other sessions.
const contactReviewLimits=Object.freeze([10,25,50,120,250,Infinity]);
export function createContactReviewAllowance(initial=120){
 let used=0,limit=contactReviewLimits.includes(initial)?initial:120;
 return {get used(){return used;},get limit(){return limit;},get remaining(){return limit-used;},
  setLimit(value,confirmedUncapped=false){if(!contactReviewLimits.includes(value)||value<used||value===Infinity&&confirmedUncapped!==true)return false;limit=value;return true;},
  reserve(){if(used>=limit||!Number.isSafeInteger(used+1))return false;used++;return true;}};
}
// Server-confirmed statuses only; the contact check and handoff never imply a send.
// Only durable, server-confirmed WhatsApp sends leave the acquisition queue.
export function hideContactedWhatsApp(status){return status?.whatsappSent===true;}
export function contactReviewQueue(status){return hideContactedWhatsApp(status)?'sent':status?.contactReview?.whatsappUnavailable===true?'needs':'active';}
export function invitationButtonState(status,channel){
 if(!status)return {label:'Checking status…',disabled:channel!=='website',tone:'checking'};
 if(status.state==='onboarded'){
  const approved=status.registrationStatus==='approved'||(!status.registrationStatus&&status.approvalStatus==='approved');
  return {label:channel==='website'?'View website':approved?(channel==='whatsapp'?status.businessName+' on board':'Already on board'):'Registered — awaiting review',disabled:channel!=='website',tone:approved?'onboarded':'sent'};
 }
 if(channel==='whatsapp'&&status.whatsappSent===true)return {label:'WhatsApp sent',disabled:true,tone:'sent'};
 if(channel==='email'&&status.emailSent===true)return {label:'Email sent',disabled:true,tone:'sent'};
 if(status.state==='review'||status.state==='unavailable')return {label:channel==='website'?'View website':'Status requires review',disabled:channel!=='website',tone:'review'};
 return {label:channel==='whatsapp'?'View WhatsApp number':channel==='email'?'View email':'View website',disabled:false,tone:'available'};
}
export function createCombinedCoverage({report,onReady,onDiscovery,autoSearch=true,compact=false,guided=false,initialTown='Durban',initialArea=null,initialProvince=null,allowedProvinces=null,areaApi,invitationDraft,benefitsPreview,listingOfferPreview=false,simpleInvitations=false,renderInvitationContact,onAddBusiness,onContactBusiness,resolveSavedPlaces,resolveInvitationStatuses}={}){
 let google=null,map=null,markers=[],registered=[],places=[],shown=false,active=false,searchCompleted=false,searchPending=false,epoch=0;
 let resultEpoch=0,pageSize=pageLength,searchError='',center=null,googleLoading=null,searchedArea=null;
 let pagePlan=null,pageBusy=false;const directoryPages=new Map();
 function resetPages(){pagePlan=null;pageBusy=false;directoryPages.clear();}
 const invitationStatuses=new Map(),invitationPending=new Set(),invitationRows=new Map();
 const contactCache=new Map(),reviewAllowance=createContactReviewAllowance(Infinity),confirmedSaved=new Map(),visibleSaved=new Map(),selectedContacts=new Map();
 let reviewBusy=false,reviewUnchecked=0,contactView='active',activeContact=null;
 let guideStep=1,guideArea=null;
 const directory=elt('section');directory.className='acq-locality-directory';directory.hidden=true;
 const directoryTitle=elt('h4','Townships & communities'),directoryNote=elt('p','Browse the government locality reference by province. Select a community, then confirm its search location. This is not a complete or current township census.');
 directoryNote.className='footnote';
 const quick=elt('div');quick.className='acq-locality-quick';
 const filterRow=elt('div');filterRow.className='acq-locality-filter';
 const localityFilter=elt('input');localityFilter.type='search';localityFilter.maxLength=80;localityFilter.placeholder='Filter communities by name';localityFilter.setAttribute('aria-label','Filter township directory');
 const filterButton=elt('button','Filter list');filterButton.type='button';filterButton.className='button quiet';filterRow.append(localityFilter,filterButton);
 const directoryStatus=elt('p','');directoryStatus.setAttribute('role','status');directoryStatus.className='footnote';
 const localityRows=elt('div');localityRows.className='acq-locality-rows';localityRows.setAttribute('aria-label','Townships and communities');
 const pages=elt('div');pages.className='acq-locality-pages';
 const previousPage=elt('button','Previous communities'),nextPage=elt('button','More communities'),retryDirectory=elt('button','Retry directory');
 for(const btn of [previousPage,nextPage,retryDirectory]){btn.type='button';btn.className='button quiet';btn.hidden=true;}
 pages.append(previousPage,nextPage,retryDirectory);directory.append(directoryTitle,directoryNote,quick,filterRow,directoryStatus,localityRows,pages);
 let browseSerial=0,browseQuery='',browseOffset=0,browseNext=null,browseHistory=[],browseBusy=false;
 const browseCache=new Map();
 function paintDirectoryQuick(){
  quick.replaceChildren();
  const list=pilotAreas.filter(r=>r[1]===province.value);
  if(!list.length)return;
  quick.append(elt('small','Quick picks · independently sourced centres'));
  for(const [name,p] of list){const btn=elt('button',name);btn.type='button';btn.className='button quiet';btn.onclick=()=>{if(province.value!==p)return;nextHint.textContent='';void autocomplete.selectLocal(resolvePilotArea(name,p));};quick.append(btn);}
 }
 function browseValid(stamp,p){return stamp===browseSerial&&directory.isConnected&&guideStep===1&&province.value===p;}
 function resetDirectory(){
  browseSerial++;browseBusy=false;browseQuery='';browseOffset=0;browseNext=null;browseHistory=[];localityFilter.value='';localityRows.replaceChildren();directoryStatus.textContent='';
  previousPage.hidden=nextPage.hidden=retryDirectory.hidden=true;filterButton.disabled=false;
 }
 async function loadDirectory(offset=0){
  if(!guided||guideStep!==1||province.value==='All provinces'||!directory.isConnected)return;
  const p=province.value,term=browseQuery,stamp=++browseSerial,key=JSON.stringify([p,term,offset]);
  browseOffset=offset;browseNext=null;browseBusy=true;filterButton.disabled=true;previousPage.hidden=nextPage.hidden=retryDirectory.hidden=true;localityRows.replaceChildren();directoryStatus.textContent='Loading communities in '+p+'…';
  try{
   if(!areaApi)throw Error('Locality directory unavailable.');
   let reply=browseCache.get(key);
   if(!reply)reply=await areaApi('ops_acquisition_locality_browse',{province:p,query:term,offset});
   if(!browseValid(stamp,p))return;
   if(reply?.schema!==1||reply.province!==p||reply.query!==term||reply.offset!==offset||!Array.isArray(reply.localities)||reply.localities.length>50||(reply.nextOffset!==null&&(!Number.isSafeInteger(reply.nextOffset)||reply.nextOffset<=offset||reply.nextOffset>100000)))throw Error('Unexpected locality directory response.');
   if(browseCache.size>=24)browseCache.clear();browseCache.set(key,reply);
   browseNext=reply.nextOffset;
   const seen=new Set();
   for(const item of reply.localities){
    if(item?.province!==p||typeof item.township!=='string'||!item.township.trim()||typeof item.municipality!=='string'||!item.municipality.trim()||typeof item.localityId!=='string'||seen.has(item.localityId))continue;
    seen.add(item.localityId);
    const btn=elt('button');btn.type='button';btn.className='acq-locality-choice';btn.append(elt('strong',item.township),elt('small',item.municipality+' · '+p));
    btn.onclick=()=>{
     if(province.value!==p||guideStep!==1)return;
     // A reference name is not a geocode. Resolve explicitly via the
     // existing area selector, including its strict province validation.
     const full=[item.township,item.municipality,p].join(', ');
     town.value=full.length<=100?full:item.township.slice(0,100);
     autocomplete.suggest();town.focus();
     nextHint.textContent='Confirm the matching location from the area suggestions below.';
    };localityRows.append(btn);
   }
   directoryStatus.textContent=seen.size?seen.size+' communities on this page · '+p:reply.nextOffset!==null?'No usable references on this page. More source rows are available.':'No matching reference on this page. Try another name or use the area search below.';
   previousPage.hidden=browseHistory.length===0;nextPage.hidden=browseNext===null;
  }catch(e){if(browseValid(stamp,p)){directoryStatus.textContent='The locality directory could not be loaded. Retry or use the area search below.';retryDirectory.hidden=false;previousPage.hidden=browseHistory.length===0;}}
  finally{if(browseValid(stamp,p)){browseBusy=false;filterButton.disabled=false;}}
 }
 function applyDirectoryFilter(){
  if(browseBusy)return;browseQuery=localityFilter.value.trim();browseOffset=0;browseNext=null;browseHistory=[];void loadDirectory();
 }
 filterButton.onclick=applyDirectoryFilter;localityFilter.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();applyDirectoryFilter();}});
 nextPage.onclick=()=>{if(browseBusy||browseNext===null)return;browseHistory.push(browseOffset);void loadDirectory(browseNext);};
 previousPage.onclick=()=>{if(browseBusy||!browseHistory.length)return;void loadDirectory(browseHistory.pop());};
 retryDirectory.onclick=()=>{if(!browseBusy)void loadDirectory(browseOffset);};
 const phoneFilter=elt('select');phoneFilter.setAttribute('aria-label','Phone availability');
 for(const [id,label] of [['all','All results — numbers first'],['number','Known phone numbers'],['unchecked','Not yet checked'],['failed','Contact check unavailable'],['missing','No listed phone — field enquiry']]){const o=elt('option',label);o.value=id;phoneFilter.append(o);}
 const chains=elt('input');chains.type='checkbox';chains.checked=false;
 const chainLabel=elt('label');chainLabel.append(chains,elt('span',' Include large chains'));
 const chainName=isRecognisedChain;
 const reviewBar=elt('section');reviewBar.className='acq-locality-directory';reviewBar.hidden=true;
 const reviewTitle=elt('h4','Contact review');
 const reviewStatus=elt('p','');reviewStatus.setAttribute('role','status');reviewStatus.className='footnote';
 const reviewLimit=elt('select');reviewLimit.setAttribute('aria-label','Contact review allowance');
 for(const value of contactReviewLimits){const o=elt('option',value===Infinity?'No local maximum — each check may be billed':value+' individual checks');o.value=String(value);reviewLimit.append(o);}
 reviewLimit.value=String(reviewAllowance.limit);
 const reviewNext=elt('button','Review next unchecked business');reviewNext.type='button';reviewNext.className='button quiet';
 const reviewControls=elt('div');reviewControls.className='acq-locality-filter';reviewControls.append(reviewLimit,reviewNext);
 reviewBar.append(reviewTitle,elt('p','No local maximum applies by default. You may choose a smaller working allowance if needed. Each deliberate contact check, including failed attempts, may be billed. Google and project quotas still apply. No automatic checks or messages. This is not a project-wide billing cap.','footnote'),reviewControls,reviewStatus);
 function syncReview(){
  const blocked=reviewBusy||reviewAllowance.remaining===0;
  reviewStatus.textContent=reviewAllowance.used+(reviewAllowance.limit===Infinity?' contact requests attempted in this window · No local maximum':' / '+reviewAllowance.limit+' contact requests attempted in this window')+(reviewBusy?' · Checking one business':reviewAllowance.remaining===0?' · Allowance reached':'');
  reviewNext.disabled=blocked||reviewUnchecked===0;
  for(const b of list.querySelectorAll('[data-contact-check]'))b.disabled=blocked||['loading','ready'].includes(b.dataset.contactState);
 }
 reviewLimit.onchange=()=>{const selected=Number(reviewLimit.value);const approved=selected!==Infinity||window.confirm('Remove the local contact-check maximum for this open window? Each individual lookup may be billed. Google quotas and billing still apply. No automatic contact checks or sends will occur.');if(approved)reviewAllowance.setLimit(selected,selected===Infinity);reviewLimit.value=String(reviewAllowance.limit);syncReview();};
 reviewNext.onclick=()=>{
  if(reviewBusy||reviewAllowance.remaining===0||!reviewUnchecked)return;
  phoneFilter.value='unchecked';pageSize=pageLength;render();
  const first=list.querySelector('[data-contact-check]:not([disabled])');
  first?.focus();first?.scrollIntoView({block:'nearest'});
 };
 const phoneState=p=>contactPhoneState(p,contactCache.get(p.placeId));
 const guide=elt('div');guide.className='acq-discovery-guide';const stepLine=elt('div');stepLine.className='acq-guide-steps';const selectedText=elt('p','');selectedText.className='acq-guide-selection';
 const continueButton=elt('button','Continue to business type');continueButton.type='button';continueButton.className='button primary';
 const editButton=elt('button','Change location');editButton.type='button';editButton.className='button quiet';
 const nextHint=elt('p','');nextHint.setAttribute('role','status');
 guide.append(stepLine,selectedText,nextHint);
 function paintGuide(){
  if(!guided)return;
  stepLine.replaceChildren();
  for(const [i,label] of ['Location','Business type','Results'].entries()){const s=elt('span',(i+1)+'. '+label);s.dataset.current=String(guideStep===i+1);s.dataset.done=String(guideStep>i+1);stepLine.append(s);}
  selectedText.textContent=guideArea?'Selected community: '+guideArea.label:'Choose the province, then a town or township.';
  province.hidden=guideStep!==1;town.parentElement.hidden=guideStep!==1;directory.hidden=guideStep!==1||province.value==='All provinces';
  town.disabled=guideStep!==1||province.value==='All provinces';
  continueButton.hidden=guideStep!==1;continueButton.disabled=province.value==='All provinces';
  category.hidden=guideStep===1;radiusField.hidden=guideStep===1;serverQuery.hidden=guideStep===1;search.hidden=guideStep===1;editButton.hidden=guideStep===1;
  phoneFilter.hidden=guideStep!==3;chainLabel.hidden=guideStep!==3;reviewBar.hidden=guideStep!==3;businessFilter.hidden=guideStep!==3;layerFilters.hidden=guideStep!==3;
  mapPanel.hidden=simpleInvitations||guideStep!==3;
 }
 continueButton.onclick=async()=>{
  nextHint.textContent='';
  try{if(province.value==='All provinces')throw Error('Choose a province first.');const selected=await locate();if(!selected||selected.province!==province.value)throw Error('Select the correct community in the selected province.');guideArea=selected;radiusField.value='recommended';guideStep=2;browseSerial++;browseBusy=false;filterButton.disabled=false;paintGuide();}
  catch(e){nextHint.textContent=e.message||'Choose a confirmed location.';}
 };
 editButton.onclick=()=>{if(searchPending)return;guideStep=1;guideArea=null;resetAreaResults();paintGuide();if(!localityRows.children.length&&province.value!=='All provinces')void loadDirectory(browseOffset);};
 phoneFilter.onchange=chains.onchange=()=>{pageSize=pageLength;render();};
 const businessFilter=elt('input');businessFilter.type='search';businessFilter.placeholder='Filter loaded results by business name';businessFilter.setAttribute('aria-label','Filter live business names');
 const serverQuery=elt('input');serverQuery.type='search';serverQuery.maxLength=100;serverQuery.placeholder='Business name or search words (optional)';serverQuery.setAttribute('aria-label','Search directory by business name or words');
 const panel=elt('section');panel.className='tp-combined'+(compact?' acq-google-compact':'');
 const title=elt('h3',compact?'Teyza directory · local listings':'Teyza directory · shop registration opportunities');
 const note=elt('p',compact?'Search for local businesses by town and category. All current listings remain visible, even when contact information is missing. Select a business to look up its publicly listed phone and website.':'Choose a town or move the map, then search Google Places for potential Teyza registrations. Google-only means no matching published Teyza Place ID, not confirmed unregistered. Searches are local, not a national census.');
 const controls=elt('div');controls.className='tp-combined-controls';

 const town=elt('input');town.type='search';town.placeholder='Town or municipality (e.g. eThekwini)';town.setAttribute('aria-label','Town or municipality');
 const province=elt('select');province.setAttribute('aria-label','Province');
 const provinceChoices=['All provinces','Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'];
 const scopedChoices=Array.isArray(allowedProvinces)?provinceChoices.slice(1).filter(p=>allowedProvinces.includes(p)):null;
 if(scopedChoices&&!scopedChoices.length)throw Error('No permitted provinces.');
 for(const p of scopedChoices||provinceChoices){const o=elt('option',p);o.value=p;province.append(o);}
 const category=elt('select');category.setAttribute('aria-label','Business type');
 for(const [id,t] of [['spaza','Spaza and local shops'],['variety','Other businesses (salons, services, retail)'],['wholesale','Wholesalers'],['all','All three categories (3 searches)']]){const o=elt('option',t);o.value=id;category.append(o);}
 const radiusField=elt('select');radiusField.setAttribute('aria-label','Business search radius');
 for(const [v,label] of [['recommended','Recommended area radius'],['5000','5 km — local community'],['10000','10 km — surrounding communities'],['20000','20 km — wider town'],['40000','40 km — wider rural area']]){const o=elt('option',label);o.value=v;radiusField.append(o);}
 const start=elt('button',compact?'Retry business search':'Retry Google map');start.type='button';start.className='button primary';
 const search=elt('button',compact?'Search this area':'Find shops needing Teyza registration');search.type='button';search.className='button quiet';search.disabled=true;
 const showT=elt('input');showT.type='checkbox';showT.checked=!compact;
 const showG=elt('input');showG.type='checkbox';showG.checked=true;
 const layerFilters=elt('div');layerFilters.className='tp-category-layers';
 const layers={};
 for(const [id,label] of [['spaza','Spaza & local shops'],['variety','Other businesses'],['wholesale','Wholesalers']]){
  const input=elt('input');input.type='checkbox';input.checked=true;layers[id]=input;
  const item=elt('label');item.append(input,elt('span',' '+label));layerFilters.append(item);
 }
 const count=elt('div');count.className='tp-discovery-counts';count.setAttribute('aria-live','polite');
 const attribution=elt('p','Public business information is unverified. Source credits appear with the search results.');attribution.className='tp-google-credit';
 const toggle=(input,label)=>{const item=elt('label');item.append(input,elt('span',' '+label));return item;};
 const status=elt('p',compact?'Ready to search local businesses.':'Loading the national shop map and checking Google Maps configuration…');status.setAttribute('role','status');
 const canvas=elt('div');canvas.className='tp-combined-map';canvas.style.cssText=compact?'display:none;height:260px;min-height:230px;border-radius:12px;overflow:hidden;margin-top:12px':'display:none;height:480px;min-height:340px;border-radius:15px;overflow:hidden;margin-top:12px';
 const list=elt('div');list.className='tp-combined-results';
 const remotePaging=elt('div');remotePaging.className='acq-contact-actions';remotePaging.hidden=true;
 const remoteNote=elt('p','');remoteNote.setAttribute('role','status');
 const nextBatch=elt('button','Load next directory results');nextBatch.type='button';nextBatch.className='button primary';nextBatch.onclick=()=>void loadDirectoryBatch();remotePaging.append(remoteNote,nextBatch);
 const queueBar=elt('div');queueBar.className='acq-contact-actions';queueBar.hidden=true;
 const activeQueue=elt('button','Active contacts'),needsQueue=elt('button','Needs contact or email');
 function tint(b,color){b.style.backgroundColor=color;b.style.borderColor=color;b.style.color='#fff';}
 for(const [b,view] of [[activeQueue,'active'],[needsQueue,'needs']]){b.type='button';b.className='button quiet';tint(b,view==='active'?'#075f61':'#a55209');b.onclick=()=>{closeContact();contactView=view;phoneFilter.value='all';pageSize=pageLength;render();};queueBar.append(b);}
 const contactDialog=elt('dialog');contactDialog.className='acq-dialog';contactDialog.style.width='min(640px, calc(100vw - 24px))';contactDialog.setAttribute('aria-label','Business contact details');
 const contactBar=elt('div');contactBar.className='acq-dialog-bar';
 const contactTitle=elt('strong','Business contact'),contactClose=elt('button','Close');contactClose.type='button';contactClose.className='button quiet';contactClose.onclick=()=>closeContact();
 const contactBody=elt('div');contactBody.className='acq-dialog-content';contactBar.append(contactTitle,contactClose);contactDialog.append(contactBar,contactBody);
 contactDialog.addEventListener('cancel',e=>{e.preventDefault();closeContact();});
 function closeContact(){activeContact=null;selectedContacts.clear();if(contactDialog.open)contactDialog.close();contactBody.replaceChildren();}
 async function saveContactOutcome(p,channel,unavailable,b,notice){
  if(!active||!areaApi||!searchedArea?.province||b.disabled)return;
  const stamp=resultEpoch,area=searchedArea.province,selection=activeContact;b.disabled=true;notice.textContent='Saving contact status…';
  try{
   const result=await areaApi('ops_acquisition_listing_status',{operation:'contact_review',province:area,placeId:p.placeId,channel,unavailable});
   if(!active||stamp!==resultEpoch)return;
   if(result?.recorded!==true||result.placeId!==p.placeId||result.contactReview?.[channel+'Unavailable']!==unavailable)throw Error('Contact status was not saved.');
   invitationStatuses.set(p.placeId,{...invitationStatuses.get(p.placeId),contactReview:result.contactReview});
   if(activeContact===selection&&selection?.placeId===p.placeId)closeContact();render();
  }catch(e){if(notice.isConnected)notice.textContent=e.message||'Contact status could not be saved. Try again.';}
  finally{b.disabled=false;}
 }
 function openContact(p,channel,b){
  if(!active||!b.isConnected||b.disabled)return;
  closeContact();activeContact={placeId:p.placeId,channel};selectedContacts.set(p.placeId,channel);
  contactTitle.textContent=channel==='website'?'Business website':channel==='email'?'Business email':channel==='recover-whatsapp'?'Record sent WhatsApp':'WhatsApp contact';
  contactDialog.showModal();
  const cached=contactCache.get(p.placeId);
  if(channel==='recover-whatsapp'){paintContact(contactBody,p,cached||{phone:p.phone||''});return;}
  if(cached?.state==='ready'||cached?.state==='loading'){paintContact(contactBody,p,cached);return;}
  if(guided&&(reviewBusy||reviewAllowance.remaining===0)){contactBody.replaceChildren(elt('p','Contact review is busy or its allowance is reached. Close and try again.'));return;}
  void lookupContact(p,contactBody,b,()=>{if(b.isConnected)b.disabled=!!resolveInvitationStatuses&&invitationButtonState(invitationStatuses.get(p.placeId),channel).disabled;});
 }
 const mapPanel=elt('details');mapPanel.className='acq-optional-map';mapPanel.append(elt('summary','Show map (optional)'));
 const mapNotice=elt('p','');mapNotice.setAttribute('role','status');
 if(compact){town.value=initialArea?.label||String(initialTown||(guided?'':'Durban')).slice(0,100);province.value=[initialArea?.province,initialProvince,(scopedChoices||provinceChoices)[0]].find(p=>(scopedChoices||provinceChoices).includes(p));category.value=guided?'spaza':'all';mapPanel.append(mapNotice,canvas);}
 if(guided){controls.append(province,directory,town,continueButton,editButton,category,radiusField,serverQuery,search);}else controls.append(town,province,category,...(compact?[serverQuery]:[]),search);if(!compact)controls.append(toggle(showT,'Teyza registered'),toggle(showG,'Google only'));
 if(compact){panel.append(title,note);if(guided)panel.append(guide);panel.append(controls,status,count,businessFilter);if(guided)panel.append(phoneFilter,chainLabel,reviewBar);panel.append(layerFilters,attribution,...(simpleInvitations?[queueBar]:[]),list,remotePaging,...(simpleInvitations?[contactDialog]:[mapPanel]));businessFilter.oninput=()=>{pageSize=pageLength;render();};}else panel.append(title,note,controls,status,count,layerFilters,canvas,attribution,list);
 let autocomplete=null;
 function resetAreaResults(){if(searchPending)return;resetPages();closeContact();contactView='active';resultEpoch++;invitationStatuses.clear();invitationPending.clear();invitationRows.clear();contactCache.clear();selectedContacts.clear();places=[];searchCompleted=false;searchError='';searchedArea=null;render();}
 if(compact){autocomplete=attachAreaAutocomplete(town,{api:areaApi,province:()=>province.value,initialArea,onEdit:resetAreaResults,onSelect:resetAreaResults});province.onchange=()=>{autocomplete.clear();resetAreaResults();if(guided){guideStep=1;guideArea=null;town.value='';nextHint.textContent='';resetDirectory();paintGuide();paintDirectoryQuick();void loadDirectory();}};if(guided){if(!scopedChoices)province.options[0].textContent='Choose a province';town.placeholder='Or search for a town or township';paintGuide();}}

 const human=v=>v===true?'Yes':v===false?'No':'Not provided';
 const info=p=>{
  const body=elt('div');body.append(elt('strong',p.name||'Shop'));
  if(p._googleOnly)body.append(elt('p',p.shopCategory==='wholesale'?'Wholesale supplier':p.shopCategory==='variety'?'Other local business':'Spaza / local shop'));
  const rows=[
   ['Source',directorySourceLabel(p)],
   ['Address',[p.address,p.area,p.city,p.province].filter(Boolean).join(', ')||'Map location'],
   ['Registered on Teyza',p._googleOnly?(compact?'Not checked; verify separately':'No matching published Teyza record'): 'Yes'],
   ['Teyza verified',p._googleOnly?'Not established':human(p.verified)],
   ['WhatsApp opted in',p._googleOnly?'Unknown':human(p.whatsappOptIn)],
   ['Registering agent',p._googleOnly?'Not applicable':p.agentName||'Not attributed']
  ];
  for(const [label,value] of rows){const line=elt('p');line.append(elt('strong',label+': '),document.createTextNode(String(value)));body.append(line);}
  if(independent(p)){body.append(elt('p','Overture Maps Foundation and contributors · public listing, not Google claim evidence'));}else if(p.placeId||p.googlePlaceId){const a=elt('a','Open on Google Maps');a.href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(p.name||'Shop')+'&query_place_id='+encodeURIComponent(p.placeId||p.googlePlaceId);a.target='_blank';a.rel='noopener noreferrer';body.append(a);}
  return body;
 };
 const clearMarkers=()=>{for(const m of markers)m.setMap(null);markers=[];};
 const placesById=new Map();
 const boundsFor=(p)=>({lat:p.latitude,lng:p.longitude});

 function publicWebsite(value){
  try{const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password&&url.hostname.includes('.')?url.href:null;}catch{return null;}
 }
 function mapsLink(p){if(independent(p)){const a=elt('a','View location');a.href='https://www.openstreetmap.org/?mlat='+encodeURIComponent(p.latitude)+'&mlon='+encodeURIComponent(p.longitude);a.target='_blank';a.rel='noopener noreferrer';return a;}const a=elt('a','View on Google Maps');a.href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(p.name||'Business')+'&query_place_id='+encodeURIComponent(p.placeId);a.target='_blank';a.rel='noopener noreferrer';return a;}
 function paintContact(host,p,entry){
  if(simpleInvitations&&(host!==contactBody||activeContact?.placeId!==p.placeId))return;
  host.replaceChildren();
  if(simpleInvitations){
   const channel=activeContact?.placeId===p.placeId?activeContact.channel:null;
   if(host!==contactBody||!channel)return;
   host.append(elt('h3',p.name||'Business'),elt('p',p.address||''));
   if(entry?.state==='loading'){host.append(elt('p','Checking public contact details…'));return;}
   if(entry?.state==='error'){host.append(elt('p','Contact lookup unavailable. Close and retry. A failed lookup does not establish that contact details are missing.'));return;}
   if(channel==='website'){
    const url=publicWebsite(entry?.websiteUrl||p.websiteUrl);
    host.append(elt('p',url||'No website listed.'));
    if(url){const a=elt('a','Open website');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.className='button primary';tint(a,'#6747a2');a.onclick=e=>{e.preventDefault();window.open(url,'_blank','popup,width=1000,height=760,noopener,noreferrer');};host.append(a);}
   }else if(renderInvitationContact)host.append(renderInvitationContact(p,entry,channel,searchedArea));
   if(channel==='recover-whatsapp')return;
   const notice=elt('p','');notice.setAttribute('role','status');
   const actions=elt('div');actions.className='acq-contact-actions';
   const no=elt('button',channel==='whatsapp'?'No WhatsApp number':channel==='email'?'No email address':'No website');no.disabled=!resolveInvitationStatuses;no.type='button';no.className='button quiet';tint(no,'#a33d34');
   no.onclick=()=>void saveContactOutcome(p,channel,true,no,notice);
   actions.append(no);host.append(actions,notice);
   return;
  }
  host.append(elt('p',independent(p)?(entry?.email?'Public email: '+entry.email:'Email: not listed'):'Email: not supplied by Google Maps'),elt('p','WhatsApp: not verified'));
  if(entry?.state==='loading'){host.append(elt('p','Checking public phone and website…'));return;}
  if(entry?.state==='error'){
   host.append(elt('p','Contact lookup unavailable. '+(entry.issue||'The request did not complete.')+' This does not establish whether a phone is listed.'));
   if(!(typeof p.phone==='string'&&p.phone.trim())){host.append(elt('p','Open the original listing, arrange a field enquiry or retry deliberately.'));return;}
   host.append(elt('p','Previously listed contact details (not refreshed):'));
   entry={phone:p.phone,websiteUrl:p.websiteUrl};
  }
  const phone=typeof entry?.phone==='string'?entry.phone.trim().slice(0,32):'';
  const website=publicWebsite(entry?.websiteUrl);
  host.append(elt('p',phone?'Public phone: '+phone:'Phone: not listed'),elt('p',website?'Business website: available':'Website: not listed'));
  if(website){const a=elt('a','Open business website');a.href=website;a.target='_blank';a.rel='noopener noreferrer';host.append(a);}
  const wa=whatsappCheckUrl(phone);if(wa){
   const check=elt('button','Check WhatsApp');check.type='button';check.className='button quiet acq-check-whatsapp';
   const draft=elt('div');draft.className='acq-wa-draft';draft.hidden=true;
   const a=elt('a','Open WhatsApp — check number only');a.href=wa;a.target='_blank';a.rel='noopener noreferrer';
   draft.append(elt('strong','Number check — opens an empty conversation'),a,elt('p',listingOfferPreview?'WhatsApp registration and owner consent are not verified. Nothing is sent. Use Prepare R1,188 listing invitation to open the reviewed business record.':'WhatsApp registration and owner consent are not verified. Nothing is sent. For the reviewed message and matching picture, use Prepare WhatsApp message instead.'));
   if(invitationDraft){const preview=elt('textarea');preview.readOnly=true;preview.rows=4;preview.value=invitationDraft({...p,area:p.area||'',city:''});preview.setAttribute('aria-label','Personalised WhatsApp invitation preview');draft.append(elt('strong',listingOfferPreview?'R1,188 listing invitation example — not for sending':'Invitation example — not yet approved for this recipient'),preview,elt('p','Confirm the business independently and record actual owner permission before preparing marketing material.'));}
   check.onclick=()=>{draft.hidden=!draft.hidden;check.setAttribute('aria-expanded',String(!draft.hidden));};check.setAttribute('aria-expanded','false');host.append(check,draft);
   if(invitationDraft&&onAddBusiness){
    const prepare=elt('button',listingOfferPreview?'Prepare R1,188 listing invitation':'Prepare WhatsApp message');prepare.type='button';prepare.className='button primary acq-check-whatsapp';
    const status=elt('p',listingOfferPreview?'Open or add the independently confirmed business, allocate its NBC and record owner permission. No offer is issued here.':'For a prefilled introduction, open or add the confirmed business and review recorded owner permission.');status.setAttribute('role','status');
    prepare.onclick=()=>{
     const record=host.closest('.acq-business-card')?.querySelector('[data-acq-record-action]');
     if(!record||record.disabled){status.textContent='Saved business status is still being checked. Please try again when Add Business or Contact is available.';return;}
     // Reuse the existing saved-record/independent-source flow. Do not
     // generate a send link from a public Google phone number.
     record.dispatchEvent(new CustomEvent('acq-prepare-whatsapp'));
    };
    host.append(prepare,status);if(benefitsPreview)host.append(benefitsPreview(p));
   }
  }else if(phone)host.append(elt('p','WhatsApp check unavailable for this phone format. Verify a South African number.'));
  host.append(elt('p',phone||website?'Verify the owner and obtain permission through an appropriate channel before marketing.':'Manual enquiry: visit the business address or inspect the original Google Maps listing.'));
 }
 async function lookupContact(p,host,button,updateStatus){
  const stamp=resultEpoch,activation=epoch;
  const cached=contactCache.get(p.placeId);
  if(cached&&cached.state!=='error'){paintContact(host,p,cached);updateStatus();return;}
  if(!/^[A-Za-z0-9_-]{10,200}$/.test(p.placeId)){const entry={state:'error',issue:'Invalid place reference.'};contactCache.set(p.placeId,entry);if(guided)render();else{paintContact(host,p,entry);updateStatus();}return;}
  if(guided){if(reviewBusy||!reviewAllowance.reserve()){syncReview();return;}reviewBusy=true;}
  contactCache.set(p.placeId,{state:'loading'});
  paintContact(host,p,{state:'loading'});button.disabled=true;updateStatus();if(guided)syncReview();
  try{
   // Only a deliberate click requests additional (potentially billable) fields.
   const url=new URL(CONTACT);url.searchParams.set('placeId',p.placeId);
   const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(!r.ok){const e=Error('Contact lookup unavailable');e.contactIssue=contactLookupIssue(r.status);throw e;}
   const d=await r.json();if(d.ok!==true||typeof d.phone!=='string'||typeof d.websiteUrl!=='string'){const e=Error('Contact lookup unavailable');e.contactIssue=contactLookupIssue();throw e;}
   if(stamp!==resultEpoch||activation!==epoch||!active)return;
   const entry={state:'ready',phone:d.phone.trim().slice(0,32),email:typeof d.email==='string'&&d.email.length<=254?d.email:'',websiteUrl:publicWebsite(d.websiteUrl)||''};
   contactCache.set(p.placeId,entry);if(simpleInvitations){if(activeContact?.placeId===p.placeId)paintContact(contactBody,p,entry);if(guided)render();else updateStatus();}else if(guided)render();else if(host.isConnected){paintContact(host,p,entry);updateStatus();}else renderCompactList(matchGoogle(places,registered).potential.filter(p=>layers[p.shopCategory]?.checked!==false));
  }catch(e){
   if(stamp!==resultEpoch||activation!==epoch||!active)return;
   const entry={state:'error',issue:e.contactIssue||'Network or response error.'};contactCache.set(p.placeId,entry);if(simpleInvitations){if(activeContact?.placeId===p.placeId)paintContact(contactBody,p,entry);if(guided)render();else updateStatus();}else if(guided)render();else if(host.isConnected){paintContact(host,p,entry);updateStatus();}else renderCompactList(matchGoogle(places,registered).potential.filter(p=>layers[p.shopCategory]?.checked!==false));
  }finally{if(guided)reviewBusy=false;if(stamp===resultEpoch&&activation===epoch&&button.isConnected)updateStatus();if(guided&&active)syncReview();}
 }
 function requestInvitationStatuses(statusTargets){
  if(!resolveInvitationStatuses||!statusTargets.length)return;
  const stamp=resultEpoch,activation=epoch,area=searchedArea;
  for(const p of statusTargets)invitationPending.add(p.placeId);
  Promise.resolve().then(()=>resolveInvitationStatuses(statusTargets,area)).then(matches=>{
   if(stamp!==resultEpoch||activation!==epoch||!active)return;
   let removed=false;
   for(const p of statusTargets){
    const value=matches?.get(p.placeId)||{state:'unavailable'};
    invitationPending.delete(p.placeId);invitationStatuses.set(p.placeId,value);
    if(simpleInvitations&&contactReviewQueue(value)!==contactView){removed=true;if(activeContact?.placeId===p.placeId&&hideContactedWhatsApp(value))closeContact();}
    else invitationRows.get(p.placeId)?.(value);
   }
   if(removed||simpleInvitations&&contactView==='needs')render();
  }).catch(()=>{if(stamp!==resultEpoch||activation!==epoch||!active)return;for(const p of statusTargets){invitationPending.delete(p.placeId);const value={state:'unavailable'};invitationStatuses.set(p.placeId,value);invitationRows.get(p.placeId)?.(value);}if(simpleInvitations&&contactView==='needs')render();});
 }
 function renderCompactList(visible){
  list.replaceChildren();visibleSaved.clear();invitationRows.clear();if(guided){reviewUnchecked=0;syncReview();}
  queueBar.hidden=!simpleInvitations||!resolveInvitationStatuses||!searchCompleted||searchPending;activeQueue.setAttribute('aria-pressed',String(contactView==='active'));needsQueue.setAttribute('aria-pressed',String(contactView==='needs'));
  if(searchPending){list.append(elt('p','Searching for businesses. Results will appear here.'));return;}
  if(searchError){list.append(elt('p','Search failed: '+searchError+' Check the town and try again.'));return;}
  if(!searchCompleted){list.append(elt('p','Enter a town or township and search to view businesses.'));return;}
  if(!visible.length){list.append(elt('p',places.length?'No businesses match the selected categories. Review the filters.':'No matching mapped businesses were returned. This is not proof that the area has no businesses. '+(guided?'Choose a wider search radius or another category and select Search this area deliberately.':'Check the location or choose another category.')));return;}
  const q=businessFilter.value.trim().toLowerCase();visible=visible.filter(p=>!q||String(p.name||'').toLowerCase().includes(q));
  if(guided){const eligible=visible.filter(p=>chains.checked||!chainName(p)),stats={number:0,unchecked:0,missing:0,failed:0,loading:0};for(const p of eligible)stats[phoneState(p)]++;reviewUnchecked=stats.unchecked;syncReview();list.append(elt('p',stats.number+' with phone · '+stats.unchecked+' not checked · '+stats.loading+' checking · '+stats.failed+' check unavailable · '+stats.missing+' no listed phone · '+(visible.length-eligible.length)+' chain listings hidden'));visible=eligible.filter(p=>simpleInvitations&&contactView==='needs'||phoneFilter.value==='all'||phoneState(p)===phoneFilter.value).sort((a,b)=>rank[phoneState(a)]-rank[phoneState(b)]);}
  if(!visible.length){list.append(elt('p','No results match this view. Change the phone filter or check additional listings.'));return;}
  const savedRows=[],statusTargets=[];
  if(simpleInvitations&&resolveInvitationStatuses){
   if(contactView==='needs')requestInvitationStatuses(visible.filter(p=>!invitationStatuses.has(p.placeId)&&!invitationPending.has(p.placeId)).slice(0,100));
   const hidden=visible.filter(p=>contactReviewQueue(invitationStatuses.get(p.placeId))==='sent').length;
   const needs=visible.filter(p=>contactReviewQueue(invitationStatuses.get(p.placeId))==='needs').length;
   visible=visible.filter(p=>contactReviewQueue(invitationStatuses.get(p.placeId))===contactView);
   if(hidden)list.append(elt('p',hidden+' previously contacted businesses hidden. View them in Sent WhatsApp.'));
   if(contactView==='active'&&needs)list.append(elt('p',needs+' moved to Needs contact or email.'));
   if(!visible.length){
    list.append(elt('p',contactView==='needs'?(invitationPending.size?'Checking saved contact outcomes…':'No matching businesses marked as needing contact or email in this search.'):'No active businesses in this view. Check Needs contact or email or Sent WhatsApp.'));
    return;
   }
  }
  list.append(elt('p','Showing '+Math.min(pageSize,visible.length)+' of '+visible.length+' businesses. Contact information is optional; no business is excluded for missing contact details.'));
  for(const p of visible.slice(0,pageSize)){
   const item=elt('article');item.className='acq-live-result acq-business-card';
   const identity=elt('div');identity.className='acq-live-identity';
   identity.append(elt('strong',p.name||'Public directory business'),elt('span',p.address||p.area||'Location on map'),elt('small',p.adminCategoryLabel||(p.shopCategory==='spaza'?'Spaza / local shop':p.shopCategory==='wholesale'?'Wholesaler':'Other local business')));
   const state=elt('span',phoneLabels[phoneState(p)]);state.className='acq-manual-chip';state.dataset.phoneState=phoneState(p);state.setAttribute('role','status');
   const savedStatus=elt('span','');savedStatus.className='acq-status';savedStatus.hidden=true;
   const actions=elt('div');actions.className='acq-contact-actions';
   const details=elt('div');details.className='acq-live-details';details.setAttribute('aria-live','polite');
   if(simpleInvitations){
    const channels=['email','website','whatsapp'];
    const badge=elt('span','');badge.className='acq-status';badge.setAttribute('role','status');
    const history=elt('div');history.className='footnote';
    const recover=elt('button','Record previously sent WhatsApp');recover.type='button';recover.className='button quiet';recover.hidden=true;
    recover.onclick=()=>{if(!active||!recover.isConnected||!invitationStatuses.get(p.placeId)?.canConfirmWhatsApp)return;openContact(p,'recover-whatsapp',recover);};
    const buttons=channels.map(channel=>{
     const b=elt('button',channel==='email'?'View email':channel==='website'?'View website':'View WhatsApp number');b.type='button';b.className=channel==='whatsapp'?'button primary acq-send-wa':'button quiet';
     tint(b,channel==='whatsapp'?'#087c49':channel==='email'?'#1556a0':'#6747a2');b.onclick=()=>openContact(p,channel,b);
     return b;
    });
    function applyInvitationStatus(value){
     if(!resolveInvitationStatuses)return;
     for(let n=0;n<channels.length;n++){
      const channel=channels[n],b=buttons[n],v=invitationButtonState(value,channel);
      b.textContent=v.label;b.disabled=v.disabled;
      b.dataset.invitationState=v.tone;
      tint(b,v.tone==='sent'?'#a55209':v.tone==='onboarded'?'#00565c':channel==='whatsapp'?'#087c49':channel==='email'?'#1556a0':'#6747a2');b.style.opacity=b.disabled&&!['sent','onboarded'].includes(v.tone)?'.65':'1';
     }
     badge.textContent=!value?'Checking business registration…':value.state==='onboarded'?(value.registrationStatus==='approved'?'Approved — on board':value.registrationStatus==='registered_pending'?'Registered — awaiting approval':'Business registered — review required'):value.whatsappSent?'WhatsApp sent · staff confirmed':value.state==='prepared'?'Invitation prepared':value.state==='review'||value.state==='unavailable'?'Status requires review':value.emailSent?'Email sent · staff confirmed':'No recorded invitation';
     history.replaceChildren();
     const stamp=t=>Number.isSafeInteger(t)&&t>0?new Date(t).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'}):'Not recorded';
     if(value?.whatsappSend)history.append(elt('p','WhatsApp sent by '+(value.whatsappSend.sentByName||'NBC')+' · '+stamp(value.whatsappSend.sentAt)));
     if(value?.whatsappVoucherSend&&value.whatsappIntroduction)history.append(elt('p','Voucher sent by '+(value.whatsappVoucherSend.sentByName||'NBC')+' · '+stamp(value.whatsappVoucherSend.sentAt)));
     if(value?.emailSend)history.append(elt('p','Email sent by '+(value.emailSend.sentByName||'NBC')+' · '+stamp(value.emailSend.sentAt)));
     if(value?.state==='onboarded'){history.append(elt('p','Seller signed up: '+stamp(value.signupAt)+' · '+(value.approvalStatus||'Pending')));if(value.claimAt)history.append(elt('p','Invitation claimed: '+stamp(value.claimAt)+(value.invitedByName?' · Original NBC: '+value.invitedByName:'')));}
     const geo=value?.registeredReporting||value?.reporting;if(geo)history.append(elt('p',[geo.province,geo.area,geo.category].filter(Boolean).join(' · ')));
     recover.hidden=value?.canConfirmWhatsApp!==true;
     const channel=activeContact?.placeId===p.placeId?activeContact.channel:null;
     if(channel==='recover-whatsapp'&&recover.hidden||channel&&['whatsapp','email'].includes(channel)&&invitationButtonState(value,channel).disabled)closeContact();
     const review=value?.contactReview;
     if(review?.whatsappUnavailable||review?.emailUnavailable||review?.websiteUnavailable)history.append(elt('p',[review.whatsappUnavailable?'No WhatsApp recorded':'',review.emailUnavailable?'No email recorded':'',review.websiteUnavailable?'No website recorded':''].filter(Boolean).join(' · ')));
    }
    actions.append(...buttons,...(resolveInvitationStatuses?[recover]:[]));
    if(resolveInvitationStatuses){invitationRows.set(p.placeId,applyInvitationStatus);applyInvitationStatus(invitationStatuses.get(p.placeId));if(!invitationStatuses.has(p.placeId)&&!invitationPending.has(p.placeId))statusTargets.push(p);}
    if(contactView==='needs'){const restore=elt('button','Restore to active contacts');restore.type='button';restore.className='button quiet';tint(restore,'#075f61');const notice=elt('p','');notice.setAttribute('role','status');restore.onclick=()=>void saveContactOutcome(p,'whatsapp',false,restore,notice);actions.append(restore,notice);}
    item.append(identity,state,...(resolveInvitationStatuses?[badge,history]:[]),actions,details);list.append(item);continue;
   }
   const contact=elt('button','View contact details');contact.type='button';contact.className='button quiet';
   const cached=contactCache.get(p.placeId);
   if(cached)paintContact(details,p,cached);
   else if(p.phone||p.websiteUrl)paintContact(details,p,{phone:p.phone,websiteUrl:p.websiteUrl});
   else details.append(elt('p',independent(p)?'Contact details not yet checked. WhatsApp not verified.':'Phone / website: not yet checked. Email not supplied by Google; WhatsApp not verified.'));
   function updateStatus(){const entry=contactCache.get(p.placeId),value=phoneState(p);state.textContent=phoneLabels[value];state.dataset.phoneState=value;contact.textContent=entry?.state==='error'?'Retry contact check':entry?.state==='loading'?'Checking contact…':entry?.state==='ready'?'Contact details checked':'View contact details';contact.dataset.contactCheck='true';contact.dataset.contactState=entry?.state||'unchecked';contact.disabled=entry?.state==='loading'||entry?.state==='ready'||(guided&&(reviewBusy||reviewAllowance.remaining===0));}
   updateStatus();contact.onclick=()=>lookupContact(p,details,contact,updateStatus);
   actions.append(contact,mapsLink(p));
   const mapButton=elt('button','Show on map');mapButton.type='button';mapButton.className='button quiet';
   mapButton.onclick=async()=>{mapPanel.open=true;const stamp=epoch;await ensureCompactMap();if(stamp!==epoch||!active)return;try{if(map){map.panTo(boundsFor(p));map.setZoom(Math.max(map.getZoom(),14));const marker=placesById.get(p.placeId);marker?.popup.open({map,anchor:marker.marker});}}catch{mapNotice.textContent='Map could not update. Business information remains available above.';}mapPanel.scrollIntoView({block:'nearest'});};
   actions.append(mapButton);
   if(onAddBusiness){
    let savedId=null;
    const add=elt('button','Add Business');add.type='button';add.className='button primary';
    add.dataset.acqRecordAction='true';
    function openBusiness(prepareWhatsApp=false){
     if(add.disabled||!active||!add.isConnected)return;
     if(savedId)onContactBusiness?.(savedId,prepareWhatsApp);
     else onAddBusiness(p,contactCache.get(p.placeId)?.state==='ready'?contactCache.get(p.placeId):{phone:p.phone||'',websiteUrl:p.websiteUrl||''},searchedArea?.area||town.value,searchedArea);
    }
    add.onclick=()=>openBusiness();
    add.addEventListener('acq-prepare-whatsapp',()=>openBusiness(true));
    actions.prepend(add);
    const row={id:p.placeId,setSaved(id){savedId=id;confirmedSaved.set(p.placeId,id);savedStatus.hidden=false;savedStatus.textContent='Added';savedStatus.dataset.state='interested';add.textContent='Contact';add.disabled=false;},button:add,state:savedStatus};
    visibleSaved.set(p.placeId,row);
    if(confirmedSaved.has(p.placeId))row.setSaved(confirmedSaved.get(p.placeId));
    savedRows.push(row);
   }
   item.append(identity,state,savedStatus,details,actions);list.append(item);
  }
  requestInvitationStatuses(statusTargets);
  if(resolveSavedPlaces&&savedRows.length){
   const stamp=resultEpoch,activation=epoch;
   for(const row of savedRows)if(!confirmedSaved.has(row.id))row.button.disabled=true;
   Promise.resolve().then(()=>resolveSavedPlaces(savedRows.map(r=>r.id))).then(matches=>{
    if(stamp!==resultEpoch||activation!==epoch||!active)return;
    for(const row of savedRows){if(!list.contains(row.button))continue;const id=confirmedSaved.get(row.id)||matches?.get(row.id);if(id)row.setSaved(id);else row.button.disabled=false;}
   }).catch(()=>{if(stamp!==resultEpoch||activation!==epoch||!active)return;for(const row of savedRows){if(list.contains(row.button)&&!confirmedSaved.has(row.id)){row.button.disabled=false;row.state.hidden=false;row.state.textContent='Saved status unavailable; duplicate check on save';}}});
  }
  if(resolveInvitationStatuses&&simpleInvitations){const refresh=elt('button','Refresh invitation and registration status');refresh.type='button';refresh.className='button quiet';refresh.onclick=()=>{if(invitationPending.size)return;invitationStatuses.clear();render();};list.append(refresh);}
  if(pageSize<visible.length){
   const more=elt('button','Show more businesses');more.type='button';more.className='button quiet';
   more.onclick=()=>{pageSize+=pageLength;render();};list.append(more);
  }
 }
 async function ensureCompactMap(){
  if(!compact||!active||!mapPanel.open)return;
  const stamp=epoch;
  try{
   mapNotice.textContent='Loading optional Google map…';
   await ensureGoogle();if(stamp!==epoch||!active||!mapPanel.open)return;
   mapNotice.textContent='';
   if(!map){
    canvas.style.display='block';
    map=new google.maps.Map(canvas,{center:center||{lat:-29.8587,lng:31.0218},zoom:11,mapTypeControl:false});
    render(true);
   }
  }catch(e){if(stamp!==epoch||!active)return;map=null;canvas.style.display='none';mapNotice.textContent='Map could not load. Business information remains available above.';}
 }
 if(compact)mapPanel.addEventListener('toggle',()=>{if(mapPanel.open)ensureCompactMap();});

 function render(markersOnly=false){
  paintRemotePaging();
  const groups=matchGoogle(places,registered),listed=groups.potential;
  const breakdown=categoryCounts(listed),visible=listed.filter(p=>layers[p.shopCategory]?.checked!==false);
  const warnings=searchCompleted?' · Spaza/local '+breakdown.spaza+' · Other businesses '+breakdown.variety+' · Wholesalers '+breakdown.wholesale:'';
  if(!searchPending)onDiscovery?.({state:searchCompleted?'ready':'not-searched',total:places.length,potential:listed.length,matched:groups.linked.length,byCategory:breakdown});
  count.replaceChildren();
  count.append(elt('strong',compact?(searchCompleted?places.length+' directory listings in current local search':'Directory search not completed'):registered.length+' Teyza mapped · '+(searchCompleted?groups.linked.length+' directory listings matched · '+listed.length+' potential leads'+warnings:'Directory search not completed')));
  if(places.some(independent)){attribution.replaceChildren(document.createTextNode('Business information: Overture Maps Foundation and data contributors. Unverified public listings. '));const link=elt('a','Data licenses and attribution');link.href='https://docs.overturemaps.org/attribution/';link.target='_blank';link.rel='noopener noreferrer';attribution.append(link);}else if(places.length){attribution.textContent='Business information: public map provider. Verify independently before saving or contacting.';}
  if(compact){if(!markersOnly)renderCompactList(visible);}else{
  list.replaceChildren();
  const hint=elt('p',compact?(places.length?'Current Google listings. Email addresses are not available from Google; this list is not a saved contact directory. Registration status is not checked.':'Enter your town or township and search the area.'):(places.length?'Potential leads are Google-listed businesses without a matching published Teyza Place ID. Verify the shop and owner before contacting or assigning an agent.':'Search a town or the current Google map area to see Google-listed shops and businesses.'));
  list.append(hint);}
  if(!map||!google)return;
  try{
  clearMarkers();placesById.clear();
  const records=[
   ...(showT.checked?registered.filter(good).map(p=>({...p,_googleOnly:false})):[]),
   ...(showG.checked?visible.filter(p=>!guided||chains.checked||!chainName(p)).map(p=>({...p,_googleOnly:true})):[])
  ];
  for(const p of records){
   const marker=new google.maps.Marker({map,position:boundsFor(p),title:(p.name||'Shop')+(p._googleOnly?' · Potential Teyza registration':' · Registered on Teyza'),
    icon:{path:google.maps.SymbolPath.CIRCLE,scale:7,fillColor:p._googleOnly?(p.shopCategory==='wholesale'?'#a563d7':p.shopCategory==='variety'?'#ed8b27':'#2b65ca'):p.verified===true?'#09945a':'#e1a42e',fillOpacity:.95,strokeColor:'#ffffff',strokeWeight:1.8}});
   const popup=new google.maps.InfoWindow({content:info(p)});
   marker.addListener('click',()=>popup.open({map,anchor:marker}));markers.push(marker);
   if(p._googleOnly)placesById.set(p.placeId,{marker,popup});
  }
  }catch(e){if(!compact)throw e;mapNotice.textContent='Map markers could not load. Business information remains available above.';return;}
  if(compact)return;
  for(const p of visible.slice(0,100)){
   const row=elt('button');row.type='button';row.className='tp-discovery-result';
   row.append(elt('strong',p.name||'Public directory business'));
   row.append(elt('span',p.address||p.area||'Location on map'));
   row.append(elt('small',sourceName(p)+' · '+(p.shopCategory==='spaza'?'Spaza / local shop':p.shopCategory==='wholesale'?'Wholesaler':'Other business')+(compact?(independent(p)?' · Contact details subject to verification':' · Email not supplied by Google'):' · No matching published Teyza listing')));
   row.onclick=()=>{map.panTo(boundsFor(p));map.setZoom(Math.max(map.getZoom(),14));const m=placesById.get(p.placeId);m?.popup.open({map,anchor:m.marker});};
   list.append(row);
  }
 }
 function loadMap(apiKey){return new Promise((resolve,reject)=>{
  if(window.google?.maps?.Map){resolve(window.google);return;}
  const cb='teyzaCombined_'+Math.random().toString(36).slice(2);let finished=false;
  const script=elt('script');const previous=window.gm_authFailure;
  const timeout=setTimeout(()=>finish(Error('Google Maps initialization timed out. Check billing, Maps JavaScript API and approved HTTP referrers.')),18000);
  function finish(err){if(finished)return;finished=true;clearTimeout(timeout);delete window[cb];if(err){window.gm_authFailure=previous;script.remove();reject(err);}else resolve(window.google);}
  window.gm_authFailure=()=>finish(Error('Browser key rejected. Allow https://teyza.co.za/* and https://www.teyza.co.za/*; enable Maps JavaScript API and billing.'));
  window[cb]=()=>window.google?.maps?.Map?finish():finish(Error('Google Maps did not provide the map API.'));
  script.src='https://maps.googleapis.com/maps/api/js?key='+encodeURIComponent(apiKey)+'&callback='+encodeURIComponent(cb)+'&v=weekly';
  script.async=true;script.onerror=()=>finish(Error('Cannot load Google Maps script.'));document.head.append(script);
 });}
 async function ensureGoogle(){
  if(google)return google;
  if(googleLoading)return googleLoading;
  const stamp=epoch;
  const task=(async()=>{
   const response=await fetch(CONFIG,{cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error('Google Maps is not configured for this site yet. The national Teyza map remains available.');
   const configuration=await response.json();
   const value=configuration?.browserKey;
   if(typeof value!=='string'||!/^AIza[A-Za-z0-9_-]{30,80}$/.test(value))
    throw Error('Google Maps browser configuration is invalid. The national Teyza map remains available.');
   const loadedGoogle=await loadMap(value);if(stamp!==epoch||!active)throw Error('Search closed.');google=loadedGoogle;return google;
  })();googleLoading=task;try{return await task;}finally{if(googleLoading===task)googleLoading=null;}
 }
 async function startMap(){
  if(active)return;
  active=true;const stamp=++epoch;start.disabled=true;
  if(compact){shown=true;search.disabled=false;onReady?.();render();status.textContent=guided?'Choose a province and confirm a town or township.':'Enter a town or township, choose a category, and select Search this area.';if(guided){paintGuide();paintDirectoryQuick();if(province.value!=='All provinces')void loadDirectory();}else if(autoSearch)void searchArea();else if(town.value.trim())autocomplete?.suggest();return;}
  status.textContent='Loading configured Google map…';
  try{
   await ensureGoogle();if(stamp!==epoch||!active)return;
   canvas.style.display='block';map=new google.maps.Map(canvas,{center:SA,zoom:5,mapTypeControl:false});
   shown=true;search.disabled=false;
   status.textContent='Google map ready. Select a province or town and search locally for additional Google-listed businesses.';
   onReady?.();render();
   // One bounded, non-recurring discovery sample gives operators live evidence
   // rather than an empty map. No national background crawling is performed.
   town.value='Durban';province.value='KwaZulu-Natal';category.value='all';
   map.setCenter({lat:-29.8587,lng:31.0218});map.setZoom(11);
   if(autoSearch)void searchArea(true);
  }catch(e){
   if(stamp!==epoch)return;active=false;start.disabled=false;
   if(!start.isConnected)controls.prepend(start);
   status.textContent=e.message||'Google Maps unavailable; the national Teyza map remains available.';
   if(!String(e.message||'').includes('not configured for this site'))report?.(e);
  }
 }
 start.onclick=startMap;
 async function locate(){
  const q=town.value.trim(),p=province.value;
  if(!q&&p==='All provinces'){if(compact)throw Error('Enter a town or township.');return;}
  if(compact){
   const selected=autocomplete?.selected();if(selected)return selected;
   const preset=resolvePilotArea(q,p);if(preset)return preset;
   if(p!=='All provinces'&&resolvePilotArea(q,'All provinces'))throw Error('The named pilot area is in another province. Choose its correct province or All provinces.');
   throw Error('Select the correct South African area from the suggestions before searching.');
  }
  const address=[q,p==='All provinces'?'':p,'South Africa'].filter(Boolean).join(', ');
  const geocoder=new google.maps.Geocoder();
  const matches=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Location lookup timed out. Try a supported pilot town or check the location.')),15000);
   try{geocoder.geocode({address,componentRestrictions:{country:'ZA'}},(results,code)=>{
    clearTimeout(timer);
    if(code==='OK'&&results?.length){resolve(results);return;}
    const status=/^[A-Z_]{2,40}$/.test(String(code))?code:'UNAVAILABLE';
    reject(Error('Could not locate that South African town/municipality ('+status+'). Check the town and province.'));
   });}catch(e){clearTimeout(timer);reject(Error('Location lookup unavailable.'));}
  });
  if(!active)return;const point=matches[0].geometry.location;
  if(compact){
   if(matches[0].partial_match)throw Error('Location only partially matched. Enter a more specific town and province.');
   return {lat:point.lat(),lng:point.lng(),radius:10000,label:matches[0].formatted_address||address};
  }
  if(!map)return;map.setCenter(point);map.setZoom(q?11:7);
 }
 function readDirectoryPaging(data){
  if(data?.provider!=='overture_maps'||!Number.isSafeInteger(data.matched)||data.matched<0||typeof data.hasMore!=='boolean')return null;
  if(data.hasMore&&(typeof data.nextCursor!=='string'||data.nextCursor.length>256||!/^[A-Za-z0-9_-]+$/.test(data.nextCursor)))throw Error('Directory returned an invalid page cursor.');
  return {matched:data.matched,cursor:data.hasMore?data.nextCursor:null};
 }
 function paintRemotePaging(message=''){
  if(!compact)return;
  const hasPages=searchCompleted&&!searchPending&&directoryPages.size>0;
  remotePaging.hidden=!hasPages;nextBatch.disabled=pageBusy;nextBatch.hidden=!hasPages||![...directoryPages.values()].some(p=>p.cursor);
  if(hasPages){const total=[...directoryPages.values()].reduce((n,p)=>n+p.matched,0);
   remoteNote.textContent=message||(places.length.toLocaleString('en-ZA')+' loaded · '+total.toLocaleString('en-ZA')+' directory matches in successful categories. Contact queues and local filters cover loaded results only.');}
 }
 async function loadDirectoryBatch(){
  if(!compact||!active||searchPending||!searchCompleted||pageBusy||!pagePlan)return;
  const plan=pagePlan,stamp=resultEpoch,activation=epoch;
  const pending=[...directoryPages].filter(([,p])=>p.cursor);if(!pending.length)return;
  pageBusy=true;paintRemotePaging('Loading the next directory results…');
  try{
   const results=await Promise.allSettled(pending.map(async ([kind,p])=>{
    const url=new URL(ENDPOINT);for(const [k,val] of Object.entries({lat:plan.lat,lon:plan.lon,radius:plan.radius,scope:ADMIN_SCOPE,category:kind,cursor:p.cursor,...(plan.query?{q:plan.query}:{})}))url.searchParams.set(k,String(val));
    const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(55000)});
    if(!response.ok)throw Error('Page unavailable (HTTP '+response.status+').');
    const data=await response.json(),paging=readDirectoryPaging(data);
    if(!paging||paging.matched!==p.matched||paging.cursor===p.cursor||!Array.isArray(data.entries)||data.entries.length>100||data.searchScope!==ADMIN_SCOPE||data.searchRadiusKm!==plan.radius/1000||data.category!==kind)throw Error('Directory page changed. Run a new search.');
    if(data.entries.some(e=>!good(e)||e.shopCategory!==kind||!independent(e)||!/^ovt_[a-f0-9]{64}$/.test(e.placeId||'')||!withinSearchRadius(e,plan.located)))throw Error('Directory page contains invalid listings.');
    return {kind,paging,entries:data.entries};
   }));
   if(!active||stamp!==resultEpoch||activation!==epoch||pagePlan!==plan)return;
   const unique=new Map(places.map(p=>[p.placeId,p]));let added=0,failed=0;
   for(const result of results){
    if(result.status!=='fulfilled'){failed++;continue;}
    const {kind,paging,entries}=result.value;
    // Never advance a page that contains duplicate IDs from an earlier batch.
    const ids=new Set(entries.map(p=>p.placeId));
    if(ids.size!==entries.length||entries.some(p=>unique.has(p.placeId))||(!entries.length&&paging.cursor)){failed++;continue;}
    for(const p of entries){unique.set(p.placeId,p);added++;}
    directoryPages.set(kind,paging);
   }
   places=[...unique.values()];pageSize+=Math.min(added,pageLength);render();
   if(failed)paintRemotePaging(added+' additional listings loaded; '+failed+' category page(s) failed. Retry the next page or run a new search.');
  }finally{if(stamp===resultEpoch&&activation===epoch&&pagePlan===plan){pageBusy=false;nextBatch.disabled=false;}}
 }
 async function searchArea(skipGeocode=false){
  if((compact?!active:!map)||searchPending)return;
  if(guided&&(!guideArea||guideStep===1)){nextHint.textContent='Confirm a community first.';return;}
  const stamp=epoch;searchPending=true;if(compact){resetPages();closeContact();contactView='active';resultEpoch++;invitationStatuses.clear();invitationPending.clear();invitationRows.clear();contactCache.clear();selectedContacts.clear();confirmedSaved.clear();visibleSaved.clear();businessFilter.value='';pageSize=pageLength;places=[];searchCompleted=false;searchError='';render();}
  search.disabled=true;if(compact){town.disabled=province.disabled=category.disabled=true;}radiusField.disabled=true;
  status.textContent=compact?'Searching for businesses in the selected area…':'Searching the directory around the selected map area…';
  onDiscovery?.({state:'loading',total:0,potential:0,matched:0});
  try{
   let located=guided?guideArea:skipGeocode?null:await locate();if(stamp!==epoch||!active||(!compact&&!map))return;
   if(guided&&radiusField.value!=='recommended'){const chosen=Number(radiusField.value);if(![5000,10000,20000,40000].includes(chosen))throw Error('Choose a valid search radius.');located={...located,radius:chosen};}
   const c=compact?located:map.getCenter(),lat=compact?c?.lat:c.lat(),lon=compact?c?.lng:c.lng();
   if(!Number.isFinite(lat)||!Number.isFinite(lon))throw Error('Could not locate the selected town.');
   const radius=compact?(located.radius||10000):20000;
   if(compact){searchedArea=located;center={lat,lng:lon};if(map){try{map.setCenter(center);}catch{mapNotice.textContent='Map could not update. Business information remains available below.';map=null;canvas.style.display='none';}}}
   if(lat < -35||lat > -22||lon < 16||lon > 34)throw Error('Map centre is outside the supported South African bounds.');
   if(!town.value.trim()&&province.value==='All provinces'&&Math.abs(lat-SA.lat)<0.02&&Math.abs(lon-SA.lng)<0.02)
    throw Error('Enter a town (such as Durban) or move the map to a populated area before searching.');
   // Each click is an explicit, bounded regional search. The existing Firebase
   // Places service holds the server key; this browser never accesses it.
   const kinds=category.value==='all'?['spaza','variety','wholesale']:[category.value];
   const query=compact?serverQuery.value.trim():'';
   const plan={lat,lon,radius,located,query};
   const searches=await Promise.allSettled(kinds.map(async kind=>{
    const url=new URL(ENDPOINT);
    url.searchParams.set('lat',String(lat));url.searchParams.set('lon',String(lon));
    if(compact){url.searchParams.set('radius',String(radius));url.searchParams.set('scope',ADMIN_SCOPE);}else url.searchParams.set('radius','20000');
    url.searchParams.set('category',kind);
    if(query)url.searchParams.set('q',query);
    const res=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(55000)});
    if(!res.ok){let detail='';try{const body=await res.json();detail=String(body.error||'').slice(0,120);}catch(_){}
     throw Error(kind+' discovery HTTP '+res.status+(detail?' ('+detail+')':''));}
    const data=await res.json();
    if(!Array.isArray(data.entries))throw Error(kind+' discovery returned no entries array');
    if(compact&&(data.searchScope!==ADMIN_SCOPE||data.searchRadiusKm!==radius/1000))throw Error('Matching national Admin search service not available. Retry after the backend is verified.');
    const diag=data.diagnostics;const valid=diag&&['queriesAttempted','queriesFailed','providerRows','outsideRadius','categoryExcluded','missingLocationOrClosed'].every(k=>Number.isSafeInteger(diag[k])&&diag[k]>=0);
    return {entries:data.entries.filter(good),warning:data.warning,diagnostics:valid?diag:null,kind,paging:readDirectoryPaging(data)};
   }));
   if(stamp!==epoch||!active)return;const successful=searches.filter(r=>r.status==='fulfilled');
   if(!successful.length)throw Error(searches.map(r=>r.reason?.message||'Discovery unavailable').join('; '));
   const unique=new Map();let excluded=0;
   for(const item of successful)for(const p of item.value.entries){if(compact&&!withinSearchRadius(p,located)){excluded++;continue;}if(p.placeId){if(guided)unique.set(p.placeId,preferAdminListing(unique.get(p.placeId),p));else if(!unique.has(p.placeId))unique.set(p.placeId,p);}}
   if(compact){pagePlan=plan;for(const r of successful)if(r.value.paging)directoryPages.set(r.value.kind,r.value.paging);}
   places=[...unique.values()];if(guided){guideStep=3;paintGuide();}searchCompleted=true;searchPending=false;render();
   const counts=matchGoogle(places,registered);
   const incomplete=successful.length<kinds.length||successful.some(r=>r.value.warning);
   status.textContent='Directory returned '+places.length+' nearby listings'+(compact?' within '+(radius/1000)+' km of '+located.label+'. Registration status and email availability are not established.':': '+counts.potential.length+' potential leads, '+counts.linked.length+' matched to Teyza.')+
    (incomplete?' Some searches were incomplete.':'')+(excluded?' '+excluded+' out-of-radius result(s) excluded by Admin.':'')+' Results are local and may not be exhaustive.';
   if(compact){const diagnostics=successful.map(r=>r.value.diagnostics).filter(Boolean);if(diagnostics.length===successful.length){const total=k=>diagnostics.reduce((sum,x)=>sum+x[k],0);status.textContent+=' Provider rows (including duplicates): '+total('providerRows')+' · outside radius: '+total('outsideRadius')+' · category excluded: '+total('categoryExcluded')+' · closed/unlocated: '+total('missingLocationOrClosed')+' · incomplete requests: '+total('queriesFailed')+' / '+total('queriesAttempted')+'.';}}
  }catch(e){if(stamp!==epoch)return;searchPending=false;status.textContent='Directory discovery failed: '+e.message;if(compact){searchError=e.message;render();}
   onDiscovery?.({state:'error',message:e.message,total:0,potential:0,matched:0});report?.(e);}
  finally{if(stamp===epoch){search.disabled=false;if(compact)town.disabled=province.disabled=category.disabled=false;radiusField.disabled=false;if(guided)paintGuide();}}
 }
 search.onclick=()=>searchArea();
 showT.onchange=render;showG.onchange=render;
 for(const input of Object.values(layers))input.onchange=render;
 return {panel,activate:()=>startMap(),closeContact,markInvitationSent(placeId,channel,confirmation){if(!active||!['whatsapp','email'].includes(channel)||confirmation?.recorded!==true)return;const old=invitationStatuses.get(placeId)||{state:'prepared'};const evidence={sentAt:confirmation.sentAt,sentByName:confirmation.sentByName};const intro=confirmation.communicationPurpose==='listing_introduction';const value={...old,[channel+'Sent']:true,[channel+'Send']:intro||!old[channel+'Introduction']?evidence:old[channel+'Introduction'],[channel+(intro?'Introduction':'VoucherSend')]:evidence,...(channel==='whatsapp'?{canConfirmWhatsApp:false}:{}),...(confirmation.registrationStatus?{registrationStatus:confirmation.registrationStatus,approvalStatus:confirmation.approvalStatus||null,signupAt:confirmation.signupAt||null}:{}),...(['approved','registered_pending','registered_review'].includes(confirmation.registrationStatus)?{state:'onboarded',businessName:old.businessName||places.find(p=>p.placeId===placeId)?.name||'Business'}:{})};invitationStatuses.set(placeId,value);if(simpleInvitations&&hideContactedWhatsApp(value)){if(activeContact?.placeId===placeId)closeContact();selectedContacts.delete(placeId);render();}else invitationRows.get(placeId)?.(value);},markSaved(placeId,id){if(!active||!places.some(p=>p.placeId===placeId)||typeof id!=='string'||!id)return;confirmedSaved.set(placeId,id);visibleSaved.get(placeId)?.setSaved(id);},setShops(items){registered=Array.isArray(items)?items.filter(good):[];if(shown)render();},clear(){resetPages();closeContact();contactView='active';autocomplete?.clear();resetDirectory();browseCache.clear();searchedArea=null;epoch++;resultEpoch++;invitationStatuses.clear();invitationPending.clear();invitationRows.clear();contactCache.clear();selectedContacts.clear();confirmedSaved.clear();visibleSaved.clear();searchError='';center=null;searchPending=false;clearMarkers();registered=[];places=[];searchCompleted=false;onDiscovery?.({state:'not-searched',total:0,potential:0,matched:0});if(map){for(const m of markers)m.setMap(null);}map=null;google=null;googleLoading=null;shown=false;active=false;canvas.style.display='none';start.disabled=false;search.disabled=true;town.disabled=province.disabled=category.disabled=false;list.replaceChildren();canvas.replaceChildren();mapPanel.open=false;if(start.isConnected)start.remove();}};
}
