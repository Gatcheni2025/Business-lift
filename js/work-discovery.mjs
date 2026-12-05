import {api,el} from './work-auth.mjs';
import {createFieldMap} from './work-map.mjs';
export function newSession(){if(crypto.randomUUID)return crypto.randomUUID();const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const hex=[...bytes].map(n=>n.toString(16).padStart(2,'0')).join('');return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);}
const locationNow=()=>new Promise((resolve,reject)=>{if(!navigator.geolocation){reject(Error('Location is not available on this device.'));return;}navigator.geolocation.getCurrentPosition(resolve,()=>reject(Error('Allow location access and try again, or search an address.')),{enableHighAccuracy:true,maximumAge:0,timeout:25000});});
export function nearbyPanel(root,{admin=false,onError=()=>{},onStartVisit=()=>{}}={}){
 let point=null,results=null,tab='directory',generation=0;
 const fieldMap=createFieldMap({onError});
 const status=el('p','Choose a town or use your location.','tiny'),input=el('input'),suggestions=el('div',undefined,'nearby-suggestions'),list=el('div',undefined,'nearby-results'),tabs=el('div',undefined,'nearby-tabs');input.type='search';input.placeholder='Town or township';input.autocomplete='off';input.setAttribute('aria-label','Search town or township');
 const btn=(text,fn,cls='outline')=>{const b=el('button',text,cls);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){onError(e);}finally{b.disabled=false;}};return b;};
 const search=async p=>{point=p;const ticket=++generation;status.textContent='Looking for nearby shops…';const found=await api(admin?'agent_admin_directory_nearby':'agent_directory_nearby',{latitude:p.latitude,longitude:p.longitude,radiusMeters:5000,category:category.value});if(ticket!==generation)return;results=found;status.textContent=(results.warning?results.warning+' ':'')+(results.partial?'Some Teyza or team records could not be included. ':'')+'Results are within about 5 km. Teyza results require a saved, current shop pin; locations, matches and business status must be checked.';draw();await fieldMap.show(p,found);};
 function directionsUrl(x){return 'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(x.latitude+','+x.longitude)+'&travelmode=driving';}
 function draw(){list.replaceChildren();for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.tab===tab));if(!results)return;const rows=tab==='directory'?results.directory:tab==='registered'?results.registered:results.leads;if(!rows.length){list.append(el('p',tab==='manual'?'No team-recorded shops in this area yet.':'No results in this search. This does not prove there are no shops.','tiny'));return;}for(const x of rows){const card=el('article',undefined,'nearby-card');if(tab==='directory'){const attribution=el('span','Overture Maps · Public listing','gmp-attribution');attribution.translate=false;card.append(attribution);}card.append(el('h3',x.name),el('p',x.address||'Address needs checking'),el('p',Number.isFinite(x.distanceMeters)?(x.distanceMeters/1000).toFixed(1)+' km away':'Location needs checking','tiny'));const state=tab==='registered'?'Registered with Teyza':x.possibleTeyzaMatch?'Possible Teyza match — verify':tab==='manual'?'Recorded by a field agent':'Directory listing · Verify Teyza status';card.append(el('span',state,'pill'));if(Number.isFinite(x.latitude)&&Number.isFinite(x.longitude)){
 const directions=el('a','Directions ↗');directions.href=directionsUrl(x);directions.target='_blank';directions.rel='noopener noreferrer';card.append(directions);
 }
 if(x.mapsUrl){const a=el('a','View listing ↗');a.href=x.mapsUrl;a.target='_blank';a.rel='noopener noreferrer';card.append(a);}
 if(!admin&&tab!=='registered'){const start=btn('Visit and register this shop',()=>onStartVisit({name:x.name,address:x.address||'',latitude:x.latitude,longitude:x.longitude,shopCategory:x.shopCategory||'spaza'}),'primary');card.append(start);}
 list.append(card);}}
 const title=el('div');title.append(el('span',admin?'AREA PLANNING':'STEP 1 OF 3 · FIND A SHOP','eyebrow'),el('h2',admin?'Search an agent’s area':'Choose an area and a shop'),el('p','Choose a town, or use your location. View Teyza-registered shops and nearby public directory listings. Select an unregistered opportunity to start a visit with the owner.'));
 const areas=[['','Choose an area'],['Durban central',-29.8587,31.0218],['Umlazi, Durban',-29.9667,30.8833],['Pinetown',-29.8167,30.85],['KwaMashu',-29.75,30.9833],['Pietermaritzburg',-29.6167,30.3833],['Soweto',-26.2485,27.854],['Pretoria',-25.7479,28.2293],['Cape Town',-33.9249,18.4241],['Gqeberha',-33.9608,25.6022],['Polokwane',-23.9045,29.4689]];
 const areaLabel=el('label','1. Choose your area'),areaSelect=el('select');areaSelect.setAttribute('aria-label','Select town or area');
 for(const [name] of areas){const option=el('option',name);option.value=name;areaSelect.append(option);}
 areaLabel.append(areaSelect);
 const controls=el('div',undefined,'nearby-controls'),label=el('label','Or search for a town');label.append(input);
 const categoryLabel=el('label','Business types'),category=el('select');category.setAttribute('aria-label','Search business types');
 for(const [value,text] of [['all','All shops, businesses and wholesalers'],['spaza','Spaza shops'],['variety','Other businesses'],['wholesale','Wholesalers']]){const option=el('option',text);option.value=value;category.append(option);}
 categoryLabel.append(category);
 const areaButton=btn('Show shops in this area',async()=>{const selected=areas.find(a=>a[0]===areaSelect.value);if(!selected||!Number.isFinite(selected[1]))throw Error('Choose a town or search your address first.');await search({latitude:selected[1],longitude:selected[2]});});
 controls.append(areaLabel,categoryLabel,areaButton,label,btn('Find town',async()=>{
  const term=input.value.trim(),ticket=++generation;
  if(term.length<2)throw Error('Enter a town or township.');
  suggestions.replaceChildren();
  const url=new URL('https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/locality-suggest');
  url.search=new URLSearchParams({q:term,province:'All provinces'});
  const response=await fetch(url,{signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error('Town lookup unavailable. Choose a listed area or use your location.');
  const data=await response.json();if(ticket!==generation)return;
  if(data.provider!=='overture_maps'||!Array.isArray(data.suggestions))throw Error('Town lookup unavailable.');
  for(const item of data.suggestions){
   if(!Number.isFinite(item.area?.lat)||!Number.isFinite(item.area?.lng))continue;
   suggestions.append(btn(item.label,async()=>{input.value=item.label;suggestions.replaceChildren();await search({latitude:item.area.lat,longitude:item.area.lng});}));
  }
  if(!suggestions.children.length)suggestions.append(el('p','No matching town. Choose a listed area or use your location.','tiny'));
 }),btn('Use my location',async()=>{const pos=await locationNow();await search(pos.coords);}));
 for(const [id,label] of [['directory','Directory listings'],['manual','Team recorded'],['registered','On Teyza']]){const b=btn(label,async()=>{tab=id;draw();});b.dataset.tab=id;tabs.append(b);}
 const guide=el('details',undefined,'agent-registration-guide');const guideTitle=el('summary','Registration steps and R90 eligibility');
 const steps=el('ol');for(const message of ['You must be an approved Teyza field agent. Check the map and confirm the shop is not already registered.','Visit with the owner’s permission. Tap Start owner-approved visit or New visit.','The owner creates or signs in to their own Teyza seller account; never ask for passwords, OTPs or bank details.','Capture a fresh shop GPS location, shop-front photograph and in-shop selfie.','Send the owner confirmation link. The owner confirms on their own device.','Submit the visit. Admin separately reviews the agent evidence and verifies the seller registration. Only a qualifying, newly registered and attributed shop may be considered for the R90 reward; this is not an automatic payment.'])steps.append(el('li',message));
 const ownerApp=el('a','Show owner how to get the Teyza App ↗');ownerApp.href='/download.html';ownerApp.target='_blank';ownerApp.rel='noopener noreferrer';
 guide.append(guideTitle,steps,ownerApp);
 root.replaceChildren(title,controls,suggestions,status,fieldMap.root,tabs,list,guide,el('p','Public listings come from Overture Maps and its contributors. Coverage is incomplete. Confirm the business with its owner.','nearby-note'));
 if(!admin){const details=el('details'),summary=el('summary','Record a shop you found'),form=el('form');details.append(summary,el('p','With the owner’s permission, record a shop yourself while you are there. Use details confirmed by the owner.','tiny'));for(const [name,title] of [['name','Shop name'],['address','Full shop address']]){const l=el('label',title),i=el('input');i.name=name;i.required=true;i.maxLength=name==='name'?160:350;l.append(i);form.append(l);}const agree=el('label',undefined,'check'),check=el('input');check.type='checkbox';check.required=true;agree.append(check,el('span','The owner agreed to this shop being recorded.'));form.append(agree);const save=el('button','Capture location and save','primary');save.type='submit';form.append(save);form.onsubmit=async e=>{e.preventDefault();if(!form.reportValidity())return;save.disabled=true;try{const pos=await locationNow(),data=Object.fromEntries(new FormData(form)),r=await api('agent_lead_add',{...data,googleStatus:'unknown',latitude:pos.coords.latitude,longitude:pos.coords.longitude,accuracy:pos.coords.accuracy,capturedAt:pos.timestamp,ownerPermission:true});status.textContent=r.alreadyExists?'This shop has already been recorded.':'Shop recorded for the field team.';form.reset();details.open=false;tab='manual';await search(pos.coords);}catch(err){onError(err);}finally{save.disabled=false;}};details.append(form);root.append(details);}
 return {setAddress(address){input.value=address;root.scrollIntoView({block:'start',behavior:'smooth'});input.focus();},clear(){generation++;point=null;results=null;fieldMap.clear();input.value='';list.replaceChildren();suggestions.replaceChildren();status.textContent='Choose a town or use your location.';}};
}
