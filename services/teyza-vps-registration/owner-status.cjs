'use strict';
// Candidate read-only HTTP handler. Mount only after live gateway, service-role
// grants and historical identity reconciliation have been accepted.
// Never create a draft or treat a failed lookup as no registration.
const {resolveLinkedOwner}=require('./owner-auth-compat.cjs');
const {readOwnerStatus}=require('./registration-store.cjs');
function createOwnerStatusHandler({pool,verify,checkHistoricalRegistration}){
 if(!pool||typeof verify!=='function')throw Error('Owner status dependencies required.');
 return async function ownerStatus(request){
  const unavailable={schema:1,status:'unavailable'};
  if(request.method!=='GET')return {status:405,body:unavailable};
  const authorization=request.headers?.authorization;
  if(typeof authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,8192}$/.test(authorization))return {status:401,body:unavailable};
  try{
   const identity=await verify(authorization.slice(7));
   const actor=await resolveLinkedOwner(pool,identity);
   return {status:200,body:await readOwnerStatus(pool,actor,{checkHistoricalRegistration})};
  }catch(e){
   return {status:[401,403,409].includes(e?.status)?e.status:503,body:unavailable};
  }
 };
}
module.exports={createOwnerStatusHandler};
