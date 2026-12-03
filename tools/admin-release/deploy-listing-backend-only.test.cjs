'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sourcePatch,campaignClosed,allowedBaseline,auditDirectoryArchive,DIRECTORY_PREDECESSOR}=require('./deploy-listing-backend-only.cjs');
test('source patch targets only the reviewed HTTPS endpoint and only its source',()=>{
 const storage={bucket:'gcf-test-source',object:'reviewed.zip',generation:'1'};
 const patch=sourcePatch(storage);
 assert.equal(patch.name,'projects/business-lift-3c19c/locations/us-central1/functions/teyzaMobile');
 assert.deepEqual(patch.buildConfig,{source:{storageSource:storage}});
 assert.deepEqual(Object.keys(patch).sort(),['buildConfig','name']);
 assert.throws(()=>sourcePatch({bucket:'x',object:''}));
});
test('unknown source and active offer fail closed',()=>{
 assert.equal(allowedBaseline('0'.repeat(64)),false);
 assert(allowedBaseline('6d347ceca39021c05b01eae7a9e894cda8e3c29a405897f0e518314becc06eaa'));
 assert(campaignClosed(null));assert(campaignClosed({enabled:true,listingOffer:{enabled:false}}));
 assert(!campaignClosed({listingOffer:{enabled:true}}));assert(!campaignClosed({listingOffer:{directInvitationsEnabled:true}}));
});

test('Directory predecessor accepted only on complete, content-verified immutable archive, never hash alone',()=>{
 const sha='1'.repeat(64),expected=new Map([
 ['index.js',Buffer.from('exports.teyzaMobile=1;\n')],
 ['index.admin-only.js',Buffer.from('module.exports=require("./index");\n')],
 ['package.json',Buffer.from(JSON.stringify({main:'index.js',engines:{node:'22'}}))],
 ['package-lock.json',Buffer.from('{}\n')],
 ['nbc-registration-invite.js',Buffer.from('module.exports={};\n')],
 ['referral.test.js',Buffer.from('test data')]
 ]);
 const actual=new Map(expected);
 actual.set('package.json',Buffer.from(JSON.stringify({main:'index.admin-only.js',engines:{node:'22'}},null,2)+'\n'));
 actual.delete('referral.test.js');
 const audit=()=>({...auditDirectoryArchive([...actual.keys()].join('\n'),expected,n=>actual.get(n)),archiveSha256:sha});
 const ok=audit();assert.equal(ok.commit,DIRECTORY_PREDECESSOR);assert.equal(ok.pass,true);assert(allowedBaseline(sha,ok));assert(!allowedBaseline(sha));assert(!allowedBaseline('2'.repeat(64),ok));
 actual.set('index.js',Buffer.from('unexpected deployed change'));const changed=audit();assert(!changed.pass);assert(changed.differentTracked.includes('index.js'));assert(!allowedBaseline(sha,changed));
 actual.set('index.js',expected.get('index.js'));actual.delete('package-lock.json');assert(!allowedBaseline(sha,audit()));
 actual.set('package-lock.json',expected.get('package-lock.json'));actual.set('unexpected-runtime.js',Buffer.from('unknown'));assert(!allowedBaseline(sha,audit()));
});
