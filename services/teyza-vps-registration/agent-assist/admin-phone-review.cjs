'use strict';
const {createHash}=require('node:crypto');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const fail=status=>Object.assign(Error('Phone owner review unavailable.'),{status});
function createAdminPhoneReview({db}){
 if(!db?.query)throw Error('Staff database required');
 return async(id,session,body)=>{
  // Same authenticated VPS staff session as existing Admin. Never Firebase
  // claims, phone matching, agent credentials or a browser-supplied reviewer.
  if(id?.role!=='admin'||id?.scope!=='full'||typeof session!=='string'||!hash.test(session))throw fail(403);
  if(!body||Object.keys(body).length!==5||!['intakeId','snapshotHash','sourceHash','note','confirm'].every(k=>Object.hasOwn(body,k))||
   !uuid.test(body.intakeId??'')||!hash.test(body.snapshotHash??'')||!hash.test(body.sourceHash??'')||
   typeof body.note!=='string'||body.note.trim().length<20||body.note.trim().length>500||body.confirm!==true)throw fail(400);
  const token=createHash('sha256').update(session).digest();
  const r=(await db.query('SELECT teyza_agent_assist.record_history_clearance($1,$2,$3,$4,$5,$6) AS ok',
   [token,body.intakeId,body.snapshotHash,body.sourceHash,body.note.trim(),true])).rows[0];
  if(r?.ok!==true)throw fail(409);
  // This only records independent identity/history review. Final approval
  // remains the existing evidence and business-approval decision.
  return {schema:1,state:'history_clearance_recorded'};
 };
}
module.exports={createAdminPhoneReview};
