'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ui=fs.readFileSync(path.join(__dirname,'admin-ad-navigation-ui-v5.js'),'utf8');
test('all nine provinces are browseable through the existing lookup, not a bypass',()=>{
 const block=ui.slice(ui.indexOf('const teyzaLocalityChoices='),ui.indexOf('function installTeyzaLocalityBrowse'));
 const choices=vm.runInNewContext(block+';teyzaLocalityChoices;');
 assert.equal(Object.keys(choices).length,9);
 assert.ok(choices['KwaZulu-Natal'].eThekwini.includes('KwaMashu'));
 assert.match(ui,/button\.click\(\)/);
 assert.match(ui,/or type any other locality/);
});
test('external advertising is explicitly selected and does not publish a verified profile',()=>{
 assert.match(ui,/Other advertiser \/ not listed on Teyza/);
 assert.match(ui,/chosen=external\(\)\?null:business\.value/);
 assert.match(ui,/profilePanel\.hidden=!b/);
 assert.match(ui,/external\(\)\?'View offer →':'View business →'/);
});
