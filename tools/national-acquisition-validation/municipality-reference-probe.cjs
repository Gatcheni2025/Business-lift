'use strict';
// Independent municipality-reference check. No current sub-place certification.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const G=require('../../services/teyza-mobile-v39/acquisition-geography');
const ITEM='82c7a6d178454ddcb4dc1ef6bf2a4303',BASE='https://services7.arcgis.com/oeoyTUJC8HEeYsRB/arcgis/rest/services/MDB_L_ocal_Municipalities_2026/FeatureServer/0';
const fixtures=[['BUF','Eastern Cape'],['MAN','Free State'],['JHB','Gauteng'],['ETH','KwaZulu-Natal'],['LIM354','Limpopo'],['MP326','Mpumalanga'],['NC091','Northern Cape'],['NW405','North West'],['CPT','Western Cape']];
async function get(url){const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{Accept:'application/json'}});const b=await r.json();if(!r.ok||b.error)throw Error('Reference provider HTTP '+r.status+' / ArcGIS '+(b.error?.code??'none'));return b;}
function validate(rows){
 assert(Array.isArray(rows)&&rows.length===213,'Expected complete 213 municipality rows');
 const map=new Map(),counts=Object.fromEntries(G.provinces.map(p=>[p,0]));
 for(const {attributes:a} of rows){
  const province=G.provinces.find(p=>p.toLowerCase()===String(a?.PROVINCE||'').trim().toLowerCase());
  assert(typeof a?.CAT_B==='string'&&a.CAT_B.length>0&&!map.has(a.CAT_B)&&typeof a.MUNICNAME==='string'&&a.MUNICNAME.trim()&&province,'Unexpected or duplicate municipality');
  assert.equal(G.provinceFor(a.CAT_B),province,'Municipality code province mismatch');map.set(a.CAT_B,province);counts[province]++;
 }
 assert(Object.values(counts).every(n=>n>0),'Province missing');for(const [code,province] of fixtures)assert.equal(map.get(code),province,'Representative municipality mismatch');
 return {municipalityCount:map.size,provinceCounts:counts,samplesPassed:fixtures.length};
}
async function main(){
 const item=await get('https://www.arcgis.com/sharing/rest/content/items/'+ITEM+'?f=json');
 assert.equal(item.id,ITEM);assert.equal(item.access,'public');assert(/local municipalities 2026/i.test(item.title));assert.equal(item.url.replace(/\/$/,'').replace(/\/FeatureServer$/i,'/FeatureServer/0'),BASE);
 const m=await get(BASE+'?f=json');assert.equal(m.serviceItemId,ITEM);assert(['CAT_B','MUNICNAME','PROVINCE'].every(k=>m.fields?.some(f=>f.name===k)));
 const q=new URL(BASE+'/query');q.search=new URLSearchParams({f:'json',where:'1=1',outFields:'CAT_B,MUNICNAME,PROVINCE',returnGeometry:'false',resultRecordCount:'300'}).toString();
 const r=await get(q);assert(!r.exceededTransferLimit,'Incomplete municipality result');
 const data=validate(r.features);
 const report={...data,source:BASE,item:ITEM,checkedAt:new Date().toISOString(),municipalityReferencePassed:true,nationalTownshipCertification:false,operationalPilotPolicy:'admin-reviewed-province-v1',note:'Attribute-code agreement only. No spatial containment, locality catalogue, reuse licence, or national certification. Every pilot business must be independently reviewed by full Admin.'};
 const file=process.argv[2]||'municipality-reference-audit.json';fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={validate,fixtures};
