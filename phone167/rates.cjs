'use strict';
const fs=require('node:fs');
const {requestFor}=require('../services/teyza-supplier-catalogue/commerce-165/bobgo.cjs');
const profile={confirmed:true,bobGoApproved:true,
 collection_address:{street_address:'1 Palm Boulevard',local_area:'Umhlanga Ridge',city:'Durban',zone:'KwaZulu-Natal',country:'ZA',code:'4319',type:'business'},
 parcel:{submitted_length_cm:25,submitted_width_cm:18,submitted_height_cm:8,submitted_weight_kg:1}};
const routes=[
 ['83 Rivonia Road','Sandhurst','Sandton','Gauteng','2196'],
 ['125 Dallas Avenue','Newlands','Pretoria','Gauteng','0181'],
 ['1 Lower Long Street','Foreshore','Cape Town','Western Cape','8001']
];
async function rates(){
 const key=process.env.BOBGO_SANDBOX_KEY?.trim();
 if(!key)throw Error();
 const results=[];
 for(const [line1,suburb,city,province,postalCode] of routes){
 const dest={line1,suburb,city,province,postalCode,country:'ZA',addressType:'business'};
 const fees=[];
 for(const quantity of [2,1,3]){
  const body=requestFor({dest,items:[{sku:'G0',title:'Key 0',quantity,unitCents:40900}]},{G0:profile});
  const res=await fetch('https://api.sandbox.bobgo.co.za/v2/rates-at-checkout',{method:'POST',
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(22000),body:JSON.stringify(body)});
  if(!res.ok){console.log('Status',res.status);throw Error();}
  const rows=(await res.json()).rates||[];
  const cents=rows.filter(r=>r.type==='door'&&r.currency==='ZAR'&&r.id>0&&r.service_code?.startsWith('bobgo_')&&Number.isFinite(r.total_price)&&r.total_price>0)
    .map(r=>Math.round(r.total_price*100)).sort((a,b)=>a-b)[0];
  if(!Number.isSafeInteger(cents))break;
  console.log(city,quantity,'units, ZAR cents',cents);
  fees[quantity-1]=cents;
 }
 if(fees.filter(Boolean).length===3)results.push({...dest,fees});
 }
 if(results.length<2||results[0].city!=='Sandton')throw Error();
 fs.writeFileSync('lib/routes.dart','const routeData = '+JSON.stringify(results)+';\n');
}
rates().catch(()=>{console.error('Sandbox price check failed');process.exitCode=1});
