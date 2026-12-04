'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {compatibleArchive,pureReader}=require('./paid-listing-worker-compat.cjs');
const {safeNewWorkerSpec,scheduledEntrypoint,jobSpec,checkJob,closedRuntimeLog,safeRuntimeIssue}=require('./paid-listing-final-infrastructure.cjs');
const source=path.join(__dirname,'../../services/teyza-mobile-v39'),read=n=>fs.readFileSync(path.join(source,n));
const credit=read('listing-credit.js'),billing=read('enhanced-listing-paystack.js'),C=require('../../services/teyza-mobile-v39/listing-credit'),E=require('../../services/teyza-mobile-v39/enhanced-listing-paystack');
const uid='synthetic_owner',now=Date.parse('2026-12-03T10:00:00Z');
const base={uid,shopName:'Synthetic business',address:'Synthetic address',category:'spaza',approvalStatus:'approved',listingPlan:'free',businessListingIntroduction:'Synthetic description'};
const id=crypto.createHash('sha256').update(JSON.stringify([base.uid,base.shopName,base.address,base.category].map(x=>x.toLowerCase()))).digest('hex');
const paid={...base,enhancedListingPaidEntitlement:{ownerUid:uid,planId:C.PLAN,provider:'paystack',environment:'live',businessIdentity:id,lastPaidReference:'TZL-'+'b'.repeat(32),lastPaidAt:now,paidThrough:C.endAt(now,1)}};
function moduleFrom(raw,requireFn){const m={exports:{}};new Function('require','module','exports',raw.toString())(requireFn,m,m.exports);return m.exports;}
function fixture(){
 const current=read('publication.js').toString();
 const start=current.indexOf(' const credit=Credit.state(uid,account,now),paid='),end=current.indexOf(' Object.assign(next,offers.exposed',start);
 assert(start>=0&&end>start);
 const legacy=current.slice(0,start)+current.slice(end);
 // Emulate the original old package: different entrypoint, unchanged lock,
 // same legacy projection structure. Production archive tests additionally
 // exercise the exact six archived modules before deployment.
 return new Map([['package.json',Buffer.from(JSON.stringify({engines:{node:'22'},main:'index.commerce-update.js'}))],['package-lock.json',Buffer.from('{"lockfileVersion":3}')],['index.commerce-update.js',Buffer.from('module.exports={}')],['publication.js',Buffer.from(legacy)],['unrelated.js',Buffer.from('untouched')],['listing-credit.js',credit]]);
}
test('Pure legacy reader exactly matches reviewed paid entitlement including expiry, tampering and voucher exclusion',()=>{
 const reader=moduleFrom(pureReader(billing),n=>n==='./listing-credit'?C:require(n));
 for(const a of [paid,{...paid,address:'Changed'},{...paid,deletionPending:true},{...paid,nbcRegistrationInviteId:'a'.repeat(64)},{...paid,enhancedListingPaidEntitlement:{...paid.enhancedListingPaidEntitlement,environment:'test'}},base])for(const t of [now,now+1000,C.endAt(now,1)])assert.deepEqual(reader.paidState(uid,a,t),E.paidState(uid,a,t));
 assert(reader.paidState(uid,paid,now)?.active);
 assert.equal(reader.paidState(uid,paid,C.endAt(now,1)),null);
});
test('Archive patch preserves entrypoint and every unrelated original byte; rejects incompatible source',()=>{
 const prior=fixture(),v=compatibleArchive(prior,credit,billing);
 assert.equal(v.report.entrypoint,'index.commerce-update.js');assert.deepEqual(v.report.changed,['publication.js']);assert.deepEqual(v.report.added,['enhanced-listing-projection.js']);
 for(const [n,raw] of prior)if(n!=='publication.js')assert(v.files.get(n).equals(raw),n);
 assert(v.files.get('publication.js').toString().includes("require('./enhanced-listing-projection').paidState"));
 assert.throws(()=>compatibleArchive(new Map([...prior,['publication.js',Buffer.from('module.exports={}')]]),credit,billing));
 assert.throws(()=>compatibleArchive(new Map([...prior,['listing-credit.js',Buffer.from('bad credit')]]),credit,billing));
});
test('Windows CRLF and Git LF produce the identical pure reader and preserve archived bytes',()=>{
 const lf=b=>Buffer.from(b.toString().replace(/\r\n/g,'\n'));
 const crlf=b=>Buffer.from(lf(b).toString().replace(/\n/g,'\r\n'));
 assert.deepEqual(pureReader(lf(billing)),pureReader(crlf(billing)));
 for(const ending of [lf,crlf]){
  const prior=fixture();prior.set('publication.js',ending(prior.get('publication.js')));
  // Archived credit may use a different newline convention; retain it.
  prior.set('listing-credit.js',crlf(credit));
  const v=compatibleArchive(prior,lf(credit),crlf(billing));
  assert(v.files.get('listing-credit.js').equals(prior.get('listing-credit.js')));
  for(const [n,raw] of prior)if(n!=='publication.js')assert(v.files.get(n).equals(raw),n);
  const patched=v.files.get('publication.js');
  assert(patched.equals(ending(patched)));
  const reader=moduleFrom(v.files.get('enhanced-listing-projection.js'),n=>n==='./listing-credit'?C:require(n));
  assert.deepEqual(reader.paidState(uid,paid,now),E.paidState(uid,paid,now));
 }
});
test('Private renewal worker uses only existing Paystack binding and runtime identity, no broad secrets',()=>{
 const sa='983479810697-compute@developer.gserviceaccount.com',s={serviceConfig:{serviceAccountEmail:sa,environmentVariables:{FIREBASE_CONFIG:'{"projectId":"business-lift-3c19c"}',TEYZA_OTHER:'omit'},secretEnvironmentVariables:[{key:'TEYZA_PAYSTACK_SECRET_KEY',secret:'TEYZA_PAYSTACK_SECRET_KEY',projectId:'business-lift-3c19c',version:'3'},{key:'OTHER',secret:'OTHER',version:'1'}]}};
 const spec=safeNewWorkerSpec(s,s,{bucket:'test-bucket',object:'test.zip'});
 assert.equal(spec.buildConfig.entryPoint,'teyzaEnhancedListingSweep');assert.equal(spec.serviceConfig.timeoutSeconds,540);assert.equal(spec.serviceConfig.maxInstanceCount,1);assert.equal(spec.serviceConfig.maxInstanceRequestConcurrency,1);
 assert.deepEqual(Object.keys(spec.serviceConfig.environmentVariables),['FIREBASE_CONFIG']);assert.equal(spec.serviceConfig.secretEnvironmentVariables.length,1);assert(!spec.eventTrigger);
 assert.throws(()=>safeNewWorkerSpec({...s,serviceConfig:{...s.serviceConfig,serviceAccountEmail:'different@example.test'}},s,{bucket:'test-bucket',object:'test.zip'}));
 const wrapper=scheduledEntrypoint().toString();assert.doesNotThrow(()=>new Function(wrapper));assert(wrapper.includes('metadata.google.internal'));assert(wrapper.includes("getProjectId:()=>PROJECT"));assert(wrapper.includes("TEYZA_ENHANCED_LISTING_SWEEP"));
 assert(!wrapper.includes('process.env.GCLOUD_PROJECT='));
});
test('Scheduler is a private OIDC POST every 15 minutes; never accepts alternate principal or unauthenticated target',()=>{
 const sa='983479810697-compute@developer.gserviceaccount.com',spec=jobSpec('https://example-worker.run.app',sa),actual={...spec,state:'ENABLED'};
 assert.equal(spec.schedule,'*/15 * * * *');assert(checkJob(actual,spec));
 assert(!checkJob({...actual,httpTarget:{...actual.httpTarget,oidcToken:{serviceAccountEmail:'other@example.test',audience:actual.httpTarget.uri}}},spec));
 assert(!checkJob({...actual,retryConfig:{retryCount:1}},spec));assert(!checkJob({...actual,state:'PAUSED'},spec));
 assert.throws(()=>jobSpec('https://not-run.example/',sa));
});

test('Portal recovery accepts only a zero-charge log from the verified current private revision',()=>{
 const scope={project:'business-lift-3c19c',service:'teyzaenhancedlistingsweep',revision:'teyzaenhancedlistingsweep-00001-abc',since:'2026-12-03T15:36:00Z'};
 const labels={project_id:scope.project,location:'us-central1',service_name:scope.service,revision_name:scope.revision};
 const entry={resource:{type:'cloud_run_revision',labels},timestamp:'2026-12-03T15:40:00Z',insertId:'zero-result',textPayload:'TEYZA_ENHANCED_LISTING_SWEEP 0 0 0\n'};
 assert.deepEqual(closedRuntimeLog([entry],scope),{timestamp:entry.timestamp,insertId:'zero-result'});
 assert(closedRuntimeLog([{...entry,textPayload:undefined,jsonPayload:{message:'TEYZA_ENHANCED_LISTING_SWEEP 0 0 0'}}],scope));
 for(const wrong of [{...entry,textPayload:'TEYZA_ENHANCED_LISTING_SWEEP 0 1 0'},{...entry,textPayload:'TEYZA_ENHANCED_LISTING_SWEEP 0 0 0 extra'},{...entry,timestamp:'2026-12-03T15:35:00Z'},{...entry,resource:{...entry.resource,labels:{...labels,revision_name:'other'}}},{...entry,resource:{...entry.resource,labels:{...labels,project_id:'other'}}},{...entry,resource:{...entry.resource,labels:{...labels,service_name:'other'}}}])assert.equal(closedRuntimeLog([wrong],scope),null);
 assert.equal(closedRuntimeLog([entry],{...scope,since:'invalid'}),null);
});
test('Runtime diagnostics categorize failures without reproducing raw log payloads',()=>{
 const marker='private-value-must-not-be-emitted';
 const issue=safeRuntimeIssue({textPayload:'Live worker payment configuration unavailable. '+marker,severity:'ERROR'});
 assert.equal(issue.category,'LIVE_SECRET_CONFIGURATION');
 assert(!JSON.stringify(issue).includes(marker));
 assert.equal(safeRuntimeIssue({jsonPayload:{message:'PERMISSION_DENIED'}}).category,'FIRESTORE_PERMISSION');
 assert.equal(safeRuntimeIssue({httpRequest:{status:403}}).httpStatus,403);
});
