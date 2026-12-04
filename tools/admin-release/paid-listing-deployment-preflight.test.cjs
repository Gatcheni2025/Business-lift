'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {diff}=require('./paid-listing-deployment-preflight.cjs');
test('Release audit reports added, removed and changed archive members without suppressing packaging drift',()=>{
 const old=new Map([['index.js','a'],['package.json','p'],['old.js','b'],['same.js','s']]);
 const next=new Map([['index.js','c'],['package.json','q'],['new.js','d'],['same.js','s']]);
 assert.deepEqual(diff(old,next),{added:['new.js'],removed:['old.js'],changed:['index.js','package.json']});
 assert.deepEqual(diff(next,next),{added:[],removed:[],changed:[]});
});
