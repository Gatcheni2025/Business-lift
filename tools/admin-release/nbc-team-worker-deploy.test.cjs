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
