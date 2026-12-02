'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('./nbc-team-deployment-preview.cjs');
test('Preview permits exactly seven function targets and four existing Hosting assets',()=>{
 assert.equal(P.WORKERS.length,5);assert.equal(P.ASSETS.length,4);assert.equal(Object.keys(P.WORKER_DOCUMENTS).length,4);
 assert.throws(()=>P.wrapper(['teyzaBusinessEmail']));assert.throws(()=>P.wrapper(['teyzaNbcWorkSweep','teyzaNbcWorkSweep']));
 const wrapped=P.wrapper(['teyzaWhatsAppWebhook',...P.WORKERS]).toString();
 for(const n of ['teyzaWhatsAppWebhook',...P.WORKERS])assert(wrapped.includes(n));
 assert(!wrapped.includes('teyzaMobile'));assert(!wrapped.includes('teyzaBusinessEmail'));
});
test('Package variants only change entrypoint and add the explicit six-export wrapper',()=>{
 const original=new Map([['package.json',Buffer.from(JSON.stringify({main:'index.js',engines:{node:'22'}}))],['index.js',Buffer.from('source')],['index.admin-only.js',Buffer.from('existing')],['package-lock.json',Buffer.from('lock')]]);
 const m=P.archiveFiles(original,'mobile'),w=P.archiveFiles(original,'workers');
 assert.equal(m.size,original.size);assert.equal(w.size,original.size+1);assert.equal(JSON.parse(m.get('package.json')).main,'index.admin-only.js');assert.equal(JSON.parse(w.get('package.json')).main,'index.nbc-team-only.js');assert.equal(JSON.parse(original.get('package.json')).main,'index.js');assert.deepEqual(w.get('index.js'),original.get('index.js'));assert.throws(()=>P.archiveFiles(original,'other'));
});
test('Reject unsafe source archive paths and require closed operating gates',()=>{
 for(const p of ['../x','/etc/passwd','x/../a','.env','x/.env.production','node_modules/x','secret.pem','x//a'])assert(!P.sourcePath(p),p);
 assert(P.sourcePath('catalogue-images/example.png'));assert(P.controlledData(null,{enabled:false},null,null));assert(!P.controlledData({enforce:true},null,null,null));assert(!P.controlledData({operationalTeam:{enabled:true}},null,null,null));assert(!P.controlledData(null,null,null,{introduction:{enabled:true}}));
});
test('IAM checks examine runtime and trigger principals, not the operator; fail unknown or denied',()=>{
 const sa='reference@example.iam.gserviceaccount.com',secret='//secretmanager.googleapis.com/projects/example/secrets/TEYZA_WHATSAPP_ACCESS_TOKEN';
 const a=P.iamChecks({routingRuntime:sa,sweepRuntime:sa,replyRuntime:sa,webhookRuntime:sa,routingTrigger:sa,replyTrigger:sa},secret);
 assert(a.every(v=>v.principal===sa));assert(a.some(v=>v.permission==='firebaseauth.users.get'));assert(a.some(v=>v.permission==='eventarc.events.receiveEvent'));assert(a.some(v=>v.permission==='secretmanager.versions.access'&&v.fullResourceName===secret));assert(P.successState('CAN_ACCESS'));assert(!P.successState('UNKNOWN_INFO'));assert(!P.successState('CANNOT_ACCESS'));assert(!P.evidenceOk({},{}));assert.throws(()=>P.iamChecks({},secret));
});
