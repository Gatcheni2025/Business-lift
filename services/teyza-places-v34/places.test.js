'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {num,mapResult,discover,fetchPhoto,fetchContact,trustedPhotoUri,kindMatch} = require('./places');
const lat=-29.8587,lon=31.0218;
const place=(id,extra={})=>({id,displayName:{text:'Village Corner '+id},primaryType:'grocery_store',
  types:['grocery_store'],location:{latitude:lat,longitude:lon},...extra});
const json=data=>new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
test('missing coordinates stay invalid and generic grocery names are retained by type',()=>{
  assert.equal(num('',-90,90),null);assert.equal(num(undefined,-90,90),null);
  assert.equal(mapResult(place('one',{location:{longitude:lon}}),'spaza',lat,lon),null);
  assert.ok(kindMatch(place('one'),'spaza'));
  assert.ok(!kindMatch(place('one',{displayName:{text:'Tyre Shop'},primaryType:'car_repair',types:[]}),'spaza'));
});
test('preserve real ratings, opening state, photos and credits without inventing values',()=>{
  const photo={name:'places/ChIJ1234/photos/Photo_1234',authorAttributions:[{displayName:'Photographer',uri:'https://maps.google.com/contrib/123'}]};
  const mapped=mapResult(place('one',{photos:[photo],rating:4.7,userRatingCount:12,currentOpeningHours:{openNow:false}}),'spaza',lat,lon);
  assert.equal(mapped.rating,4.7);assert.equal(mapped.openNow,false);
  assert.match(mapped.photoUrl,/ref=places%2FChIJ1234%2Fphotos%2FPhoto_1234/);
  assert.equal(mapped.photoAttributions[0].name,'Photographer');
  const missing=mapResult(place('two'),'spaza',lat,lon);
  assert.equal(missing.photoRef,null);assert.equal(missing.openNow,null);assert.equal(missing.rating,null);
});
test('sparse searches paginate with identical parameters and prefer duplicate entries with photos',async()=>{
  const calls=[];
  const result=await discover({key:'test',lat,lon,radius:22000,kind:'spaza',fetchImpl:async(_,options)=>{
    const body=JSON.parse(options.body);calls.push(body);
    assert.match(options.headers['X-Goog-FieldMask'],/places.photos/);
    assert.match(options.headers['X-Goog-FieldMask'],/nextPageToken/);
    if(body.pageToken)return json({places:[place('one',{photos:[{name:'places/ChIJ1234/photos/Photo_1234'}]}),place('two')]});
    return json({places:[place('one')],nextPageToken:body.textQuery+'-next'});
  }});
  assert.equal(calls.length,8);
  for(const call of calls.filter(p=>p.pageToken)){
    const first=calls.find(p=>p.textQuery===call.textQuery&&!p.pageToken);
    const {pageToken,...rest}=call;
    assert.equal(pageToken,call.textQuery+'-next');assert.deepEqual(rest,first);
  }
  assert.equal(result.entries.length,2);assert.equal(result.photoCount,1);
});
test('enough unique first-page shops avoid extra pagination requests',async()=>{
  let calls=0;
  const result=await discover({key:'test',lat,lon,radius:22000,kind:'spaza',fetchImpl:async()=>{
    const batch=calls++;
    return json({places:Array.from({length:6},(_,i)=>place('batch-'+batch+'-'+i)),nextPageToken:'next'});
  }});
  assert.equal(calls,6);assert.equal(result.entries.length,36);
});
test('closed, distant and unrelated listings do not crowd out local shops',async()=>{
  const result=await discover({key:'test',lat,lon,radius:22000,kind:'spaza',fetchImpl:async()=>json({places:[
    place('near'),place('far',{location:{latitude:-26.2,longitude:28}}),place('closed',{businessStatus:'CLOSED_PERMANENTLY'}),
    place('car',{displayName:{text:'Auto Tyres'},types:['car_repair'],primaryType:'car_repair'})]})});
  assert.deepEqual(result.entries.map(p=>p.id),['google-near']);
});
test('one failed search leaves useful partial results available',async()=>{
  let i=0;const result=await discover({key:'test',lat,lon,radius:22000,kind:'spaza',
    fetchImpl:async()=>i++===0?new Response('',{status:503}):json({places:[place('near')]})});
  assert.equal(result.entries.length,1);assert.ok(result.warning);
});
test('photo proxy returns image bytes without sending the API key to image hosts',async()=>{
  const calls=[];
  const image=await fetchPhoto({key:'server-key',ref:'places/ChIJ1234/photos/Photo_1234',fetchImpl:async(url,options)=>{
    calls.push({url,options});
    if(calls.length===1)return json({photoUri:'https://lh3.googleusercontent.com/place-photo'});
    return new Response(Buffer.from([255,216,255,217]),{headers:{'content-type':'image/jpeg'}});
  }});
  assert.equal(calls[0].options.headers['X-Goog-Api-Key'],'server-key');
  assert.equal(calls[1].options.headers,undefined);assert.equal(calls[1].options.redirect,'error');
  assert.equal(image.contentType,'image/jpeg');assert.equal(image.bytes.length,4);
});
test('photo host validation rejects unexpected targets',async()=>{
  for(const uri of ['http://lh3.googleusercontent.com/p','https://googleusercontent.com.evil.example/p',
    'https://user:password@lh3.googleusercontent.com/p','https://127.0.0.1/p'])assert.equal(trustedPhotoUri(uri),null);
  await assert.rejects(fetchPhoto({key:'key',ref:'places/ChIJ1234/photos/Photo_1234',
    fetchImpl:async()=>json({photoUri:'https://untrusted.example/image'})}),/Invalid image host/);
});

test('Google-linked wholesalers are separated from ordinary retail and spaza categories',async()=>{
 const wholesale=place('bulk',{displayName:{text:'Durban Wholesale Cash and Carry'},
   primaryType:'wholesaler',types:['wholesaler']});
 const retail=place('mall',{displayName:{text:'Durban Shopping Mall'},
   primaryType:'shopping_mall',types:['shopping_mall']});
 assert.equal(kindMatch(wholesale,'wholesale'),true);
 assert.equal(kindMatch(wholesale,'spaza'),false);
 assert.equal(kindMatch(wholesale,'variety'),false);
 assert.equal(kindMatch(retail,'wholesale'),false);
 const result=await discover({key:'test',lat,lon,radius:22000,kind:'wholesale',
   fetchImpl:async()=>json({places:[wholesale,retail]})});
 assert.deepEqual(result.entries.map(e=>e.id),['google-bulk']);
 assert.equal(result.entries[0].isTeyzaMerchant,false);
 assert.equal(result.entries[0].shopCategory,'wholesale');
 assert.equal(result.entries[0].priceCents,undefined);
});

test('Other Businesses searches salons, furniture, upholsterers and plumbers separately',async()=>{
 const salons=place('salon',{displayName:{text:'Durban Hair Salon'},types:['beauty_salon'],primaryType:'beauty_salon'});
 const plumber=place('plumb',{displayName:{text:'Plumber on Call'},types:['plumber'],primaryType:'plumber'});
 const store=place('furniture',{displayName:{text:'Furniture and Upholstery'},types:['furniture_store'],primaryType:'furniture_store'});
 const wholesaler=place('wholesale',{displayName:{text:'Wholesale Cash and Carry'},types:['wholesaler'],primaryType:'wholesaler'});
 for(const result of [salons,plumber,store])assert.equal(kindMatch(result,'variety'),true);
 assert.equal(kindMatch(wholesaler,'variety'),false);
 const result=await discover({key:'test',lat,lon,radius:30000,kind:'variety',fetchImpl:async()=>json({places:[salons,plumber,store,wholesaler]})});
 assert.deepEqual(result.entries.map(x=>x.id).sort(),['google-furniture','google-plumb','google-salon']);
});
test('Business contact is fetched on demand and not with every Google Text Search',async()=>{
 let calls=0;
 const data=await discover({key:'test',lat,lon,radius:20000,kind:'wholesale',fetchImpl:async(_,opts)=>{
   calls++;
   assert(!opts.headers['X-Goog-FieldMask'].includes('nationalPhoneNumber'));
   return json({places:[place('supplier',{displayName:{text:'Wholesale Supplier Depot'}})]});
 }});
 assert(data.entries.length>0);assert(calls>0);
 const response=await fetchContact({key:'test',placeId:'ChIJwholesale123456',fetchImpl:async(url,opts)=>{
   assert(url.endsWith('/ChIJwholesale123456'));
   assert.equal(opts.headers['X-Goog-FieldMask'],'id,nationalPhoneNumber,websiteUri');
   return json({id:'ChIJwholesale123456',nationalPhoneNumber:'031 000 1234',websiteUri:'https://example.org'});
 }});
 assert.equal(response.phone,'031 000 1234');
 assert.equal(response.websiteUrl,'https://example.org');
});

test('Service-area plumber can be discovered without inventing location or distance',async()=>{
 const plumber=place('plumber123',{displayName:{text:'Durban Mobile Plumber'},
  location:undefined,primaryType:'plumber',types:['plumber']});
 const result=await discover({key:'test',lat,lon,radius:30000,kind:'variety',
  fetchImpl:async()=>json({places:[plumber]})});
 assert.equal(result.entries.length,1);
 assert.equal(result.entries[0].area,'Service area — check coverage');
 assert.equal(result.entries[0].latitude,null);
 assert.equal(result.entries[0].distanceKm,null);
});


test('Fast food, takeaway restaurants and service providers are discoverable as local businesses, not spaza', async()=>{
  const food=place('food',{displayName:{text:'Community Chicken Takeaway'},
    primaryType:'fast_food_restaurant',types:['fast_food_restaurant']});
  const tyre=place('tyres',{displayName:{text:'Tyre Repair Centre'},
    primaryType:'car_repair',types:['car_repair']});
  const laundry=place('laundry',{displayName:{text:'Neighbourhood Laundry'},
    primaryType:'laundry',types:['laundry']});
  for(const p of [food,tyre,laundry]){
    assert.equal(kindMatch(p,'variety'),true);
    assert.equal(kindMatch(p,'spaza'),false);
  }
  const result=await discover({key:'test',lat,lon,radius:20000,kind:'variety',
    fetchImpl:async()=>json({places:[food,tyre,laundry]})});
  assert.deepEqual(result.entries.map(e=>e.name).sort(),
    ['Community Chicken Takeaway','Neighbourhood Laundry','Tyre Repair Centre'].sort());
  assert(result.entries.every(e=>e.shopCategory==='variety'));
  assert(result.entries.every(e=>e.isTeyzaMerchant===false));
});

test('Explicit Admin location restriction covers all nine provinces without changing legacy shopper searches',async()=>{
 const {ADMIN_SCOPE,adminViewport}=require('./places');
 // Representative city centres for synthetic tests only, not live business records.
 const centres=[['Eastern Cape',-32.99,27.9],['Free State',-29.12,26.22],['Gauteng',-26.2,28.04],['KwaZulu-Natal',-29.86,31.02],['Limpopo',-23.9,29.45],['Mpumalanga',-25.47,30.98],['Northern Cape',-28.74,24.76],['North West',-25.67,27.24],['Western Cape',-33.93,18.42]];
 for(const [province,y,x] of centres){
  for(const [kind,type] of [['spaza','grocery_store'],['variety','restaurant'],['wholesale','wholesaler']]){
   const calls=[],near=place('near',{displayName:{text:'Synthetic '+type},primaryType:type,types:[type],location:{latitude:y,longitude:x}});
   const result=await discover({key:'test',lat:y,lon:x,radius:10000,kind,scope:ADMIN_SCOPE,fetchImpl:async(_,opts)=>{
    const b=JSON.parse(opts.body);calls.push(b);assert(!b.locationBias);assert.deepEqual(b.locationRestriction.rectangle,adminViewport(y,x,10000));assert(!opts.headers['X-Goog-FieldMask'].includes('nationalPhoneNumber'));
    return json({places:[near,{...near,id:'outside',location:{latitude:y+0.2,longitude:x}}, {...near,id:'no-coordinate',location:undefined}]});
   }});
   assert.equal(result.searchScope,ADMIN_SCOPE,province);assert.equal(result.searchRadiusKm,10);
   assert.deepEqual(result.entries.map(e=>e.id),['google-near'],province+' '+kind);
   assert.equal(result.diagnostics.queriesAttempted,calls.length);assert(result.diagnostics.outsideRadius>0);assert(result.diagnostics.missingLocationOrClosed>0);
  }
 }
 assert.throws(()=>adminViewport(0,0,10000),/Invalid/);
 assert.throws(()=>adminViewport(-28,25,0),/Invalid/);
 const legacy=await discover({key:'test',lat,lon,radius:5000,kind:'spaza',fetchImpl:async(_,opts)=>{
  const b=JSON.parse(opts.body);assert(b.locationBias.circle);assert(!b.locationRestriction);return json({places:[place('near')]});
 }});
 assert.equal(legacy.searchScope,undefined);assert.equal(legacy.diagnostics,undefined);
});
test('Admin pagination keeps its exact rectangle and reports partial and empty results distinctly',async()=>{
 const {ADMIN_SCOPE}=require('./places'),calls=[];
 const r=await discover({key:'test',lat,lon,radius:5000,kind:'spaza',scope:ADMIN_SCOPE,fetchImpl:async(_,opts)=>{
  const b=JSON.parse(opts.body);calls.push(b);
  if(b.textQuery==='tuck shop')return new Response('',{status:503});
  return json({places:[],...(!b.pageToken?{nextPageToken:b.textQuery+'-next'}:{})});
 }});
 assert.equal(calls.length,8);assert.equal(r.entries.length,0);assert.equal(r.diagnostics.providerRows,0);assert.equal(r.diagnostics.queriesFailed,1);assert(r.warning);
 for(const b of calls.filter(b=>b.pageToken)){const {pageToken,...rest}=b;assert.deepEqual(rest,calls.find(c=>c.textQuery===b.textQuery&&!c.pageToken));}
});

// The existing Admin CI runs this entrypoint. Include isolated open-directory regression tests.
require('./open-directory.test');
