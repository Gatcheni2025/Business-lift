'use strict';
// Server-only candidate adapter for the independent location/claim step.
// The gateway must load the owner/application and validated GPS receipt from
// trusted storage. Never accept recorded/geographyChecked proof fields from JSON.
const P=require('./registration-policy.cjs');
const categories=Object.freeze(['spaza','variety','wholesale']);
const radius=1000;
const id=v=>typeof v==='string'&&/^ovt_[a-f0-9]{64}$/.test(v);
const bounded=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const coord=(a,b)=>typeof a==='number'&&typeof b==='number'&&Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a)<=85&&Math.abs(b)<=180&&!(a===0&&b===0);
const fail=(m,status=409)=>Object.assign(new Error(m),{status});
function normal(s){
 return s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/&/g,' and ')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\bpty\s+ltd\b|\blimited\b|\bltd\b/g,'').trim().replace(/\s+/g,' ');
}
function matchName(a,b){
 const x=normal(a),y=normal(b);if(!x||!y)return false;if(x===y)return true;
 const left=new Set(x.split(' ')),right=new Set(y.split(' '));
 const overlap=[...left].filter(w=>right.has(w)).length;
 return overlap>=2&&overlap/Math.max(left.size,right.size)>=.67;
}
function distanceM(a,b,c,d){
 const p=Math.PI/180,x=(c-a)*p,y=(d-b)*p;
 const h=Math.sin(x/2)**2+Math.cos(a*p)*Math.cos(c*p)*Math.sin(y/2)**2;
 return 12742000*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
}
function validateContext(record,location,now){
 if(!record?.business||!bounded(record.business.name,250)||!coord(location?.latitude,location?.longitude)||
    P.readiness({...record,location},now).checks.location!==true||
    now-location.capturedAt>10*60*1000)throw fail('A fresh server-verified onsite location is required.');
}
async function readDirectory(fetchImpl,category,location){
 const url=new URL('https://api.teyza.co.za/v1/directory-search');
 url.search=new URLSearchParams({category,lat:String(location.latitude),lon:String(location.longitude),radius:String(radius)});
 const response=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
 if(!response.ok)throw fail('Directory search is unavailable. Retry before continuing.',503);
 if(Number(response.headers?.get('content-length')||0)>4000000)throw fail('Directory response exceeds limit.',503);
 const reader=response.body?.getReader();
 if(!reader)throw fail('Directory response is unavailable.',503);
 const chunks=[];let bytes=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   bytes+=value.byteLength;if(bytes>4000000){await reader.cancel();throw fail('Directory response exceeds limit.',503);}
   chunks.push(Buffer.from(value));}
 }finally{reader.releaseLock();}
 const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(data?.ok!==true||data.provider!=='overture_maps'||!Array.isArray(data.entries))
  throw fail('Directory search could not be verified.',503);
 return data.entries;
}
async function findClaimCandidates(record,location,{fetchImpl=globalThis.fetch,now=Date.now()}={}){
 validateContext(record,location,now);
 return searchDirectoryCandidates(record.business.name,location,{fetchImpl});
}
// Also usable for an explicitly unverified private pilot location. This
// function returns suggestions only; it cannot issue a location/claim proof.
async function searchDirectoryCandidates(name,location,{fetchImpl=globalThis.fetch}={}){
 if(!bounded(name,250)||!coord(location?.latitude,location?.longitude))throw fail('Invalid location search.',400);
 // All three categories must return a valid result. Partial failure cannot
 // establish absence; new listings still always require duplicate review.
 let groups;try{groups=await Promise.all(categories.map(c=>readDirectory(fetchImpl,c,location)));}
 catch(_){throw fail('Directory search is unavailable. Retry before continuing.',503);}
 const unique=new Map();
 for(const row of groups.flat()){
  if(row?.origin!=='overture_maps'||!id(row.id)||!bounded(row.name,250)||
    !coord(row.latitude,row.longitude))continue;
  const metres=Math.round(distanceM(location.latitude,location.longitude,row.latitude,row.longitude));
  if(metres>radius)continue;
  const nameMatched=matchName(name,row.name);
  // Show plausible name matches and nearby listings for manual recognition.
  if(!nameMatched&&metres>250)continue;
  const item={placeId:row.id,name:row.name.trim(),address:bounded(row.address,250)?row.address.trim():'',
   distanceM:metres,nameMatched,suggested:nameMatched&&metres<=250};
  if(!unique.has(item.placeId)||item.distanceM<unique.get(item.placeId).distanceM)unique.set(item.placeId,item);
 }
 const candidates=[...unique.values()].sort((a,b)=>Number(b.suggested)-Number(a.suggested)||
  Number(b.nameMatched)-Number(a.nameMatched)||a.distanceM-b.distanceM||a.placeId.localeCompare(b.placeId)).slice(0,12);
 return {schema:1,searchCompleted:true,candidates,reviewRequired:true};
}
async function prepareClaimProof(record,location,choice,options={}){
 const now=options.now??Date.now();
 const result=await findClaimCandidates(record,location,{...options,now});
 const base={ownerId:record.ownerId,businessId:record.id,revision:record.evidenceRevision,
  recordedAt:now,provider:'overture_maps',directorySearchCompleted:true,locationReceiptId:location.receiptId};
 if(choice?.kind==='new')return {...base,kind:'new',placeId:null,duplicateReviewRequired:true};
 if(choice?.kind!=='existing'||choice.ownerAuthorityDeclared!==true||!id(choice.placeId))
  throw fail('Choose a business and declare your authority to represent it.',400);
 const match=result.candidates.find(c=>c.placeId===choice.placeId);
 if(!match)throw fail('Selected business is no longer in the verified nearby results. Search again.');
 return {...base,kind:'existing',placeId:match.placeId,distanceM:match.distanceM,
  serverLookupVerified:true,ownerAuthorityDeclared:true,
  manualLocationReviewRequired:!match.suggested||match.distanceM>250};
}
module.exports={findClaimCandidates,prepareClaimProof,searchDirectoryCandidates,matchName,distanceM};
