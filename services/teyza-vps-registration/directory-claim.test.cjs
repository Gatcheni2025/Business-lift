'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('./directory-claim.cjs'),P=require('./registration-policy.cjs');
const now=Date.UTC(2026,11,6,10);
const proof=o=>({ownerId:'owner-1',businessId:'business-1',revision:1,recordedAt:now,...o});
const record={id:'business-1',ownerId:'owner-1',revision:1,evidenceRevision:1,status:'draft',
 business:proof({name:'Example Market',province:'KwaZulu-Natal'})};
const location=proof({countryCode:'ZA',province:'KwaZulu-Natal',address:'1 Example Road',area:'Example Township',city:'Durban',
 latitude:-29.8587,longitude:31.0218,accuracyM:20,capturedAt:now-1000,onSiteDeclared:true,geographyChecked:true,receiptId:'geo-1'});
const placeId='ovt_'+'a'.repeat(64);
const entries=[{id:placeId,origin:'overture_maps',name:'Example Market (Pty) Ltd',address:'1 Example Road',
 latitude:-29.8588,longitude:31.0218,phone:'not-public-in-claim'},
 {id:'ovt_'+'b'.repeat(64),origin:'overture_maps',name:'Unrelated place',latitude:-29.87,longitude:31.0218},
 {id:'ovt_'+'c'.repeat(64),origin:'untrusted',name:'Example Market',latitude:-29.8588,longitude:31.0218}];
const fetchImpl=async url=>{
 assert.equal(url.host,'api.teyza.co.za');assert.equal(url.pathname,'/v1/directory-search');assert.equal(url.searchParams.get('radius'),'1000');
 return new Response(JSON.stringify({ok:true,provider:'overture_maps',entries}));
};
test('Nearby name matches are ranked once without contacts or approval',async()=>{
 const result=await C.findClaimCandidates(record,location,{fetchImpl,now});
 assert.equal(result.candidates.length,1);assert.equal(result.candidates[0].suggested,true);
 assert.equal(result.candidates[0].placeId,placeId);assert(!JSON.stringify(result).includes('not-public-in-claim'));
 assert.equal(result.reviewRequired,true);
});
test('Claim is deliberate, rechecked and remains pending Admin review',async()=>{
 await assert.rejects(()=>C.prepareClaimProof(record,location,{kind:'existing',placeId},{fetchImpl,now}));
 await assert.rejects(()=>C.prepareClaimProof(record,location,{kind:'existing',placeId:'ovt_'+'d'.repeat(64),ownerAuthorityDeclared:true},{fetchImpl,now}));
 const claim=await C.prepareClaimProof(record,location,{kind:'existing',placeId,ownerAuthorityDeclared:true},{fetchImpl,now});
 assert.equal(P.readiness({...record,location,claim},now).checks.claim,true);
 assert.equal(P.publicListing({...record,location,claim},{},{},now),null);
 const fresh=await C.prepareClaimProof(record,location,{kind:'new'},{fetchImpl,now});
 assert.equal(fresh.duplicateReviewRequired,true);assert.equal(fresh.placeId,null);
});
test('Failed, stale or inaccurate location searches cannot create new claim proofs',async()=>{
 await assert.rejects(()=>C.prepareClaimProof(record,location,{kind:'new'},{now,fetchImpl:async()=>new Response('',{status:503})}));
 await assert.rejects(()=>C.findClaimCandidates(record,{...location,accuracyM:500},{fetchImpl,now}));
 await assert.rejects(()=>C.findClaimCandidates(record,location,{fetchImpl,now:now+700000}));
});
