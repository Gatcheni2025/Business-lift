'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../../..');
const ui=fs.readFileSync(path.join(__dirname,'admin-ad-navigation-ui-v3.js'),'utf8');
const owner=fs.readFileSync(path.join(root,'web/app-first/public/js/business-growth-v3.mjs'),'utf8');
const dart=fs.readFileSync(path.join(root,'apps/teyza_shopper/lib/local_sponsored_discovery.dart'),'utf8');
const sql=fs.readFileSync(path.join(__dirname,'016_ad_templates.sql'),'utf8');
const palette=source=>JSON.parse(source.match(/const teyzaAdTemplates=(\[\[.*?\]\]);/)[1]);
test('six category palettes shared by both builders and the app, with legacy fallback',()=>{
 const t=palette(ui);assert.deepEqual(t,palette(owner));assert.equal(t.length,6);assert.equal(new Set(t.map(x=>x[0])).size,6);
 for(const row of t){assert.match(sql,new RegExp("'"+row[0]+"'"));assert.match(dart,new RegExp("'"+row[0]+"'"));for(const c of row.slice(3,8))assert.ok(dart.includes('0xFF'+c.slice(1).toUpperCase()));}
 assert.match(dart,/teyzaAdTemplates\['classic_teyza'\]/);
});
test('Admin publish is explicit and form validation remains visible',()=>{
 assert.match(ui,/Save & publish/);assert.match(ui,/payload\.publish=true/);assert.match(ui,/form\.noValidate=true/);
 assert.match(ui,/Authorization reference \(optional\)/);assert.match(ui,/phase\+' failed/);
 assert.match(ui,/templateKey:templateChooser\.value/);
 assert.match(owner,/templateKey:selectedAdTemplate/);assert.match(owner,/selectedAdTemplate!==teyzaAdStyle\(x\.templateKey\)\[0\]/);
});
