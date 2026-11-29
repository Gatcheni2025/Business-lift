'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {publicRelease}=require('./app-release');
const now=1795953600000;
const released={publicAvailable:true,market:'ZA',publishedAt:now-1,build:62,version:'1.0.52',notes:'Easier shopping',url:'https://untrusted.test',privateField:'never expose'};
test('Only explicitly published platform-specific app store releases are disclosed',()=>{
 const data={android:released,ios:{...released,publicAvailable:false}};
 assert.deepEqual(publicRelease(data,'android',now),{available:true,platform:'android',build:62,version:'1.0.52',notes:'Easier shopping'});
 assert.deepEqual(publicRelease(data,'ios',now),{available:false});
 assert.deepEqual(publicRelease(data,'web',now),{available:false});
 assert.deepEqual(publicRelease(null,'android',now),{available:false});
});
test('Unknown, future, malformed and non-public releases fail closed',()=>{
 for(const patch of [{publicAvailable:false},{publicAvailable:'true'},{market:'US'},{publishedAt:now+1},{publishedAt:0},{build:0},{build:'62'},{build:2.5},{build:2147483648},{version:'latest'},{version:'1.2.3+62'}])
  assert.deepEqual(publicRelease({android:{...released,...patch}},'android',now),{available:false});
 assert.equal(publicRelease({ios:{...released,notes:'x'.repeat(500)}},'ios',now).notes.length,240);
});
