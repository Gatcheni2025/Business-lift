'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const W=require('./nbc-team-worker-deploy.cjs'),project='business-lift-3c19c',parent='projects/'+project+'/locations/us-central1';
const env={FIREBASE_CONFIG:JSON.stringify({projectId:project}),TEYZA_WHATSAPP_PHONE_NUMBER_ID:'1234567890',TEYZA_WHATSAPP_API_VERSION:'v26.0'};
const reference={state:'ACTIVE',serviceConfig:{serviceAccountEmail:W.SA,environmentVariables:env,secretEnvironmentVariables:[{key:'TEYZA_WHATSAPP_ACCESS_TOKEN',secret:'TEYZA_WHATSAPP_ACCESS_TOKEN',version:'3',projectId:project}]},eventTrigger:{triggerRegion:'nam5',serviceAccountEmail:W.SA,eventFilters:[{attribute:'database',value:'(default)'},{attribute:'namespace',value:'(default)'},{attribute:'document',value:'old/{id}',operator:'match-path-pattern'}]}};
const refs=Object.fromEntries(['teyzaSellerMessageNotification','teyzaWhatsAppHumanReply','teyzaPublicationRepair','teyzaWhatsAppWebhook'].map(n=>[n,reference]));
const storage={bucket:'synthetic',object:'source.zip'};
test('New-worker scope permits five exact functions, denies existing or unrelated functions',()=>{
 assert.equal(W.NEW_NAMES.length,5);for(const n of W.NEW_NAMES){const s=W.buildSpec(n,storage,refs);assert.equal(s.name,parent+'/functions/'+n);assert.equal(s.buildConfig.entryPoint,n);assert.equal(s.serviceConfig.serviceAccountEmail,W.SA);assert.equal(s.serviceConfig.secretEnvironmentVariables?.length||0,n==='teyzaNbcWhatsAppReply'?1:0);if(n==='teyzaNbcWorkSweep'){assert(!s.eventTrigger);assert.equal(s.serviceConfig.maxInstanceRequestConcurrency,1);}else{assert.equal(s.eventTrigger.retryPolicy,'RETRY_POLICY_RETRY');assert.equal(s.eventTrigger.eventFilters.find(f=>f.attribute==='document').operator,'match-path-pattern');}}
 for(const n of ['teyzaMobile','teyzaWhatsAppWebhook','teyzaBusinessEmail'])assert.throws(()=>W.buildSpec(n,storage,refs));
});
test('Reject unexpected triggers, runtime identity, secret bindings, and changed configuration',()=>{
 const n='teyzaNbcWhatsAppReply',s=W.buildSpec(n,storage,refs),a={...s,state:'ACTIVE',serviceConfig:{...s.serviceConfig,service:parent+'/services/'+n.toLowerCase()},eventTrigger:{...s.eventTrigger,trigger:'synthetic'}};
 assert(W.verifySpec(a,s));assert.throws(()=>W.verifySpec({...a,serviceConfig:{...a.serviceConfig,serviceAccountEmail:'wrong'}},s));assert.throws(()=>W.verifySpec({...a,eventTrigger:{...a.eventTrigger,eventType:'wrong'}},s));
 assert.throws(()=>W.exactEvent({...reference,eventTrigger:{...reference.eventTrigger,eventFilters:[{attribute:'database',value:'wrong'}]}},'x/{id}','wrong'));
 assert.throws(()=>W.buildSpec(n,storage,{...refs,teyzaWhatsAppHumanReply:{...reference,serviceConfig:{...reference.serviceConfig,secretEnvironmentVariables:[]}}}));
});
test('Inventory protects every existing function and only allows explicitly created active NBC workers',()=>{
 const old=[{name:parent+'/functions/teyzaMobile',state:'ACTIVE',updatedAt:'old'}],n=W.NEW_NAMES[0],newRow={name:parent+'/functions/'+n,state:'ACTIVE',updatedAt:'new'};
 assert(W.compareInventory(old,old));assert(W.compareInventory(old,[...old,newRow],[n]));assert(!W.compareInventory(old,[...old,newRow]));assert(!W.compareInventory(old,[{...old[0],updatedAt:'changed'},newRow],[n]));assert(!W.compareInventory(old,[...old,{...newRow,state:'FAILED'}],[n]));
});
test('IAM database check matches successful project-level diagnostic and scheduler uses private OIDC target',()=>{
 const t=W.firestorePolicyTuple('datastore.entities.get');assert.equal(t.fullResourceName,'//cloudresourcemanager.googleapis.com/projects/'+project);assert.equal(t.conditionContext.resource.name,'projects/'+project+'/databases/(default)');assert.throws(()=>W.firestorePolicyTuple('unrelated'));
 const s=W.schedulerSpec('https://teyzanbcworksweep-example-uc.a.run.app');assert.equal(s.schedule,'* * * * *');assert.equal(s.httpTarget.oidcToken.serviceAccountEmail,W.SA);assert(W.verifyJob({...s,state:'ENABLED'},s));assert(!W.verifyJob({...s,state:'PAUSED'},s));assert.throws(()=>W.schedulerSpec('https://example.com'));assert.throws(()=>W.assertPlan({}));
});
test('Operating gates and the four existing inactive reservations must remain unchanged',()=>{
 const a=[null,{enabled:false,entries:Array.from({length:4},()=>({active:false}))},null,null];assert(W.sameClosedControls(a,a));assert(!W.sameClosedControls(a,[{enforce:true},...a.slice(1)]));assert(!W.sameClosedControls([null,{enabled:false,entries:[{active:true}]},null,null],[null,{enabled:false,entries:[{active:true}]},null,null]));
});

test('Recovery requires the exact successful first worker checkpoint and refuses ambiguous or additional operations',()=>{
 const snapshots={teyzaMobile:{revision:'synthetic'}},j={project,applicationCommit:'0dd13d6c81ea4e944f583960381aed713a129b3d',workerArchiveSha256:'10bcfed92f867e1017eb3e8c6f3d8a6d3f824a07b8a775981664a05e53b762db',mode:'--deploy-workers',status:'STOPPED_RECONCILIATION_REQUIRED',activation:false,scheduler:null,allControlsClosed:true,existingFunctionsPreserved:true,hostingAndRulesPreserved:true,targets:W.NEW_NAMES,oldFunctionSnapshots:snapshots,steps:[{name:W.NEW_NAMES[0],status:'CREATE_STARTED'},{name:W.NEW_NAMES[0],status:'OPERATION_STARTED',operation:parent+'/operations/synthetic'},{name:W.NEW_NAMES[0],status:'CREATED_AND_SOURCE_VERIFIED',revision:'teyzanbcprospectwork-00001-abc',source:{bucket:'synthetic',object:'source.zip',generation:'123'},sourceSha256:'10bcfed92f867e1017eb3e8c6f3d8a6d3f824a07b8a775981664a05e53b762db',trigger:'synthetic'}]};
 const plan={existingFunctionSnapshots:snapshots};
 assert.equal(W.recoveryCheckpoint(j,plan).name,W.NEW_NAMES[0]);
 for(const bad of [{...j,activation:true},{...j,steps:j.steps.slice(0,2)},{...j,steps:[...j.steps,{name:W.NEW_NAMES[1],status:'CREATE_STARTED'}]},{...j,steps:j.steps.map((x,i)=>i===2?{...x,sourceSha256:'bad'}:x)}])assert.throws(()=>W.recoveryCheckpoint(bad,plan));
 assert.throws(()=>W.recoveryCheckpoint(j,{existingFunctionSnapshots:{}}));
});
test('Recovery fingerprint ignores output-only state messages but detects actual configuration, source and revision changes',()=>{
 const n=W.NEW_NAMES[0],s=W.buildSpec(n,storage,refs),a={...s,state:'ACTIVE',serviceConfig:{...s.serviceConfig,service:parent+'/services/'+n.toLowerCase(),revision:'teyzanbcprospectwork-00001-abc'},buildConfig:{...s.buildConfig,sourceProvenance:{resolvedStorageSource:{bucket:'synthetic',object:'source.zip',generation:'123'}}},eventTrigger:{...s.eventTrigger,trigger:'synthetic'}};
 const h=W.stableWorkerFingerprint(a);
 assert.equal(W.stableWorkerFingerprint({...a,stateMessages:[{message:'settling'}],updateTime:'new'}),h);
 assert.notEqual(W.stableWorkerFingerprint({...a,serviceConfig:{...a.serviceConfig,timeoutSeconds:61}}),h);
 assert.notEqual(W.stableWorkerFingerprint({...a,serviceConfig:{...a.serviceConfig,revision:'teyzanbcprospectwork-00002-def'}}),h);
 assert.notEqual(W.stableWorkerFingerprint({...a,buildConfig:{...a.buildConfig,sourceProvenance:{resolvedStorageSource:{bucket:'synthetic',object:'source.zip',generation:'456'}}}}),h);
 assert.equal(W.safeFailure(new Error('Verified new worker changed: test')).message,'Verified new worker changed: test');
 assert.equal(W.safeFailure(new Error('https://example.com/private')).message,'API or local verification failed');
});

test('Equivalent Eventarc filter permutations are accepted; changed filter semantics are not',()=>{
 const n=W.NEW_NAMES[0],s=W.buildSpec(n,storage,refs),a={...s,state:'ACTIVE',serviceConfig:{...s.serviceConfig,service:parent+'/services/'+n.toLowerCase(),revision:'teyzanbcprospectwork-00001-abc'},buildConfig:{...s.buildConfig,sourceProvenance:{resolvedStorageSource:{bucket:'synthetic',object:'source.zip',generation:'123'}}},eventTrigger:{...s.eventTrigger,trigger:'synthetic'}};
 const reversed={...a,eventTrigger:{...a.eventTrigger,eventFilters:[...a.eventTrigger.eventFilters].reverse()}};
 assert(W.verifySpec(reversed,s));
 assert.equal(W.stableWorkerFingerprint(a),W.stableWorkerFingerprint(reversed));
 const order=W.compareWorkerSnapshots(W.workerSnapshot(a),W.workerSnapshot(reversed));
 assert.equal(order.pass,true);assert.equal(order.orderOnly,true);assert.deepEqual(order.rawChanges,['config.eventTrigger.eventFilters']);
 for(const changedFilters of [a.eventTrigger.eventFilters.slice(1),[...a.eventTrigger.eventFilters,a.eventTrigger.eventFilters[0]],a.eventTrigger.eventFilters.map((f,i)=>i===0?{...f,value:'other'}:f),a.eventTrigger.eventFilters.map((f,i)=>i===0?{...f,operator:'match-path-pattern'}:f)]){
  const changed={...a,eventTrigger:{...a.eventTrigger,eventFilters:changedFilters}};
  assert.equal(W.compareWorkerSnapshots(W.workerSnapshot(a),W.workerSnapshot(changed)).pass,false);
  assert.throws(()=>W.verifySpec(changed,s));
 }
 const changedSecret={...a,serviceConfig:{...a.serviceConfig,environmentVariables:{SECRET_KEY:'synthetic-private-value'}}};
 const diagnostic=W.compareWorkerSnapshots(W.workerSnapshot(a),W.workerSnapshot(changedSecret));
 assert.equal(diagnostic.pass,false);assert.deepEqual(diagnostic.changes,['config.service.environmentVariables']);assert(!JSON.stringify(diagnostic).includes('SECRET_KEY'));assert(!JSON.stringify(diagnostic).includes('synthetic-private-value'));
 const changedConfig={...a,serviceConfig:{...a.serviceConfig,timeoutSeconds:61}};
 assert.deepEqual(W.compareWorkerSnapshots(W.workerSnapshot(a),W.workerSnapshot(changedConfig)).changes,['config.service.timeoutSeconds']);
 assert.equal(W.compareWorkerSnapshots(W.workerSnapshot(a),W.workerSnapshot({...a,serviceConfig:{...a.serviceConfig,revision:'different'}})).pass,false);
});
