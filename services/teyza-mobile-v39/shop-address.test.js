'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createShopAddress,addressDetails,DAY}=require('./shop-address');
const full={id:'address-123',formattedAddress:'12 Main Road, KwaMashu, Durban, South Africa',types:['street_address'],
 location:{latitude:-29.7402,longitude:30.992},addressComponents:[
  {longText:'12',types:['street_number']},{longText:'Main Road',types:['route']},
  {longText:'KwaMashu',types:['sublocality_level_1']},{longText:'Durban',types:['locality']},
  {longText:'South Africa',shortText:'ZA',types:['country']}]};
const token='11111111-1111-4111-8111-111111111111';
function fixture({place=full,fail=false}={}){
 let now=1000000;const requests=[];
 const api=createShopAddress({getPlacesKey:()=> 'private-server-key',getSigningKey:()=> 'private-signing-key',clock:()=>now,rate:async()=>{},
  fetchImpl:async(url,options)=>{requests.push({url,options});if(fail)throw new Error('private-server-key');
   return {ok:true,json:async()=>url.includes('places:autocomplete')?{suggestions:[{placePrediction:{placeId:full.id,text:{text:full.formattedAddress}}}]}:place};}});
 return {api,requests,advance:ms=>{now+=ms;}};
}
async function pick(api,uid='owner'){
 const results=await api.execute(uid,'seller_address_suggest',{query:'12 Main Road Durban',sessionToken:token});
 return api.execute(uid,'seller_address_select',{predictionToken:results.suggestions[0].predictionToken});
}
test('Autocomplete is South Africa only, uses a session through details and returns a signed full address',async()=>{
 const {api,requests}=fixture(),result=await pick(api);
 const body=JSON.parse(requests[0].options.body);assert.deepEqual(body.includedRegionCodes,['za']);assert.equal(body.sessionToken,token);
 assert.deepEqual(body.includedPrimaryTypes,['street_address','premise','subpremise']);
 assert(requests[1].url.includes('sessionToken='+token));assert.equal(requests[1].options.headers['X-Goog-FieldMask'],'id,formattedAddress,addressComponents,location,types');
 const saved=api.location('owner',{addressSelection:result.selection.addressSelection,unit:'Shop 4',latitude:0,city:'Cape Town'});
 assert.equal(saved.address,'Shop 4, '+full.formattedAddress);assert.equal(saved.latitude,-29.7402);assert.equal(saved.city,'Durban');
 assert.equal(saved.ownerUid,'owner');assert.equal(saved.countryCode,'ZA');assert.equal(saved.coordinatesExpireAt-saved.resolvedAt,30*DAY);
 assert(!JSON.stringify(result).includes('private-server-key'));assert(!JSON.stringify(result).includes('private-signing-key'));
});
test('Typed strings, altered receipts, another account and expired selections cannot become shop locations',async()=>{
 const f=fixture(),result=await pick(f.api),receipt=result.selection.addressSelection;
 for(const data of [{address:full.formattedAddress,latitude:-29.7402,longitude:30.992},{addressSelection:receipt+'x'}])
  assert.throws(()=>f.api.location('owner',data),e=>e.status===422);
 assert.throws(()=>f.api.location('other',{addressSelection:receipt}),e=>e.status===422);
 f.advance(31*60000);assert.throws(()=>f.api.location('owner',{addressSelection:receipt}),e=>e.status===422);
});
test('A prediction is bound to its account and cannot be submitted as a completed address',async()=>{
 const {api}=fixture(),suggested=await api.execute('owner','seller_address_suggest',{query:'12 Main Road',sessionToken:token});
 const predictionToken=suggested.suggestions[0].predictionToken;
 await assert.rejects(api.execute('other','seller_address_select',{predictionToken}),e=>e.status===422);
 assert.throws(()=>api.location('owner',{addressSelection:predictionToken}),e=>e.status===422);
});
test('Street-only, area-only, foreign and coordinate-free results cannot pass as full addresses',()=>{
 const variants=[{...full,types:['route'],addressComponents:full.addressComponents.filter(c=>!c.types.includes('street_number'))},
  {...full,types:['locality'],addressComponents:full.addressComponents.filter(c=>!c.types.includes('street_number')&&!c.types.includes('route'))},
  {...full,location:null},{...full,location:{latitude:0,longitude:0}},
  {...full,addressComponents:full.addressComponents.map(c=>c.types.includes('country')?{...c,shortText:'US'}:c)}];
 for(const place of variants)assert.throws(()=>addressDetails(place),e=>e.status===422);
});
test('Short queries do not call Google, invalid sessions are rejected and outages expose no credentials',async()=>{
 const {api,requests}=fixture();assert.deepEqual(await api.execute('owner','seller_address_suggest',{query:'12',sessionToken:token}),{suggestions:[]});
 assert.equal(requests.length,0);
 await assert.rejects(api.execute('owner','seller_address_suggest',{query:'12 Main',sessionToken:'reuse'}),e=>e.status===422);
 const unavailable=fixture({fail:true});await assert.rejects(pick(unavailable.api),e=>e.status===503&&!e.message.includes('private-server-key'));
});
test('A Google business claim is signed for one user, pre-fills a full address, and is never proof of ownership',async()=>{
 const {api,requests,advance}=fixture({place:{...full,displayName:{text:'Corner Shop'},businessStatus:'OPERATIONAL'}});
 const result=await api.execute('owner','seller_claim_suggest',{query:'Corner Shop Durban',sessionToken:token});
 assert.deepEqual(JSON.parse(requests[0].options.body).includedPrimaryTypes,['establishment']);
 const selected=await api.execute('owner','seller_claim_select',{predictionToken:result.suggestions[0].predictionToken});
 assert.equal(selected.claim.name,'Corner Shop');assert.equal(api.claim('owner',selected.claim.claimSelection),full.id);
 assert.equal(api.location('owner',{addressSelection:selected.claim.addressSelection.addressSelection}).address,full.formattedAddress);
 assert.throws(()=>api.claim('another',selected.claim.claimSelection),e=>e.status===422);
 assert.throws(()=>api.claim('owner',selected.claim.claimSelection+'x'),e=>e.status===422);
 advance(31*60000);assert.throws(()=>api.claim('owner',selected.claim.claimSelection),e=>e.status===422);
});
test('A business without a precise street address keeps its claim and asks for an address separately',async()=>{
 const incomplete={...full,displayName:{text:'Shop'},types:['store'],addressComponents:full.addressComponents.filter(x=>!x.types.includes('street_number'))};
 const {api}=fixture({place:incomplete});
 const result=await api.execute('owner','seller_claim_suggest',{query:'Shop Durban',sessionToken:token});
 const selection=await api.execute('owner','seller_claim_select',{predictionToken:result.suggestions[0].predictionToken});
 assert.equal(selection.claim.addressSelection,null);assert.equal(api.claim('owner',selection.claim.claimSelection),full.id);
});
test('A listing opened from discovery is fetched from Google and bound to the authenticated owner',async()=>{
 const {api,requests}=fixture({place:{...full,displayName:{text:'Corner Shop'}}});
 const selected=await api.execute('owner','seller_claim_by_id',{placeId:full.id,name:'Forged name'});
 assert.equal(selected.claim.name,'Corner Shop');assert.equal(api.claim('owner',selected.claim.claimSelection),full.id);
 assert.equal(requests.length,1);assert(requests[0].url.includes('/places/'+full.id));
 await assert.rejects(api.execute('owner','seller_claim_by_id',{placeId:'../bad'}),e=>e.status===422);
 assert.throws(()=>api.claim('another',selected.claim.claimSelection),e=>e.status===422);
});

test('Signed address detects an exact Google business name at the same location, not every shop sharing a building',async()=>{
 const requests=[];
 const api=createShopAddress({getPlacesKey:()=> 'private-key',getSigningKey:()=> 'private-signing-key',
  clock:()=>1000000,rate:async()=>{},
  fetchImpl:async(url,options)=>{
   requests.push({url,options});
   return {ok:true,json:async()=>url.includes('places:autocomplete')?
     {suggestions:[{placePrediction:{placeId:full.id,text:{text:full.formattedAddress}}}]}:
     url.includes('places:searchText')?{places:[
       {id:'google-corner-shop',displayName:{text:'Corner Spaza'},
        location:{latitude:-29.74021,longitude:30.99201},businessStatus:'OPERATIONAL'},
       {id:'another-tenant',displayName:{text:'Beauty Studio'},
        location:{latitude:-29.74021,longitude:30.99201}}
     ]}:full};
  }});
 const selected=await pick(api);
 const receipt=selected.selection.addressSelection;
 assert.equal(await api.matchingBusiness('owner',receipt,'Corner Spaza'),'google-corner-shop');
 assert.equal(await api.matchingBusiness('owner',receipt,'New Repair Shop'),null);
 await assert.rejects(api.matchingBusiness('wrong-uid',receipt,'Corner Spaza'),e=>e.status===422);
 assert(requests.some(x=>x.url.includes('places:searchText')));
});

test('Admin area details accept specific South African localities and reject unrelated or coarse results',()=>{
 const {adminAreaDetails,adminAreaActions,actions}=require('./shop-address');
 const place={id:'SyntheticArea123',formattedAddress:'KwaMashu, KwaZulu-Natal, South Africa',types:['sublocality_level_1'],location:{latitude:-29.7416,longitude:30.9902},addressComponents:[{types:['sublocality_level_1'],longText:'KwaMashu'},{types:['administrative_area_level_1'],longText:'KwaZulu-Natal'},{types:['country'],shortText:'ZA'}]};
 assert.equal(adminAreaDetails(place).area,'KwaMashu');assert.equal(adminAreaDetails(place).radius,5000);
 assert(adminAreaActions.has('admin_area_suggest'));assert(!actions.has('admin_area_suggest'));
 for(const bad of [{...place,types:['country']},{...place,location:{latitude:0,longitude:0}},{...place,addressComponents:place.addressComponents.map(x=>x.types.includes('country')?{...x,shortText:'US'}:x)}])assert.throws(()=>adminAreaDetails(bad),e=>e.status===422);
});

test('Independent owner address preview is signed, rate limited, and never contacts Google or grants a claim',async()=>{
 const calls=[];let now=1000000;
 const api=createShopAddress({getSigningKey:()=> 'private-signing-key',getPlacesKey:()=>{throw Error('Google key must not be used');},
  clock:()=>now,rate:async(...args)=>calls.push(args),fetchImpl:async()=>{throw Error('No remote requests allowed');}});
 const data={address:'Stand 12 near the community hall',area:'KwaMashu',city:'Durban',province:'KwaZulu-Natal',latitude:-29.7416,longitude:30.9902,accuracyMeters:18,confirmedOnSite:true,locationConsent:true};
 const r=await api.execute('owner','seller_owner_address_preview',data);
 assert.equal(r.previewOnly,true);assert.equal(r.selection.source,'owner_submitted_gps');assert.equal(r.selection.locationVerified,false);
 assert.equal(r.selection.reviewRequired,true);assert.equal(r.selection.countryConfirmed,false);assert.equal(calls[0][1],'owner-address-preview');
 const receipt=r.selection.ownerAddressReceipt;
 assert.equal(api.ownerAddressPreview('owner',receipt).latitude,data.latitude);
 assert.throws(()=>api.ownerAddressPreview('other',receipt),e=>e.status===422);
 assert.throws(()=>api.ownerAddressPreview('owner',receipt+'x'),e=>e.status===422);
 assert.throws(()=>api.location('owner',{addressSelection:receipt}),e=>e.status===422);
 assert.throws(()=>api.claim('owner',receipt),e=>e.status===422);
 await assert.rejects(api.matchingBusiness('owner',receipt,'Example'),e=>e.status===422);
 for(const delta of [{province:'Invalid'},{latitude:0},{accuracyMeters:101},{accuracyMeters:'18'},{confirmedOnSite:false},{locationConsent:false},{address:''}]){
  await assert.rejects(api.execute('owner','seller_owner_address_preview',{...data,...delta}),e=>e.status===422);
 }
 now+=31*60000;assert.throws(()=>api.ownerAddressPreview('owner',receipt),e=>e.status===422);
});

test('Independent owner registration accepts only UID-bound GPS and claim receipts; legacy provider is disabled',async()=>{
 const id='ovt_'+'a'.repeat(64);let directoryCalls=0;
 const api=createShopAddress({allowLegacyPlaces:false,getSigningKey:()=> 'private-signing-key',getPlacesKey:()=>{throw Error('Paid key read');},rate:async()=>{},fetchImpl:async()=>{throw Error('Paid request');},directoryFetch:async(url)=>{
  const u=new URL(url);assert.equal(u.hostname,'us-central1-business-lift-3c19c.cloudfunctions.net');assert.equal(u.searchParams.get('placeId'),id);directoryCalls++;
  return {ok:true,json:async()=>({ok:true,provider:'overture_maps',listing:{id,name:'Example Shop',address:'Example address'}})};
 }});
 const input={address:'Stand 12',area:'KwaMashu',city:'Durban',province:'KwaZulu-Natal',latitude:-29.74,longitude:30.99,accuracyMeters:15,confirmedOnSite:true,locationConsent:true};
 const {selection}=await api.execute('owner','seller_owner_address_preview',input);
 const data={ownerAddressReceipt:selection.ownerAddressReceipt,unit:'Shop A',latitude:0};
 const saved=api.location('owner',data);assert.equal(saved.latitude,input.latitude);assert.equal(saved.locationVerified,false);assert.equal(saved.source,'owner_submitted_gps');assert(!saved.coordinatesExpireAt);
 assert.throws(()=>api.location('other',data),e=>e.status===422);
 const {claim}=await api.execute('owner','seller_directory_claim_by_id',{placeId:id});
 assert.equal(directoryCalls,1);assert.equal(api.directoryClaim('owner',claim.claimSelection).placeId,id);
 assert.throws(()=>api.claim('owner',claim.claimSelection),e=>e.status===422);
 await assert.rejects(api.execute('owner','seller_address_suggest',{query:'12 Main Road',sessionToken:token}),e=>e.status===410);
});
