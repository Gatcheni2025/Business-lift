'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sourcePatch,encode,sameRuntime,acceptanceWrite}=require('./google-places-outreach-release.cjs');
const {decode}=require('./nbc-production-readiness.cjs');
const I=require('../../services/teyza-mobile-v39/nbc-registration-invite');
const at=Date.UTC(2026,11,4,8),province='KwaZulu-Natal';
const entries=['whatsapp','email'].map((channel,i)=>({id:'outreach_'+i,consultantUid:'nbc'+i,province,identity:I.identity('Synthetic business '+i,'12 Test Road',province),recipientHash:I.directContact(channel,i?'owner@example.test':'+27820000001'),channel,ownerConsented:true,termsAccepted:true,independentConfirmed:true}));
const pilot={enabled:true,termsVersion:I.OUTREACH_TERMS,startsAt:at,endsAt:at+I.PILOT_MAX,entries};
const old={enabled:false,acceptancePilot:{id:'original',identity:'a'.repeat(64),channel:'whatsapp',recipientHash:'b'.repeat(64)}};
const doc=v=>({updateTime:'2026-12-04T08:00:00Z',fields:encode(v).mapValue.fields});
test('Source patch includes only source and exact teyzaMobile name',()=>{
 const storageSource={bucket:'gcf-source-test',object:'test.zip',generation:'123'};
 assert.deepEqual(sourcePatch(storageSource),{name:'projects/business-lift-3c19c/locations/us-central1/functions/teyzaMobile',buildConfig:{source:{storageSource}}});
 assert.throws(()=>sourcePatch({bucket:'https://bad',object:'archive'}));
});
test('Readback comparator permits only new source, revision and update time',()=>{
 const a={source:{generation:'1'},revision:'old',updatedAt:'old',config:'same',runtime:'same',protected:{controls:'same'},unrelatedFunctions:'same'};
 const b={...a,source:{generation:'2'},revision:'new',updatedAt:'new'};
 assert(sameRuntime(a,b));for(const k of ['config','runtime','protected','unrelatedFunctions'])assert(!sameRuntime(a,{...b,[k]:'changed'}));
});
test('One CAS-protected field write adds exactly two consented businesses, not public or payment flags',()=>{
 const d=doc(old),w=acceptanceWrite(d,pilot);
 assert.deepEqual(w.updateMask,{fieldPaths:['outreachAcceptance']});
 assert.deepEqual(w.currentDocument,{updateTime:d.updateTime});
 assert.deepEqual(Object.keys(w.update.fields),['outreachAcceptance']);
 assert.deepEqual(decode(w.update.fields.outreachAcceptance),pilot);
 assert.deepEqual(decode({mapValue:{fields:d.fields}}),old);
 assert.equal(I.directReady({...old,outreachAcceptance:pilot}),false);
 for(const bad of [{...old,enabled:true},{...old,listingOffer:{paidListingAvailable:true}},{...old,outreachAcceptance:pilot}])assert.throws(()=>acceptanceWrite(doc(bad),pilot));
 for(const bad of [{...pilot,entries:entries.slice(0,1)},{...pilot,entries:[entries[0],{...entries[1],identity:entries[0].identity}]},{...pilot,entries:[entries[0],{...entries[1],ownerUid:'preexisting'}]},{...pilot,entries:[entries[0],{...entries[1],ownerConsented:false}]}])assert.throws(()=>acceptanceWrite(d,bad));
});
