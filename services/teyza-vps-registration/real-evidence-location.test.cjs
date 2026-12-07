'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createRealEvidenceLocation}=require('./real-evidence-location.cjs');
const now=Date.now(),uid='fixture-owner',token='synthetic-token',key=crypto.randomBytes(32),placeId='ovt_'+'a'.repeat(64);
const identity={firebaseUid:uid,providerId:'google.com',providerSubject:'fixture-subject',email:'fixture@example.invalid',emailVerified:true};
const image=Buffer.from([255,216,255,1,2,255,217]);
function fixture(publicMode=false){
 let contextHash='b'.repeat(64),assets=[],location=null,scans=0,lookups=0,failed=false,directoryDown=false;
 const intakeId=crypto.randomUUID(),queries=[];
 const service=createRealEvidenceLocation({clock:()=>now,verify:async()=>identity,...(publicMode?{publicAdmission:true}:{allowedUidHash:crypto.createHash('sha256').update(uid).digest('hex')}),
  encryptionKey:key,processImage:async()=>{scans++;if(failed)throw Error('scanner unavailable');return image;},
  fetchImpl:async url=>{lookups++;assert.equal(url.host,'api.teyza.co.za');if(directoryDown)return new Response('',{status:429});return new Response(JSON.stringify({ok:true,provider:'overture_maps',entries:[{id:placeId,origin:'overture_maps',name:'Fixture Market',latitude:-29.8588,longitude:31.0218,address:'1 Example Road'}]}));},
  db:{query:async(sql,params)=>{queries.push({sql,params});
   if(sql.includes('real_evidence_save')){
    assert.equal(params[4],contextHash);assert(!params[10].equals(image));assets=assets.filter(a=>a.slot!==params[6]);assets.push({slot:params[6],assetId:params[5],kind:params[7]});location=null;
   }
   if(sql.includes('real_location_save'))location={kind:params[7],placeId:params[8],reviewRequired:true};
   return {rows:[{response:{status:200,intakeId,contextHash,name:'Fixture Market',province:'KwaZulu-Natal',legalType:'individual',assets,location}}]};
  }}});
 return {service,queries,counts:()=>({scans,lookups}),fail:()=>{failed=true;},change:()=>{contextHash='c'.repeat(64);},directoryDown:()=>{directoryDown=true;}};
}
const location={latitude:-29.8587,longitude:31.0218,accuracyM:20,capturedAt:now,address:'1 Example Road',area:'Example area',city:'Durban',onSiteDeclared:true,locationPublicationConsent:true};
const upload=(s,slot,kind)=>s.upload({idToken:token,slot,kind,mime:'image/jpeg',bytes:image,consent:true});
test('three purpose-bound encrypted assets precede directory lookup; claim requires explicit authority and recheck',async()=>{
 const f=fixture(),s=f.service;
 await assert.rejects(()=>s.search({idToken:token,location}),e=>e.status===409);
 await assert.rejects(()=>upload(s,'legal','company_registration'),e=>e.status===400);
 await upload(s,'selfie','selfie');await upload(s,'frontage','shop_front');await upload(s,'legal','id');
 assert.equal((await s.status({idToken:token})).assets.length,3);
 await assert.rejects(()=>s.search({idToken:token,location:{...location,accuracyM:500}}),e=>e.status===400);
 const result=await s.search({idToken:token,location});
 assert.equal(result.candidates[0].suggested,true);assert.equal(result.reviewRequired,true);
 const req={idToken:token,searchId:result.searchId,kind:'existing',placeId,ownerAuthorityDeclared:true};
 await assert.rejects(()=>s.saveClaim({...req,ownerAuthorityDeclared:false}),e=>e.status===400);
 await assert.rejects(()=>s.saveClaim({...req,placeId:'ovt_'+'f'.repeat(64)}),e=>e.status===400);
 const saved=await s.saveClaim(req);
 assert.equal(saved.location.placeId,placeId);assert.equal(saved.location.reviewRequired,true);assert.equal(saved.merchantAccess,false);
 assert.equal(f.counts().lookups,6);
 await assert.rejects(()=>s.saveClaim(req),e=>e.status===409);
});
test('scanner failure persists no asset; stale search cannot be saved after changed context',async()=>{
 const f=fixture(),s=f.service;
 await upload(s,'selfie','selfie');await upload(s,'frontage','shop_front');await upload(s,'legal','passport');
 const result=await s.search({idToken:token,location});f.change();
 await assert.rejects(()=>s.saveClaim({idToken:token,searchId:result.searchId,kind:'new',placeId:null,ownerAuthorityDeclared:true}),e=>e.status===409);
 f.fail();await assert.rejects(()=>upload(s,'selfie','selfie'));
 assert.equal(f.queries.filter(q=>q.sql.includes('real_evidence_save')).length,3);
});

test('new listing after existing claim requires a new successful search, retains review, and does not duplicate lookup',async()=>{
 const f=fixture(),s=f.service;
 await upload(s,'selfie','selfie');await upload(s,'frontage','shop_front');await upload(s,'legal','id');
 const first=await s.search({idToken:token,location});
 await s.saveClaim({idToken:token,searchId:first.searchId,kind:'existing',placeId,ownerAuthorityDeclared:true});
 await assert.rejects(()=>s.saveClaim({idToken:token,searchId:first.searchId,kind:'new',placeId:null,ownerAuthorityDeclared:true}),e=>e.status===409);
 const next=await s.search({idToken:token,location});
 assert.equal(f.counts().lookups,9);
 const request={idToken:token,searchId:next.searchId,kind:'new',placeId:null,ownerAuthorityDeclared:true};
 await assert.rejects(()=>s.saveClaim({...request,placeId}),e=>e.status===400);
 await assert.rejects(()=>s.saveClaim({...request,ownerAuthorityDeclared:false}),e=>e.status===400);
 const result=await s.saveClaim(request);
 assert.deepEqual(result.location,{kind:'new',placeId:null,reviewRequired:true});
 assert.equal(result.registrationCreated,false);assert.equal(result.merchantAccess,false);
 assert.equal(f.counts().lookups,9);
 const writes=f.queries.filter(q=>q.sql.includes('real_location_save'));
 assert.equal(writes.length,2);assert.equal(JSON.parse(writes[1].params[6]).duplicateReviewRequired,true);
 await assert.rejects(()=>s.saveClaim(request),e=>e.status===409);
 f.directoryDown();await assert.rejects(()=>s.search({idToken:token,location}),e=>e.status===503);
 assert.equal(f.queries.filter(q=>q.sql.includes('real_location_save')).length,2);
});
test('existing claims still require fresh directory recheck and fail closed on upstream rate limiting',async()=>{
 const f=fixture(),s=f.service;
 await upload(s,'selfie','selfie');await upload(s,'frontage','shop_front');await upload(s,'legal','id');
 const result=await s.search({idToken:token,location});
 f.directoryDown();
 await assert.rejects(()=>s.saveClaim({idToken:token,searchId:result.searchId,kind:'existing',placeId,ownerAuthorityDeclared:true}),e=>e.status===503);
 assert.equal(f.queries.filter(q=>q.sql.includes('real_location_save')).length,0);
});

test('fixed synthetic location is refused by real capture',async()=>{const {service}=fixture();await upload(service,'selfie','selfie');await upload(service,'frontage','shop_front');await upload(service,'legal','id');await assert.rejects(()=>service.search({idToken:token,location:{...location,address:'Synthetic acceptance address'}}),e=>e.status===400);});

test('public manual location preserves honest provenance, supports province correction and saves a pending address without a GPS fix',async()=>{
 const f=fixture(true),s=f.service;
 await upload(s,'selfie','selfie');await upload(s,'frontage','shop_front');await upload(s,'legal','id');
 const manual={...location,locationSource:'manual',province:'Gauteng',latitude:null,longitude:null,accuracyM:null,capturedAt:null,onSiteDeclared:false};
 await assert.rejects(()=>s.search({idToken:token,location:{...manual,accuracyM:1}}),e=>e.status===400);
 await assert.rejects(()=>s.search({idToken:token,location:{...manual,province:'Invalid'}}),e=>e.status===400);
 const found=await s.search({idToken:token,location:manual});assert.equal(found.directorySearchPending,true);assert.equal(f.counts().lookups,0);
 await assert.rejects(()=>s.saveClaim({idToken:token,searchId:found.searchId,kind:'existing',placeId,ownerAuthorityDeclared:true}),e=>e.status===400);
 await s.saveClaim({idToken:token,searchId:found.searchId,kind:'new',placeId:null,ownerAuthorityDeclared:true});
 let saved=JSON.parse(f.queries.filter(q=>q.sql.includes('real_location_save')).at(-1).params[6]);
 assert.equal(saved.province,'Gauteng');assert.equal(saved.accuracyM,null);assert.equal(saved.onSiteDeclared,false);assert.equal(saved.directorySearchPending,true);
 const pin={...manual,latitude:location.latitude,longitude:location.longitude,province:'KwaZulu-Natal'};
 const searched=await s.search({idToken:token,location:pin});assert.equal(searched.directorySearchPending,false);assert.equal(searched.candidates.length,1);
 await s.saveClaim({idToken:token,searchId:searched.searchId,kind:'existing',placeId,ownerAuthorityDeclared:true});
 saved=JSON.parse(f.queries.filter(q=>q.sql.includes('real_location_save')).at(-1).params[6]);assert.equal(saved.locationSource,'manual');assert.equal(saved.capturedAt,null);
 f.directoryDown();const deferred=await s.search({idToken:token,location:pin});assert.equal(deferred.directorySearchPending,true);assert.deepEqual(deferred.candidates,[]);
 await s.saveClaim({idToken:token,searchId:deferred.searchId,kind:'new',placeId:null,ownerAuthorityDeclared:true});
});
