'use strict';
const crypto=require('node:crypto'),D=require('./domain'),P=require('./publication');
const DAY=86400000,COORDINATE_TTL=30*DAY,SELECTION_TTL=30*60000;
const actions=new Set(['seller_address_suggest','seller_address_select','seller_claim_suggest','seller_claim_select','seller_claim_by_id','seller_address_match','seller_owner_address_preview','seller_directory_claim_by_id']);
const adminAreaActions=new Set(['admin_area_suggest','admin_area_select']);
const validPlaceId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{4,256}$/.test(value);
const session=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const DETAILS='id,formattedAddress,addressComponents,location,types';
const PROVINCES=new Set(['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']);
// A first-party submission, not independent geocoding, GPS attestation or
// proof of ownership. Bounding-box validation is not a country boundary test.
function ownerAddress(data){
 if(data.confirmedOnSite!==true||data.locationConsent!==true)D.fail(422,'Confirm that you are at the shop and that the location may be published after review.');
 const address=D.text(data.address,'street address or shop stand/landmark',250),area=D.text(data.area,'suburb or township',100),city=D.text(data.city,'town',100);
 if(address.length<5||area.length<2||city.length<2||!PROVINCES.has(data.province))D.fail(422,'Enter the full business address, township, town and province.');
 const {latitude,longitude,accuracyMeters}=data;
 if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||latitude< -35||latitude> -22||longitude<16||longitude>34||!Number.isFinite(accuracyMeters)||accuracyMeters<=0||accuracyMeters>100)
  D.fail(422,'Capture your shop location again with reported accuracy of 100 metres or better.');
 return {address,area,city,province:data.province,postalCode:D.text(data.postalCode||'','postal code',12,false),countryCode:'ZA',countryConfirmed:false,latitude,longitude,accuracyMeters,source:'owner_submitted_gps',locationVerified:false,reviewRequired:true};
}
function addressDetails(place){
 const parts=Array.isArray(place.addressComponents)?place.addressComponents:[];
 const component=(...types)=>{
  for(const type of types){const part=parts.find(p=>p.types?.includes(type));if(part?.longText)return part.longText;}
  return '';
 };
 const country=parts.find(p=>p.types?.includes('country'))?.shortText;
 const area=component('sublocality_level_1','sublocality','neighborhood','locality','administrative_area_level_3');
 const city=component('locality','postal_town','administrative_area_level_3','administrative_area_level_2');
 const types=place.types||[],number=component('street_number'),route=component('route');
 const building=component('premise','subpremise');
 // A street, suburb or city result alone is not an individual shop address.
 const precise=(number&&route)||(building&&route)||types.some(t=>['street_address','premise','subpremise'].includes(t));
 const latitude=place.location?.latitude,longitude=place.location?.longitude;
 if(country!=='ZA'||!precise||!area||!city||!P.coordinates(latitude,longitude)||!validPlaceId(place.id))
  D.fail(422,'Select a full South African street address with a street number or named building, suburb and town. A street or area alone is not enough.');
 return {placeId:place.id,address:D.text(place.formattedAddress,'selected street address',250),
  area:D.text(area,'suburb',100),city:D.text(city,'town',100),
  province:component('administrative_area_level_1'),postalCode:component('postal_code'),countryCode:'ZA',latitude,longitude};
}
// Area selection is ephemeral and separate from signed seller-address receipts.
function adminAreaDetails(place){
 const parts=Array.isArray(place.addressComponents)?place.addressComponents:[];
 const component=(...types)=>{for(const type of types){const p=parts.find(x=>x.types?.includes(type));if(p?.longText)return p.longText;}return '';};
 const areaTypes=['neighborhood','sublocality_level_5','sublocality_level_4','sublocality_level_3','sublocality_level_2','sublocality_level_1','sublocality','locality','postal_town','administrative_area_level_4','administrative_area_level_3','administrative_area_level_2'];
 const type=areaTypes.find(t=>place.types?.includes(t));
 const area=type?component(type,...areaTypes):'',province=component('administrative_area_level_1');
 const lat=place.location?.latitude,lng=place.location?.longitude;
 if(parts.find(x=>x.types?.includes('country'))?.shortText!=='ZA'||!type||!area||!province||!Number.isFinite(lat)||!Number.isFinite(lng)||lat< -35||lat> -22||lng<16||lng>34)
  D.fail(422,'Select a specific South African town, township, suburb or municipality, not a street, province or country.');
 return {area:D.text(area,'selected area',100),province:D.text(province,'province',100),label:D.text(place.formattedAddress,'selected area label',250),lat,lng,radius:/sublocality|neighborhood/.test(type)?5000:10000,source:'Google Maps'};
}
const DIRECTORY_URL='https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/listing';
const DIRECTORY_ID=/^ovt_[a-f0-9]{64}$/;
function createShopAddress({getPlacesKey=()=>'',getSigningKey=()=>'',fetchImpl=fetch,directoryFetch=fetch,allowLegacyPlaces=true,clock=Date.now,rate}){
 function signingKey(){const key=getSigningKey();if(!key)D.fail(503,'Address selection is temporarily unavailable. Please retry.');return key;}
 const signature=body=>crypto.createHmac('sha256',signingKey()).update('teyza-shop-address-v1\n'+body).digest();
 function seal(value){const body=Buffer.from(JSON.stringify(value)).toString('base64url');return body+'.'+signature(body).toString('base64url');}
 function open(token,uid,purpose){
  const invalid=()=>D.fail(422,'Select your full shop address from the suggestions again.');
  if(typeof token!=='string'||token.length>6000||!token.match(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/))return invalid();
  const [body,mac]=token.split('.'),expected=signature(body),actual=Buffer.from(mac,'base64url');
  if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))return invalid();
  let value;try{value=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch(_){return invalid();}
  if(value?.v!==1||value.uid!==uid||value.purpose!==purpose||!Number.isFinite(value.issuedAt)||!Number.isFinite(value.expiresAt)||
    value.issuedAt>clock()+60000||value.expiresAt<=clock()||value.expiresAt-value.issuedAt>SELECTION_TTL)return invalid();
  return value;
 }
 async function request(path,{body,fields}={}){
  if(!allowLegacyPlaces)D.fail(410,'Google address lookup has been retired. Update Teyza and enter your business address with GPS.');
  const key=getPlacesKey();if(!key)D.fail(503,'Address search is temporarily unavailable. Please retry or contact Teyza support.');
  try{
   const response=await fetchImpl('https://places.googleapis.com/v1/'+path,{
    method:body?'POST':'GET',headers:{'X-Goog-Api-Key':key,'X-Goog-FieldMask':fields,
      ...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(8500)});
   if(!response.ok)throw new Error('Address provider unavailable');
   return await response.json();
  }catch(_){D.fail(503,'Address search is temporarily unavailable. Please retry.');}
 }
 async function details(placeId,sessionToken,claim=false,area=false){
  if(!validPlaceId(placeId))D.fail(422,'Select an address from the suggestions.');
  const query=new URLSearchParams({languageCode:'en',regionCode:'ZA',...(sessionToken?{sessionToken}:{})});
  const place=await request('places/'+placeId+'?'+query,{fields:DETAILS+(claim?',displayName,businessStatus':'')});
  if(place.id!==placeId)D.fail(422,'That address changed. Search and select it again.');
  return claim||area?place:addressDetails(place);
 }
 async function execute(uid,action,data){
  if(action==='seller_owner_address_preview'){
   await rate(uid,'owner-address-preview',20,3600000);
   const selection=ownerAddress(data),issuedAt=clock();
   // Separate purpose: it cannot be used as a legacy address or claim receipt.
   // Activation requires the new client and explicit Admin review integration.
   return {selection:{...selection,ownerAddressReceipt:seal({v:1,purpose:'owner_address_preview',uid,issuedAt,expiresAt:issuedAt+SELECTION_TTL,...selection})},previewOnly:true};
  }
  if(action==='seller_directory_claim_by_id'){
   await rate(uid,'directory-claim-preview',20,3600000);
   if(typeof data.placeId!=='string'||!DIRECTORY_ID.test(data.placeId))D.fail(422,'Select an independent Teyza directory listing.');
   const u=new URL(DIRECTORY_URL);u.searchParams.set('placeId',data.placeId);
   let result;try{const response=await directoryFetch(u.href,{signal:AbortSignal.timeout(8500),redirect:'error'});if(!response.ok)throw Error('Listing unavailable');result=await response.json();}catch(_){D.fail(503,'The Teyza directory listing is unavailable. You can register a new business or retry.');}
   const p=result?.listing;
   if(result?.ok!==true||result.provider!=='overture_maps'||p?.id!==data.placeId||typeof p.name!=='string'||!p.name.trim()||p.name.length>120)D.fail(422,'The directory listing could not be confirmed.');
   const name=p.name,displayAddress=typeof p.address==='string'?p.address.slice(0,250):'',issuedAt=clock();
   return {claim:{name,displayAddress,provider:'overture_maps',placeId:p.id,claimSelection:seal({v:1,purpose:'directory_claim',uid,placeId:p.id,name,displayAddress,issuedAt,expiresAt:issuedAt+SELECTION_TTL})}};
  }
  if(action==='seller_address_match'){
   await rate(uid,'address-business-match',30,3600000);
   const match=await matchingBusiness(uid,data.addressSelection,data.businessName);
   if(!match)return {matched:false,claim:null};
   const {claim}=await execute(uid,'seller_claim_by_id',{placeId:match});
   // Only a suggestion; the selected street receipt remains independent.
   return {matched:true,claim};
  }
  const directClaim=action==='seller_claim_by_id',areaSearch=adminAreaActions.has(action);
  const claiming=action==='seller_claim_suggest'||action==='seller_claim_select'||directClaim;
  if(action==='seller_address_suggest'||action==='seller_claim_suggest'||action==='admin_area_suggest'){
   const input=D.text(data.query,'address search',180);
   if(input.length<(areaSearch?3:4))return {suggestions:[]};
   if(!session(data.sessionToken))D.fail(422,'Start a new address search.');
   await rate(uid,areaSearch?'admin-area-search':'address-search',120,600000);
   const result=await request('places:autocomplete',{fields:'suggestions.placePrediction.placeId,suggestions.placePrediction.text',
    body:{input,sessionToken:data.sessionToken,includedRegionCodes:['za'],languageCode:'en',regionCode:'ZA',
      includedPrimaryTypes:areaSearch?['(regions)']:claiming?['establishment']:['street_address','premise','subpremise'],includeQueryPredictions:false}});
   const issuedAt=clock(),expiresAt=issuedAt+SELECTION_TTL;
   return {suggestions:(Array.isArray(result.suggestions)?result.suggestions:[]).slice(0,5).flatMap(row=>{
    const p=row.placePrediction;
    if(!validPlaceId(p?.placeId)||typeof p.text?.text!=='string'||!p.text.text.trim()||p.text.text.length>350)return [];
    return [{placeId:p.placeId,label:p.text.text,predictionToken:seal({v:1,purpose:areaSearch?'admin_area_prediction':claiming?'claim_prediction':'prediction',uid,issuedAt,expiresAt,
      placeId:p.placeId,sessionToken:data.sessionToken})}];
   })};
  }
  if(directClaim&&!validPlaceId(data.placeId))D.fail(422,'Choose a Google Maps business to claim.');
  const prediction=directClaim?{placeId:data.placeId,sessionToken:null}:open(data.predictionToken,uid,areaSearch?'admin_area_prediction':claiming?'claim_prediction':'prediction');
  await rate(uid,areaSearch?'admin-area-select':'address-select',30,3600000);
  const place=await details(prediction.placeId,prediction.sessionToken,claiming,areaSearch),issuedAt=clock();
  if(areaSearch)return {area:adminAreaDetails(place)};
  if(claiming){
   const country=place.addressComponents?.find(p=>p.types?.includes('country'))?.shortText;
   if(country!=='ZA'||place.businessStatus==='CLOSED_PERMANENTLY')D.fail(422,'Choose a currently operating business in South Africa.');
   const name=D.text(place.displayName?.text||'','business name',120);
   let selected=null;
   try{selected=addressDetails(place);}catch(error){if(error.status!==422)throw error;}
   return {claim:{name,displayAddress:typeof place.formattedAddress==='string'?place.formattedAddress:'',
    claimSelection:seal({v:1,purpose:'claim',uid,placeId:prediction.placeId,issuedAt,expiresAt:issuedAt+SELECTION_TTL}),
    addressSelection:selected?{...selected,addressSelection:seal({v:1,purpose:'selection',uid,issuedAt,expiresAt:issuedAt+SELECTION_TTL,...selected})}:null}};
  }
  const selected=place;
  return {selection:{...selected,addressSelection:seal({v:1,purpose:'selection',uid,issuedAt,expiresAt:issuedAt+SELECTION_TTL,...selected})}};
 }
 // Compare the submitted business name with Google Places near the signed,
 // UID-bound street address. Street address alone is not proof of ownership:
 // a mall or mixed-use building may contain many unrelated businesses.
 async function matchingBusiness(uid,addressReceipt,businessName){
  const selected=open(addressReceipt,uid,'selection');
  const normalized=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const query=D.text(businessName,'business name',120)+' '+selected.address;
  const result=await request('places:searchText',{
   fields:'places.id,places.displayName,places.formattedAddress,places.location,places.businessStatus',
   body:{textQuery:query,languageCode:'en',regionCode:'ZA',
    locationBias:{circle:{center:{latitude:selected.latitude,longitude:selected.longitude},radius:75}}}});
  const matches=Array.isArray(result.places)?result.places:[];
  const exact=matches.find(place=>{
   if(!validPlaceId(place.id)||place.businessStatus==='CLOSED_PERMANENTLY')return false;
   if(normalized(place.displayName?.text)!==normalized(businessName))return false;
   const lat=place.location?.latitude,lon=place.location?.longitude;
   if(!P.coordinates(lat,lon))return false;
   // Local coordinate comparison only; provider coordinates never grant ownership.
   return Math.abs(lat-selected.latitude)<0.00065&&Math.abs(lon-selected.longitude)<0.0008;
  });
  return exact?.id||null;
 }
 function claim(uid,receipt){
  const selection=open(receipt,uid,'claim');
  if(!validPlaceId(selection.placeId))D.fail(422,'Search for your business again.');
  return selection.placeId;
 }
 function directoryClaim(uid,receipt){
  const s=open(receipt,uid,'directory_claim');
  if(!DIRECTORY_ID.test(s.placeId))D.fail(422,'Select your directory listing again.');
  return s;
 }
 function location(uid,data){
  if(data.ownerAddressReceipt){
   if(data.addressSelection)D.fail(422,'Choose only one address source.');
   const selected=open(data.ownerAddressReceipt,uid,'owner_address_preview');
   const unit=D.text(data.unit||'','shop or unit number',80,false);
   const address=D.text([unit,selected.address,selected.area,selected.city,selected.province].filter(Boolean).join(', '),'shop address',250);
   return {ownerUid:uid,address,streetAddress:selected.address,unit,area:selected.area,city:selected.city,province:selected.province,postalCode:selected.postalCode,countryCode:'ZA',source:'owner_submitted_gps',latitude:selected.latitude,longitude:selected.longitude,accuracyMeters:selected.accuracyMeters,locationVerified:false,reviewRequired:true,resolvedAt:selected.issuedAt,consentAt:clock(),updatedAt:clock()};
  }
  if(!allowLegacyPlaces)D.fail(410,'Update Teyza to confirm your address with GPS.');
  const selected=open(data.addressSelection,uid,'selection');
  const unit=D.text(data.unit||'','shop or unit number',80,false);
  const address=D.text((unit?unit+', ':'')+selected.address,'shop address',250);
  // Coordinates and area come only from the UID-bound server receipt, never client fields.
  return {ownerUid:uid,address,streetAddress:selected.address,unit,placeId:selected.placeId,area:selected.area,city:selected.city,
   province:selected.province,postalCode:selected.postalCode,countryCode:'ZA',source:'google_places',
   latitude:selected.latitude,longitude:selected.longitude,resolvedAt:selected.issuedAt,
   coordinatesExpireAt:selected.issuedAt+COORDINATE_TTL,coordinatesRefreshAt:selected.issuedAt+27*DAY,consentAt:clock(),updatedAt:clock()};
 }
 return {execute,location,claim,directoryClaim,matchingBusiness,ownerAddressPreview:(uid,receipt)=>open(receipt,uid,'owner_address_preview'),refresh:placeId=>details(placeId)};
}
module.exports={actions,adminAreaActions,createShopAddress,addressDetails,adminAreaDetails,ownerAddress,COORDINATE_TTL,DAY};
