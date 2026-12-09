'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const ui=fs.readFileSync(path.join(__dirname,'admin-public-review-ui-gps-v2.js'),'utf8');
const web=fs.readFileSync(path.join(root,'web/app-first/public/js/registration-real-evidence-gps-v2.mjs'),'utf8');
const vm=require('node:vm');
test('saved signup GPS must be on site, consented and precise; no current Admin location',()=>{
 const expression=ui.match(/const gps=(.*?);/)[1];
 const gps=location=>vm.runInNewContext(expression,{d:{location}});
 const loc={locationSource:'gps',onSiteDeclared:true,locationPublicationConsent:true,latitude:-29.7,longitude:31.0,accuracyM:25,capturedAt:1760000000000};
 assert.equal(gps(loc),true);
 for(const changed of [{onSiteDeclared:false},{locationPublicationConsent:false},{locationSource:'manual'},{accuracyM:101},{latitude:null},{longitude:0},{capturedAt:null}])assert.equal(gps({...loc,...changed}),false);
 assert.match(ui,/decision:'location_lookup'/);assert.match(ui,/decision:'location_resolve'/);
 assert.match(ui,/lookup\.candidates\.some\(x=>x\.suggested\)/);
 assert.doesNotMatch(ui,/navigator\.geolocation/);
});
test('GPS-first registration preserves captured location on directory failure and blocks unsaved address edits',()=>{
 assert.match(web,/Use my current business location/);assert.match(web,/Save captured business location/);
 assert.match(web,/I cannot capture my location at the premises/);
 assert.match(web,/signature\(\)!==savedSignature/);assert.match(web,/enableHighAccuracy:true,maximumAge:0,timeout:20000/);
 assert.match(web,/this same location for your map listing and nearby advertising/);
});
