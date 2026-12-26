'use strict';
// Local test inputs only. No production address, database or shipment calls.
const fs=require('node:fs'), path=require('node:path');
const {bobGo,requestFor}=require('./bobgo.cjs');
const profile={confirmed:true,bobGoApproved:true,
  collection_address:{street_address:'1 Palm Boulevard',local_area:'Umhlanga Ridge',city:'Durban',
    zone:'KwaZulu-Natal',code:'4319',country:'ZA',type:'business'},
  parcel:{submitted_length_cm:25,submitted_width_cm:18,submitted_height_cm:8,submitted_weight_kg:1}};
const dest={line1:'83 Rivonia Road',line2:'',suburb:'Sandhurst',city:'Sandton',province:'Gauteng',
  country:'ZA',postalCode:'2196',addressType:'business'};
const sample={dest,items:[{sku:'G0',title:'Key 0',quantity:2,unitCents:40900}]};
const profiles={G0:profile};
const resultFile=()=>path.join(process.env.RUNNER_TEMP,'teyza-167-bobgo-validated.json');
async function run(){
 const key=process.env.BOBGO_SANDBOX_KEY?.trim();
 if(!key)throw Error('No sandbox credential');
 const body=requestFor(sample,profiles);
 const response=await fetch('https://api.sandbox.bobgo.co.za/v2/rates-at-checkout',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
   headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify(body)});
 console.log('Sandbox rates HTTP',response.status);
 if(!response.ok)throw Error('Sandbox unavailable');
 const data=await response.json();
 const rates=(Array.isArray(data.rates)?data.rates:[]).filter(r=>r?.type==='door'&&r.currency==='ZAR'&&
    Number.isSafeInteger(r.id)&&r.id>0&&Number.isFinite(r.total_price)&&r.total_price>0&&
    /^bobgo_[a-zA-Z0-9_-]{1,80}$/.test(r.service_code)).map(({id,service_code,type,currency,total_price})=>({id,service_code,type,currency,total_price}));
 console.log('Eligible sandbox door options:',rates.length);
 if(!rates.length)throw Error('No door rates');
 fs.writeFileSync(resultFile(),JSON.stringify({body,rates}),{mode:0o600,flag:'wx'});
}
function playback(){
 const {body,rates}=JSON.parse(fs.readFileSync(resultFile(),'utf8'));
 return bobGo({key:'replay-only',sandbox:true,profiles,serviceIds:rates.map(r=>r.id),send:async(url,o)=>{
  require('node:assert/strict').deepEqual(JSON.parse(o.body),body);
  return Response.json({rates});
 }});
}
if(require.main===module)run().catch(e=>{console.error('Sandbox test stopped:',e.name,e.cause?.code||'rate check failed');process.exitCode=1;});
module.exports={dest,playback};
