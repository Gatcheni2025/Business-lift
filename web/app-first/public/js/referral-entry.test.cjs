'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {invitationRoutes}=require('./referral-entry.js');
const code='a'.repeat(32);
test('Android opens existing package and falls back to Google Play with same invitation',()=>{
 const r=invitationRoutes('?code='+code,'Android');
 assert.match(r.open,/^intent:\/\/open\/referral\?code=[a-f0-9]{32}#Intent;scheme=teyza;package=com\.asiyedriver\.asiye;/);
 const play=new URL(r.download);
 assert.equal(play.origin,'https://play.google.com');
 assert.equal(play.searchParams.get('id'),'com.asiyedriver.asiye');
 assert.equal(play.searchParams.get('referrer'),'teyza_invite='+code);
 assert.ok(r.open.includes(encodeURIComponent(r.download)));
});
test('iPhone opens scheme and offers existing App Store listing',()=>{
 const r=invitationRoutes('?code='+code,'iPhone');
 assert.equal(r.open,'teyza://open/referral?code='+code);
 assert.equal(r.download,'https://apps.apple.com/za/app/id6827037733');
});
test('Invalid or duplicate inputs cannot change redirect target',()=>{
 for(const search of ['?code=bad','?code='+code+'&url=https://example.com','?code='+code+'&code='+code,'?code='+code+'#bad'])assert.equal(invitationRoutes(search,'Android'),null);
});
