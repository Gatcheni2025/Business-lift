'use strict';
// Read-only public geography audit. No prospect, account, contact or Firebase data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const G=require('../../services/teyza-mobile-v39/acquisition-geography');
const base='https://dpmegis.dpme.gov.za/arcgis/rest/services/Hosted/P_Dm_M_Lm_Sp_W_Bound/FeatureServer';
const samples=[
 ['Eastern Cape','BUF',['Mdantsane']],
 ['Free State','MAN',['Botshabelo']],
 ['Gauteng','JHB',['Orlando','Soweto']],
 ['KwaZulu-Natal','ETH',['Umlazi','KwaMashu']],
 ['Limpopo','LIM354',['Seshego']],
 ['Mpumalanga','MP326',['Kanyamazane','Ka Nyamazane']],
 ['Northern Cape','NC091',['Galeshewe']],
 ['North West','NW405',['Ikageng']],
 ['Western Cape','CPT',['Khayelitsha','Site C']]
];
const output=process.argv[2]||path.join(__dirname,'geography-audit.json');
let requests=0;
const providerFailures=[];
async function publicGet(url,options={}){
 const u=new URL(url);assert.equal(u.origin,'https://dpmegis.dpme.gov.za');
 assert(u.pathname.startsWith(new URL(base).pathname+'/'));assert.equal(options.method||'GET','GET');
 requests++;
 // Capture structured public provider diagnostics without storing raw bodies,
 // arbitrary URL parameters, contact records, or authentication material.
 let response;
 const endpoint=u.pathname.slice(new URL(base).pathname.length);
 try{response=await fetch(u,{method:'GET',redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'application/json'}});}
 catch(e){providerFailures.push({endpoint,kind:'transport',errorName:String(e?.name||'Error').slice(0,60)});throw e;}
 try{
  const body=await response.clone().json();
  if(body?.error||!response.ok){
   const code=body?.error?.code;
   providerFailures.push({endpoint,kind:body?.error?'arcgis':'http',httpStatus:response.status,arcgisCode:Number.isSafeInteger(code)?code:null});
  }
 }catch(_){providerFailures.push({endpoint,kind:'non_json',httpStatus:response.status});}
 return response;
}
const geo=G.createGeography({fetcher:publicGet});
const cleanError=e=>String(e?.message||e).slice(0,300);
async function metadata(layer,fields){
 const start=performance.now();
 try{
  const response=await publicGet(base+'/'+layer+'?f=json');assert(response.ok,'HTTP '+response.status);
  const data=await response.json();assert(!data.error,'ArcGIS metadata error');
  assert(Array.isArray(data.fields),'Missing field metadata');
  const found=data.fields.map(f=>f.name);assert(fields.every(f=>found.includes(f)),'Required layer field missing: '+fields.filter(f=>!found.includes(f)).join(', '));
  const count=await publicGet(base+'/'+layer+'/query?where=1%3D1&returnCountOnly=true&f=json');assert(count.ok,'Count request failed');
  const c=await count.json();assert(Number.isSafeInteger(c.count)&&c.count>0,'Invalid source feature count');
  return {ok:true,name:data.name,fields,featureCount:c.count,elapsedMs:Math.round(performance.now()-start)};
 }catch(e){return {ok:false,error:cleanError(e),elapsedMs:Math.round(performance.now()-start)};}
}
async function sample([province,expectedMunicipalityCode,terms]){
 const start=performance.now(),attempts=[];
 for(const term of terms){
  try{
   const r=await geo.search(province,term);
   assert(r.localities.every(x=>x.province===province),'Cross-province locality returned');
   const matches=r.localities.filter(x=>x.municipalityCode===expectedMunicipalityCode);
   attempts.push({term,returned:r.localities.length,matches:matches.length,more:r.more});
   for(const m of matches.slice(0,2)){
    try{
     const exact=await geo.resolve(m.localityId);
     assert.deepEqual(exact,m);
     return {province,expectedMunicipalityCode,ok:true,term,reference:exact,attempts,elapsedMs:Math.round(performance.now()-start)};
    }catch(e){attempts.push({term,localityId:m.localityId,error:cleanError(e)});}
   }
  }catch(e){attempts.push({term,error:cleanError(e)});}
 }
 // Diagnose source rows which the locality join omitted. Public fields only;
 // no coordinates, business data, or automatic boundary guessing.
 const rawDiagnostics=[];
 for(const term of terms){
  try{
   const u=new URL(base+'/0/query');u.search=new URLSearchParams({where:"UPPER(sub_place_name) LIKE '"+term.toUpperCase().replaceAll("'","''")+"%'",outFields:'munic_code,sub_place_code,sub_place_name',returnGeometry:'false',f:'json',resultRecordCount:'50',orderByFields:'objectid ASC'});
   const r=await publicGet(u.href);assert(r.ok);const data=await r.json();assert(!data.error&&Array.isArray(data.features));
   rawDiagnostics.push({term,rows:data.features.map(x=>x.attributes),more:data.exceededTransferLimit===true});
  }catch(e){rawDiagnostics.push({term,error:cleanError(e)});}
 }
 return {province,expectedMunicipalityCode,ok:false,attempts,rawDiagnostics,elapsedMs:Math.round(performance.now()-start)};
}

 // Candidate diagnostic only: this different DPME MapServer publishes a
 // historical Stats SA sub-place schema. Never use it as an automatic fallback
 // or as evidence of current boundary certification.
 async function probeCandidate(){
  const source='https://dpmegis.dpme.gov.za/arcgis/rest/services/Adminboundaries/MapServer/8';
  const fields=['OBJECTID_1','SP_CODE','SP_NAME','MN_MDB_C_2','PR_NAME_20'];
  const report={source,declaredVintage:'Stats SA 2016 (service label only)',certified:false,metadata:null,samples:[]};
  async function get(suffix,params){
   const url=new URL(source+suffix);
   url.search=new URLSearchParams({f:'json',...params});
   const response=await fetch(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'application/json'}});
   const data=await response.json();
   if(!response.ok||data.error)throw Error('HTTP '+response.status+'; ArcGIS '+(Number.isSafeInteger(data.error?.code)?data.error.code:'none'));
   return data;
  }
  try{
   const m=await get('',{}),names=(m.fields||[]).map(f=>f.name);
   assert(fields.every(f=>names.includes(f)),'Candidate field schema differs');
   const count=await get('/query',{where:'1=1',returnCountOnly:'true'});
   assert(Number.isSafeInteger(count.count)&&count.count>0,'Candidate feature count invalid');
   report.metadata={ok:true,name:m.name,featureCount:count.count,fields};
  }catch(e){report.metadata={ok:false,error:cleanError(e)};return report;}
  async function candidateSample([province,expectedMunicipalityCode,terms]){
   const attempts=[];
   for(const term of terms){
    try{
     const data=await get('/query',{where:"UPPER(SP_NAME) LIKE '"+term.toUpperCase().replaceAll("'","''")+"%'",outFields:fields.join(','),returnGeometry:'false',resultRecordCount:'50',orderByFields:'OBJECTID_1 ASC'});
     assert(Array.isArray(data.features)&&data.features.length<=50,'Invalid candidate rows');
     const rows=data.features.map(f=>f.attributes).filter(a=>a&&typeof a.SP_NAME==='string'&&typeof a.MN_MDB_C_2==='string');
     const matches=rows.filter(a=>(G.mergers[a.MN_MDB_C_2]||a.MN_MDB_C_2)===expectedMunicipalityCode&&G.provinceFor(a.MN_MDB_C_2)===province);
     attempts.push({term,returned:rows.length,matchingLegacyCode:matches.length,more:data.exceededTransferLimit===true,examples:matches.slice(0,2).map(a=>({name:a.SP_NAME,code:a.SP_CODE,sourceMunicipality:a.MN_MDB_C_2,sourceProvince:a.PR_NAME_20}))});
     if(matches.length)return {province,expectedMunicipalityCode,legacySampleFound:true,attempts};
    }catch(e){attempts.push({term,error:cleanError(e)});}
   }
   return {province,expectedMunicipalityCode,legacySampleFound:false,attempts};
  }
  for(let i=0;i<samples.length;i+=3)report.samples.push(...await Promise.all(samples.slice(i,i+3).map(candidateSample)));
  report.legacySamplesFound=report.samples.filter(s=>s.legacySampleFound).length;

  // Full attribute-only inventory and official MDB 2026 code/province
  // reconciliation. Agreement is not spatial proof, licence clearance or
  // certification of historical sub-place IDs/current boundaries.
  const mdbItem='82c7a6d178454ddcb4dc1ef6bf2a4303';
  const inventory={certified:false,complete:false,mdbItem,requiresSpatialAndLicenceReview:true};
  report.inventory=inventory;
  const norm=v=>typeof v==='string'?v.trim().toLowerCase():'';
  async function publicJson(url){
   const response=await fetch(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(20000),headers:{Accept:'application/json'}});
   const data=await response.json();
   if(!response.ok||data.error)throw Error('HTTP '+response.status+'; ArcGIS '+(Number.isSafeInteger(data.error?.code)?data.error.code:'none'));
   return data;
  }
  let municipal=null;
  try{
   const item=await publicJson('https://www.arcgis.com/sharing/rest/content/items/'+mdbItem+'?f=json');
   assert.equal(item.id,mdbItem);assert.equal(item.access,'public');
   assert(/local municipalities 2026/i.test(item.title),'Unexpected MDB item title');
   const baseUrl=new URL(item.url);
   assert(baseUrl.protocol==='https:'&&/^services\d*\.arcgis\.com$/i.test(baseUrl.hostname)&&!baseUrl.username&&!baseUrl.password&&!baseUrl.port&&!baseUrl.search&&!baseUrl.hash,'Unexpected MDB service origin');
   assert(/\/FeatureServer(?:\/0)?\/?$/i.test(baseUrl.pathname),'Unexpected MDB layer URL');
   const layer=baseUrl.href.replace(/\/$/,'').replace(/\/FeatureServer$/i,'/FeatureServer/0');
   const meta=await publicJson(layer+'?f=json');
   assert.equal(meta.serviceItemId,mdbItem,'MDB service item mismatch');
   const mFields=['CAT_B','PROVINCE','MUNICNAME'];
   assert(mFields.every(f=>(meta.fields||[]).some(v=>v.name===f)),'MDB fields missing');
   const query=new URL(layer+'/query');
   query.search=new URLSearchParams({f:'json',where:'1=1',outFields:mFields.join(','),returnGeometry:'false',resultRecordCount:'300'});
   const data=await publicJson(query);
   assert(Array.isArray(data.features)&&data.features.length===213&&!data.exceededTransferLimit,'Expected 213 complete municipality records');
   const map=new Map();
   for(const {attributes:a} of data.features){
    assert(typeof a.CAT_B==='string'&&typeof a.MUNICNAME==='string'&&a.MUNICNAME.trim()&&G.provinces.some(v=>norm(v)===norm(a.PROVINCE))&&!map.has(a.CAT_B),'Invalid/duplicate MDB municipality');
    map.set(a.CAT_B,{name:a.MUNICNAME,province:a.PROVINCE});
   }
   municipal=map;inventory.mdb={ok:true,title:item.title,layer,count:map.size,modified:item.modified,accessInformation:item.accessInformation||null,licenseInfoProvided:Boolean(item.licenseInfo)};
  }catch(e){inventory.mdb={ok:false,error:cleanError(e)};}
  try{
   const total=report.metadata.featureCount;
   assert(total>0&&total<=50000,'Candidate inventory exceeds audit bound');
   const rows=[],ids=new Set();let last=-1;
   while(rows.length<total){
    const size=Math.min(500,total-rows.length);
    const data=await get('/query',{where:'OBJECTID_1 > '+last,outFields:fields.join(','),returnGeometry:'false',resultRecordCount:String(size),orderByFields:'OBJECTID_1 ASC'});
    assert(Array.isArray(data.features)&&data.features.length>0&&data.features.length<=size,'Candidate inventory page invalid');
    for(const f of data.features){
     const a=f.attributes;
     assert(a&&Number.isSafeInteger(a.OBJECTID_1)&&a.OBJECTID_1>last&&!ids.has(a.OBJECTID_1),'Candidate inventory order/identity mismatch');
     last=a.OBJECTID_1;ids.add(last);rows.push(a);
    }
   }
   const after=await get('/query',{where:'1=1',returnCountOnly:'true'});
   assert.equal(after.count,total,'Candidate count changed during scan');
   const tail=await get('/query',{where:'OBJECTID_1 > '+last,returnCountOnly:'true'});
   assert.equal(tail.count,0,'Unexpected additional candidate rows');
   const provinces=Object.fromEntries(G.provinces.map(v=>[v,0])),codes=new Map(),keys=new Map(),spCodes=new Map();
   const review={invalidFields:0,splitMunicipality:0,provinceMismatch:0,missingMdbCode:0,mdbProvinceMismatch:0,duplicateLocalityKey:0,conflictingLocalityKey:0,subplaceCodeAcrossMunicipalities:0};
   let directCodeMatches=0,legacyCodeMatches=0;
   const examples=[];
   for(const a of rows){
    const old=a.MN_MDB_C_2,sp=String(a.SP_CODE??''),province=G.provinces.find(v=>norm(v)===norm(a.PR_NAME_20));
    if(province)provinces[province]++;
    if(typeof old!=='string'||!G.provinceFor(old)||!/^\d{4,15}$/.test(sp)||typeof a.SP_NAME!=='string'||!a.SP_NAME.trim()||!province){review.invalidFields++;continue;}
    codes.set(old,(codes.get(old)||0)+1);
    if(G.splitMunicipalities.includes(old)){review.splitMunicipality++;continue;}
    const canonical=G.mergers[old]||old;
    if(G.provinceFor(old)!==province||G.provinceFor(canonical)!==province){review.provinceMismatch++;continue;}
    const key=canonical+':'+sp,previous=keys.get(key);
    if(previous!==undefined){review.duplicateLocalityKey++;if(norm(previous)!==norm(a.SP_NAME))review.conflictingLocalityKey++;}
    else keys.set(key,a.SP_NAME);
    if(!spCodes.has(sp))spCodes.set(sp,new Set());
    spCodes.get(sp).add(canonical);
    if(municipal){
     const m=municipal.get(canonical);
     if(!m){review.missingMdbCode++;if(examples.length<20)examples.push({reason:'missing_code',old,canonical,province});}
     else if(norm(m.province)!==norm(province)){review.mdbProvinceMismatch++;if(examples.length<20)examples.push({reason:'province_mismatch',old,canonical,province,mdbProvince:m.province});}
     else if(old===canonical)directCodeMatches++;
     else legacyCodeMatches++;
    }
   }
   review.subplaceCodeAcrossMunicipalities=[...spCodes.values()].filter(v=>v.size>1).length;
   const predecessors=Object.entries(G.mergers).map(([old,target])=>({old,target,historicalRows:codes.get(old)||0,canonicalRows:codes.get(target)||0,targetPresentInMdb:municipal?municipal.has(target):null,targetProvinceMatches:municipal?norm(municipal.get(target)?.province)===norm(G.provinceFor(target)):null}));
   Object.assign(inventory,{complete:true,sourceRows:rows.length,provinceCounts:provinces,distinctSourceMunicipalityCodes:codes.size,distinctLocalityKeys:keys.size,directCodeMatches:municipal?directCodeMatches:null,legacyCodeMatches:municipal?legacyCodeMatches:null,review,examples,predecessors,limitations:['Code/province agreement is not polygon containment or present-day locality verification.','Zero predecessor rows does not establish old ID compatibility.','No operational dataset exported; no current boundary certification.']});
  }catch(e){inventory.error=cleanError(e);}

  return report;
 }

(async()=>{
 const layers=await Promise.all([metadata(0,['objectid','munic_code','sub_place_code','sub_place_name']),metadata(2,['objectid','munic_code','munic_name','province_code'])]);
 const results=[];
 for(let i=0;i<samples.length;i+=3)results.push(...await Promise.all(samples.slice(i,i+3).map(sample)));
 // Round-trip one published sub-place per inventoried predecessor code.
 async function predecessor([old,target]){
  try{
   const u=new URL(base+'/0/query');u.search=new URLSearchParams({where:"munic_code = '"+old+"'",outFields:'munic_code,sub_place_code,sub_place_name',returnGeometry:'false',f:'json',resultRecordCount:'5',orderByFields:'objectid ASC'});
   const response=await publicGet(u.href);assert(response.ok);const data=await response.json();assert(!data.error&&Array.isArray(data.features));
   const attempts=[];
   for(const f of data.features){const a=f.attributes;try{const r=await geo.resolve(target+':'+String(a.sub_place_code));assert.equal(r.municipalityCode,target);assert.equal(r.province,G.provinceFor(target));assert.equal(r.township.trim().toLowerCase(),String(a.sub_place_name).trim().toLowerCase());return {old,target,ok:true,reference:r};}catch(e){attempts.push(cleanError(e));}}
   return {old,target,ok:false,attempts};
  }catch(e){return {old,target,ok:false,error:cleanError(e)};}
 }
 const predecessorResults=[],mappings=Object.entries(G.mergers);
 for(let i=0;i<mappings.length;i+=5)predecessorResults.push(...await Promise.all(mappings.slice(i,i+5).map(predecessor)));
 const candidate=await probeCandidate();
 // Exercise the actual new application adapter against public sources, not
 // just the diagnostic SQL schema. These are historical code round trips,
 // and do not certify boundaries or alter the original release gate.
 const adapter=G.createCandidateGeography();
 candidate.adapterRoundTrips=[];
 for(const [province,expectedMunicipalityCode,terms] of samples){
  const attempts=[];let match=null;
  for(const term of terms){
   try{
    const result=await adapter.search(province,term);
    assert.equal(result.referenceOnly,true);
    assert(result.localities.every(v=>v.province===province&&v.referenceOnly===true));
    for(const row of result.localities.filter(v=>v.municipalityCode===expectedMunicipalityCode).slice(0,2)){
     try{const exact=await adapter.resolve(row.localityId);assert.deepEqual(exact,row);const p=G.candidateProvisional(exact,province);assert.equal(p.geographySource,'provisional');assert(!p.localityId);assert.equal(G.projectedGeography(p).geographyNeedsReview,true);match={term,localityId:row.localityId};break;}catch(e){attempts.push({term,error:cleanError(e)});}
    }
   }catch(e){attempts.push({term,error:cleanError(e)});}
   if(match)break;
  }
  candidate.adapterRoundTrips.push({province,expectedMunicipalityCode,ok:Boolean(match),match,attempts});
 }
 candidate.adapterRoundTripsPassed=candidate.adapterRoundTrips.filter(v=>v.ok).length;
 const report={candidate,capturedAt:new Date().toISOString(),source:base,vintage:G.VINTAGE,mode:'public GET only',requests,providerFailures,layers,results,predecessorResults,predecessorsPassed:predecessorResults.filter(x=>x.ok).length,predecessorsTested:mappings.length,provincesPassed:results.filter(x=>x.ok).length,provincesTested:results.length,allSamplesPassed:layers.every(x=>x.ok)&&results.every(x=>x.ok)&&predecessorResults.every(x=>x.ok),currentBoundaryCoverageCertified:false,limitations:['These are representative search and round-trip checks, not all-township coverage.','Expected codes are review fixtures; a sample miss requires source/alias/boundary investigation.','Municipality layer is 2018; current MDB and Stats SA reference crosswalk remains a release requirement.']};
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
 if(!report.allSamplesPassed)process.exitCode=1;
})().catch(e=>{console.error(cleanError(e));process.exitCode=1;});
