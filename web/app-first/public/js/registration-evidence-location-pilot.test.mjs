import test from 'node:test';
import assert from 'node:assert/strict';
import {createEvidenceLocationApi,checkedDraft,checkedSearch} from './registration-evidence-location-pilot.mjs';
const id='ab'.repeat(32),searchId='a1a1a1a1-b2b2-4c4c-8d8d-e5e5e5e5e5e5',placeId='ovt_'+'a'.repeat(64);
const ready={schema:1,enabled:true,syntheticOnly:true,publicRegistrationEnabled:false,expiresAt:100000};
const draft={schema:1,status:'private_verification_draft',assets:[],legalType:'individual',province:'KwaZulu-Natal',location:null,registrationCreated:false,merchantAccess:false};
test('synthetic-only readiness required; evidence upload transmits raw body, not filename',async()=>{
 let allowed=false,calls=[],user={uid:'owner',getIdToken:async()=> 'synthetic'};
 const api=createEvidenceLocationApi({clock:()=>1000,session:()=>user,invitation:()=>id,fetchImpl:async(url,init)=>{
  calls.push({url,init});return new Response(JSON.stringify(url.endsWith('/readiness')?{...ready,enabled:allowed}:draft));
 }});
 await assert.rejects(()=>api.readiness());assert.equal(calls.length,1);
 await assert.rejects(()=>api.status());assert.equal(calls.length,1);
 allowed=true;await api.readiness();assert.deepEqual(await api.status(),draft);
 const file=new Blob(['synthetic only'],{type:'image/png'});
 await api.upload(file,'selfie','selfie',true);
 const request=calls.at(-1);assert(request.url.endsWith('/upload'));assert.equal(request.init.body,file);
 assert.equal(request.init.headers['X-Teyza-Evidence-Slot'],'selfie');assert.equal(request.init.redirect,'error');
 assert.throws(()=>checkedDraft({...draft,merchantAccess:true}));
 user=null;await assert.rejects(()=>api.status());
});
test('directory choices cannot masquerade as approvals or omit explicit review',()=>{
 const result={schema:1,status:'directory_suggestions',searchId,reviewRequired:true,locationReviewRequired:true,
 candidates:[{placeId,name:'Fixture shop',address:'Fixture road',distanceM:40,suggested:true}]};
 assert.equal(checkedSearch(result).candidates.length,1);
 assert.throws(()=>checkedSearch({...result,reviewRequired:false}));
 assert.throws(()=>checkedSearch({...result,candidates:[...result.candidates,...result.candidates]}));
 assert.throws(()=>checkedDraft({...draft,location:{kind:'existing',placeId,reviewRequired:true}}));
});
