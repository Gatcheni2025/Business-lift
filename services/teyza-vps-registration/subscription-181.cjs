'use strict';
// Intentionally distinct from R0 testing. No pilot authorization can be decrypted
// with the recurring mandate binding. One dispatch, followed only by verification.
const {open,verified}=require('./membership-worker.cjs');
async function processCycle({db,api,key,domain,releaseReady}){
 if(!['live','test'].includes(domain)||await releaseReady()!==true)return 'held';
 const q=async(sql,args)=>(await db.query(sql,args)).rows;
 const row=(await q('SELECT subscription181.reserve($1) AS attempt',[domain]))[0]?.attempt;
 if(row){
  if(!/^TZ181-[0-9a-f]{32}$/.test(row.reference)||row.domain!==domain)throw Error('Invalid reservation');
  const code=open(key,'subscription181:'+row.setup,row.box);
  if(!/^AUTH_[a-zA-Z0-9]+$/.test(code))throw Error('Invalid payment authority');
  if(await releaseReady()!==true)return 'held';
  const permitted=await q("SELECT 1 FROM subscription181.attempts a JOIN subscription181.mandates m USING(intake), subscription181.control c WHERE a.reference=$1 AND a.state='pending' AND a.cycle=m.cycle AND m.cancelled_at IS NULL AND m.approved AND NOT m.suspended AND m.setup=$2 AND m.domain=$3 AND c.enabled AND c.certified_at<=now()",[row.reference,row.setup,domain]);
  if(permitted.length!==1)return 'held';
  try{await api('/transaction/charge_authorization',{amount:9900,currency:'ZAR',email:row.email,reference:row.reference,authorization_code:code});}
  catch{/* No second dispatch, even after timeout. */}
 }
 const pending=await q("SELECT a.reference,m.email,m.setup::text AS intake_id,9900 AS cents FROM subscription181.attempts a JOIN subscription181.mandates m USING(intake) WHERE a.state='pending' AND m.domain=$1 ORDER BY a.started_at LIMIT 30",[domain]);
 for(const a of pending){
  let v;
  try{v=await api('/transaction/verify/'+a.reference);}catch{continue;}
  const result=verified(a,v,key,domain);
  if(!result)continue;
  if(result.failed)await q('SELECT subscription181.settle($1,NULL,NULL,false)',[a.reference]);
  else await q('SELECT subscription181.settle($1,$2,$3,true)',[a.reference,String(v.id),v.paid_at]);
 }
 return 'checked';
}
module.exports={processCycle};
