'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),D=require('./nbc-connected-directory-deploy.cjs'),P=require('./nbc-connected-directory-preflight.cjs');
test('Two scoped release stages require separate exact confirmations; workers precede mobile',()=>{
 assert.deepEqual(D.ORDER,['teyzaNbcProspectWork','teyzaNbcSupportWork','teyzaNbcInterestWork','teyzaNbcWorkSweep','teyzaMobile']);
 for(const args of [['--check','folder'],['--check-hosting','folder'],['--deploy-backend','folder','--confirm-five-source-updates-only'],['--publish-admin','folder','--confirm-four-admin-files-only']])assert.equal(D.parseArgs(args).mode,args[0]);
 for(const args of [['--deploy-backend','folder'],['--publish-admin','folder','--confirm-five-source-updates-only'],['--check','folder','extra'],['--deploy','folder']])assert.throws(()=>D.parseArgs(args));
});
test('Source-only patch cannot modify webhook, reply worker or configuration',()=>{
 const s={bucket:'valid-bucket',object:'archive.zip'};
 for(const n of D.ORDER)assert.deepEqual(D.approvedPatch(n,s),{name:'projects/business-lift-3c19c/locations/us-central1/functions/'+n,buildConfig:{source:{storageSource:s}}});
 for(const n of ['teyzaWhatsAppWebhook','teyzaNbcWhatsAppReply','other'])assert.throws(()=>D.approvedPatch(n,s));
});
const row=(n,updatedAt='old')=>({name:'projects/business-lift-3c19c/locations/us-central1/functions/'+n,state:'ACTIVE',updatedAt});
test('Inventory preserves every existing unrelated function and forbids creation or deletion',()=>{
 const old=[...D.ORDER,'teyzaWhatsAppWebhook','teyzaNbcWhatsAppReply','other'].map(n=>row(n));
 const n=D.ORDER[0],updated={[n]:{updatedAt:'new'}},live=old.map(x=>x.name===row(n).name?row(n,'new'):x);
 assert(D.inventoryMatches(old,live,updated));assert(!D.inventoryMatches(old,[...live,row('extra')],updated));assert(!D.inventoryMatches(old,live.slice(1),updated));assert(!D.inventoryMatches(old,live.map(x=>x.name===row('other').name?row('other','new'):x),updated));assert(!D.inventoryMatches(old,old,{other:{updatedAt:'old'}}));
});
test('New revision needs exact archive and unchanged configuration, runtime and IAM',()=>{
 const n=D.ORDER[0],old={name:n,revision:'old',source:{bucket:'b',object:'o',generation:'1'},configSha256:'a',runtimeSha256:'b',policySha256:'c',invokerIamDisabled:false,updatedAt:'old'},pkg=D.PKGS.routing.sha256;
 const next={...old,revision:'new',source:{...old.source,generation:'2'},updatedAt:'new',archiveSha256:pkg};
 assert.doesNotThrow(()=>D.verifyUpdated(n,old,next,pkg));
 for(const v of [{revision:'old'},{source:old.source},{archiveSha256:'other'},{policySha256:'other'},{runtimeSha256:'other'},{configSha256:'other'},{invokerIamDisabled:true}])assert.throws(()=>D.verifyUpdated(n,old,{...next,...v},pkg));
});
test('Hosting preserves exact four assets and other 166 file hashes and config',()=>{
 const old=new Map([...P.ASSETS.map(p=>[p,'old']),...Array.from({length:166},(_,i)=>['/unrelated'+i,'keep'])]),managed=new Map(P.ASSETS.map(p=>[p,{hash:'new'+p}])),after=new Map(old);
 for(const [p,v] of managed)after.set(p,v.hash);
 assert.doesNotThrow(()=>D.verifyOverlay(old,after,managed,{rewrites:[]},{rewrites:[]}));
 assert.throws(()=>D.verifyOverlay(old,new Map([...after,['/unrelated0','bad']]),managed,{},{}));
 assert.throws(()=>D.verifyOverlay(old,after,managed,{rewrites:[]},{rewrites:[{}]}));
});
test('Hosting cannot start from partial backend journal or mismatched plan',()=>{
 assert.throws(()=>D.validateBackendJournal({status:'BACKEND_STOPPED_RECONCILIATION_REQUIRED'},{},'hash'));
 assert.throws(()=>D.validateBackendJournal({status:'FIVE_BACKEND_SOURCE_UPDATES_VERIFIED',planSha256:'different'},{},'hash'));
 assert.throws(()=>D.validatePlan({status:'CONNECTED_DIRECTORY_READ_ONLY_PREFLIGHT_VERIFIED',applicationCommit:'wrong'}));
});
