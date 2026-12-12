'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {invitationRoutes,activateAndroid,APK}=require('./referral-entry.js');
const code='a'.repeat(32);
test('Android uses exact package and direct official APK fallback',()=>{
 const r=invitationRoutes('?code='+code,'Android');
 assert.match(r.open,/^intent:\/\/open\/referral\?code=[a-f0-9]{32}#Intent;scheme=teyza;package=com\.asiyedriver\.asiye;/);
 assert.equal(r.download,APK);
 assert.equal(APK,'https://teyza.co.za/app/teyza.apk');
 assert.ok(r.open.includes(encodeURIComponent(APK)));
 assert.ok(!r.open.includes('play.google.com'));
});
test('iPhone opens app scheme and uses official App Store, never APK',()=>{
 const r=invitationRoutes('?code='+code,'iPhone');
 assert.equal(r.open,'teyza://open/referral?code='+code);
 assert.equal(r.download,'https://apps.apple.com/za/app/id6827037733');
 assert.equal(r.android,false);
});
test('Invalid or duplicate parameters cannot change redirect target',()=>{
 for(const search of ['?code=bad','?code='+code+'&url=https://example.com','?code='+code+'&code='+code,'?code='+code+'#bad'])assert.equal(invitationRoutes(search,'Android'),null);
});
test('Android fallback is cancelled when installed app opens; otherwise goes directly to APK',()=>{
 const routes=invitationRoutes('?code='+code,'Android');
 const auto=routes.open.replace(/;S\.browser_fallback_url=[^;]+;end$/,';end');
 let callback,hidden=false;const handlers={},calls=[];
 activateAndroid(routes,{navigate:u=>calls.push(u),delay:f=>{callback=f;return 1;},cancel:()=>{},listen:(e,f)=>handlers[e]=f,hidden:()=>hidden});
 assert.deepEqual(calls,[auto]);hidden=true;handlers.visibilitychange();callback();
 assert.deepEqual(calls,[auto]);
 hidden=false;calls.length=0;
 activateAndroid(routes,{navigate:u=>calls.push(u),delay:f=>{callback=f;return 1;},cancel:()=>{},listen:(e,f)=>handlers[e]=f,hidden:()=>hidden});
 callback();assert.deepEqual(calls,[auto,APK]);
});
