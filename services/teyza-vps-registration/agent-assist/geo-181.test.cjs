'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {checkLocation,validGps}=require('./geo-181.cjs');
const time=1800000000000,g={latitude:-29.85,longitude:31,accuracyM:12,capturedAt:time,onSite:true};
const p={details:{name:'Teyza Fixture Barber'},contextHash:'c',evidenceRevision:'test'};
const entry={name:p.details.name,latitude:g.latitude,longitude:g.longitude,origin:'overture_maps',id:'ovt_'+'a'.repeat(64)};
const body={premises:g,ownerAuthority:true,publicationConsent:true};
const check=(rows=[],entries=[])=>checkLocation(p,body,async()=>rows,async()=>Response.json({ok:true,provider:'overture_maps',entries}),time);
test('a new on-site listing passes only after the complete directory and approved listing checks',async()=>{
 assert.equal((await check()).kind,'new');
 for(const change of [{accuracyM:51},{capturedAt:time-120001},{onSite:false},{latitude:4},{approved:true}]){
  assert.equal(validGps({...g,...change},time),false);
 }
 assert.equal(await check([], [entry]),null);
 const row={name:entry.name,placeId:entry.id,metres:12,ownerMatch:false};
 assert.equal(await check([row],[entry]),null);
 assert.equal((await check([{...row,ownerMatch:true}],[entry])).kind,'existing');
 assert.equal(await check([{...row,ownerMatch:true,metres:95}],[entry]),null);
 assert.equal(await check([row,row]),null);
 await assert.rejects(checkLocation(p,body,async()=>[],async()=>Response.json({ok:false}),time));
});
