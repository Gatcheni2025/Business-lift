'use strict';
const crypto=require('node:crypto');
const fail=(status,message)=>Object.assign(Error(message),{status});
const filters=new Set(['all','pending_review','needs_correction','approved','rejected']);
function makeVerification(db){
 return async(id,token,action,input)=>{
  if(id?.role!=='admin'||id.scope!=='full'||!/^[a-f0-9]{64}$/.test(token||''))throw fail(403,'Administrator access required.');
  if(!input||typeof input!=='object'||Array.isArray(input))throw fail(400,'Invalid verification request.');
  const digest=crypto.createHash('sha256').update(token).digest();
  let q,args;
  if(action==='list'){
   if(Object.keys(input).some(k=>!['filter','offset'].includes(k))||!filters.has(input.filter)||
    !Number.isInteger(input.offset)||input.offset<0||input.offset>1000000)throw fail(400,'Invalid verification filter or page.');
   q='SELECT teyza_registration.admin_queue($1,$2,$3) AS response';args=[digest,input.filter,input.offset];
  }else if(action==='detail'){
   if(Object.keys(input).some(k=>k!=='id')||typeof input.id!=='string'||!/^[A-Za-z0-9_.:-]{1,160}$/.test(input.id))throw fail(400,'Invalid application.');
   q='SELECT teyza_registration.admin_detail($1,$2) AS response';args=[digest,input.id];
  }else throw fail(404,'Verification action is not enabled.');
  const {rows:[row]}=await db.query(q,args);
  if(row?.response?.status!==200)throw fail(row?.response?.status||503,row?.response?.error||'Verification queue unavailable.');
  return row.response.result;
 };
}
module.exports={makeVerification};
