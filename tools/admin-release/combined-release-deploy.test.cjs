'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {signedEvidence,sourcePatch,verifySnapshot}=require('./combined-release-deploy.cjs');
const base={revision:'old',source:{bucket:'test',object:'old.zip',generation:'1'},updatedAt:'oldtime',hosting:'old-host',config:'config',rules:{name:'rules',sha256:'hash'},controls:'closed',health:'ok',otherFunctions:'unchanged'};
test('preserve all protected fields during scoped source and Admin deployment',()=>{
 const next={...base,revision:'new',source:{...base.source,generation:'2'},updatedAt:'newtime'};
 assert.doesNotThrow(()=>verifySnapshot(base,next,{sourceChanged:true}));
 assert.doesNotThrow(()=>verifySnapshot(next,{...next,hosting:'new-host'},{hostingChanged:true}));
 for(const k of ['config','controls','health','otherFunctions','rules'])assert.throws(()=>verifySnapshot(base,{...next,[k]:'changed'},{sourceChanged:true}));
 assert.throws(()=>verifySnapshot(base,{...next,hosting:'other'},{sourceChanged:true}));
 assert.throws(()=>verifySnapshot(base,base,{sourceChanged:true}));
});
test('source patch cannot modify runtime, secrets or unrelated functions',()=>{
 const storage={bucket:'test-bucket',object:'source.zip'};
 assert.deepEqual(sourcePatch(storage),{name:'projects/business-lift-3c19c/locations/us-central1/functions/teyzaMobile',buildConfig:{source:{storageSource:storage}}});
 assert.throws(()=>sourcePatch({bucket:'https://bad',object:'source.zip'}));
});
test('require exact successful signed QA run and all nonexpired artifacts',()=>{
 const run={id:47079411428,head_sha:'6304202cd91a667452b2df2067b38d9627ae17c0',event:'workflow_dispatch',status:'completed',conclusion:'success',path:'.github/workflows/teyza-mobile-release.yml'};
 const artifacts=[['teyza-android-apk-qa-signed',15706831674],['teyza-android-aab-qa-signed',15705049716],['teyza-ios-release-qa-signed',15706451987]].map(([name,id])=>({name,id,expired:false,size_in_bytes:100}));
 assert.doesNotThrow(()=>signedEvidence(run,artifacts));
 assert.throws(()=>signedEvidence({...run,conclusion:'failure'},artifacts));
 assert.throws(()=>signedEvidence({...run,head_sha:'other'},artifacts));
 assert.throws(()=>signedEvidence(run,artifacts.slice(1)));
 assert.throws(()=>signedEvidence(run,[{...artifacts[0],expired:true},...artifacts.slice(1)]));
});
