import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PLAY,APP_STORE,ownerDestination,devicePlatform,sellingReturn,sellingAppLink} from './agent-owner-entry-127.mjs';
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

test('payment returns carry only a fixed outcome, never Paystack reference or registration token',()=>{
 assert.equal(sellingReturn('?selling=return&trxref=secret&reference=secret'),'return');
 assert.equal(sellingReturn('?selling=cancel'),'cancel');
 for(const [search,hash] of [['?selling=return&selling=cancel',''],['?selling=evil',''],['?selling=return','#'+ 'a'.repeat(43)]])assert.equal(sellingReturn(search,hash),null);
 assert.equal(sellingAppLink('return'),'teyza://open/agent-native-owner.html?selling=return');
 assert.equal(sellingAppLink('cancel'),'teyza://open/agent-native-owner.html?selling=cancel');
 assert.equal(sellingAppLink('https://evil.invalid'),null);
});
