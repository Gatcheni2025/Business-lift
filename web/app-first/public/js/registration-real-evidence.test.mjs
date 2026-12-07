import test from 'node:test';
import assert from 'node:assert/strict';
import {createRealEvidenceApi,evidenceNextPage} from './registration-real-evidence.mjs';
const key='a'.repeat(64),file=new Blob([new Uint8Array([1,2,3])],{type:'image/png'});
function fixture(syntheticOnly){
 const calls=[],user={uid:'fixture',getIdToken:async()=>'fixture-token'};
 const api=createRealEvidenceApi({session:()=>user,invitation:()=>key,fetchImpl:async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify(url.endsWith('/readiness')?{schema:1,enabled:true,syntheticOnly,publicRegistrationEnabled:false,expiresAt:Date.now()+60000}:{schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,assets:[],legalType:'individual',province:'KwaZulu-Natal',location:null}));}});
 return {api,calls};
}
test('real file upload requires explicit real readiness, never synthetic readiness',async()=>{
 const a=fixture(true);await assert.rejects(()=>a.api.readiness());await assert.rejects(()=>a.api.upload(file,'selfie','selfie',true));assert.equal(a.calls.length,1);
 const b=fixture(false);await b.api.readiness();await assert.rejects(()=>b.api.upload(file,'selfie','selfie',false));await b.api.upload(file,'selfie','selfie',true);
 assert.equal(b.calls.length,2);assert.equal(b.calls[1].url,'/api/registration/v1/private-evidence/upload');assert.equal(b.calls[1].init.body,file);
 assert.equal(b.calls[1].init.redirect,'error');
});

test('guided evidence starts at the first missing required document and never advances on an incomplete draft',()=>{
 const asset=slot=>({slot});const draft=(assets,location=null)=>({assets:assets.map(asset),location});
 assert.equal(evidenceNextPage(draft([])),0);assert.equal(evidenceNextPage(draft(['frontage','legal'])),0);
 assert.equal(evidenceNextPage(draft(['selfie'])),1);assert.equal(evidenceNextPage(draft(['selfie','legal'])),1);
 assert.equal(evidenceNextPage(draft(['selfie','frontage'])),2);assert.equal(evidenceNextPage(draft(['selfie','frontage','legal'])),3);
 assert.equal(evidenceNextPage(draft(['selfie','frontage','legal'],{kind:'new'})),4);
});
