'use strict';
const {createHash}=require('node:crypto');
const {createAdminAdStudio}=require('./admin-ad-studio.cjs');
// Dedicated scanner transport for advertising; never replace registration evidence clients.
const {createProcessor}=require('./admin-ad-image-worker-client.cjs');
const ACTIONS=Object.freeze(['growth-list','growth-location-decide','growth-ad-publish','growth-ad-studio']);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const fail=status=>Object.assign(Error('Commerce review unavailable.'),{status});
const note=x=>typeof x==='string'&&x.trim().length>=12&&x.trim().length<=500&&!/[\x00-\x1f\x7f]/.test(x);
function createGrowthAdminBridge({db,enabled=false,scan=createProcessor('/run/teyza-real-evidence/image.sock')}={}){
 if(!db||typeof db.query!=='function')throw Error('Private review database required');
 const studio=createAdminAdStudio({db,scan});
 return async(id,token,action,input)=>{
  if(enabled!==true||id?.role!=='admin'||id.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403);
  if(action==='growth-ad-studio')return studio(id,token,input);
  const hash=createHash('sha256').update(token).digest();
  let sql,args;
  if(action==='growth-list'&&exact(input,[])){sql='SELECT teyza_registration.approved_growth_admin_queue($1) AS response';args=[hash];}
  else if(action==='growth-location-decide'&&exact(input,['id','decision','note','confirmed'])&&uuid(input.id)&&['approve','needs_correction'].includes(input.decision)&&note(input.note)&&input.confirmed===true){
   sql='SELECT teyza_registration.approved_growth_admin_location($1,$2::uuid,$3,$4,$5) AS response';args=[hash,input.id,input.decision,input.note.trim(),true];
  }else if(action==='growth-ad-publish'&&exact(input,['id','note','confirmed'])&&uuid(input.id)&&note(input.note)&&input.confirmed===true){
   sql='SELECT teyza_registration.approved_growth_admin_publish($1,$2::uuid,$3,$4) AS response';args=[hash,input.id,input.note.trim(),true];
  }else throw fail(400);
  try{
   const x=(await db.query(sql,args)).rows[0]?.response;
   if(x?.status!==200)throw fail([400,403,409].includes(x?.status)?x.status:503);
   if(!x.result||typeof x.result!=='object'||Array.isArray(x.result))throw fail(503);
   if(action==='growth-list'&&(x.result.schema!==1||!Array.isArray(x.result.locations)||x.result.locations.length>50||!Array.isArray(x.result.advertisements)||x.result.advertisements.length>50||!x.result.totals))throw fail(503);
   if(action==='growth-location-decide'&&x.result.state!==(input.decision==='approve'?'approved':'needs_correction'))throw fail(503);
   if(action==='growth-ad-publish'&&x.result.state!=='published')throw fail(503);
   return x.result;
  }finally{hash.fill(0);}
 };
}
module.exports={createGrowthAdminBridge,ACTIONS};
