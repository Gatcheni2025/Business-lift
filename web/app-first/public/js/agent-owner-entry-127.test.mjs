import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PLAY,APP_STORE,ownerDestination,devicePlatform} from './agent-owner-entry-127.mjs';
test('existing invite and setup links go only to the official store',()=>{
 const token='a'.repeat(43);
 for(const hash of ['#'+token,'#setup.'+token]){
  assert.equal(ownerDestination(hash,'android'),PLAY);
  assert.equal(ownerDestination(hash,'ios'),APP_STORE);
  assert.equal(ownerDestination(hash,'desktop'),'desktop');
 }
 assert.equal(ownerDestination('#javascript:alert(1)','android'),null);
 assert.equal(ownerDestination('#'+token+'?redirect=evil','android'),null);
 assert.equal(ownerDestination('','ios'),null);
});
test('detect mobile devices including iPad desktop mode',()=>{
 assert.equal(devicePlatform({userAgent:'Android'}),'android');
 assert.equal(devicePlatform({userAgent:'iPhone'}),'ios');
 assert.equal(devicePlatform({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}),'ios');
 assert.equal(devicePlatform({userAgent:'Windows'}),'desktop');
});
