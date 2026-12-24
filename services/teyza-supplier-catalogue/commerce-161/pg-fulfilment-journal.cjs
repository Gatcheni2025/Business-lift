'use strict';
// Each CAS is a committed standalone database operation. Account-wide lock is
// session-scoped, held by a dedicated pool connection across provider stages.
function createPgFulfilmentJournal(pool){
 if(typeof pool?.query!=='function'||typeof pool?.connect!=='function')throw Error('Worker pool required');
 const result=async(sql,args)=>((await pool.query(sql,args)).rows[0]||{}).result;
 const journal={
  get:id=>result('SELECT teyza_supplier_commerce.fulfilment_journal_get($1) AS result',[id]),
  cas:async(id,version,record)=>(await result('SELECT teyza_supplier_commerce.fulfilment_journal_cas($1,$2,$3::jsonb) AS result',[id,version,JSON.stringify(record)]))===true,
 };
 async function withAccountLock(fn){
  const c=await pool.connect();let locked=false;
  try{
   const r=await c.query("SELECT pg_try_advisory_lock(hashtextextended('teyza-cj-account-wide',0)) AS locked");
   if(r.rows[0]?.locked!==true)throw Error('Supplier account busy');
   locked=true;return await fn();
  }finally{
   if(locked){try{await c.query("SELECT pg_advisory_unlock(hashtextextended('teyza-cj-account-wide',0))");}catch(e){c.release(e);throw e;}}
   c.release();
  }
 }
 return {journal,withAccountLock,
  work:id=>result('SELECT teyza_supplier_commerce.fulfilment_work($1) AS result',[id]),
  pending:async()=>((await pool.query('SELECT teyza_supplier_commerce.pending_fulfilment_work() AS id')).rows.map(r=>r.id)),
  hold:async(id,reason)=>result('SELECT teyza_supplier_commerce.fulfilment_hold($1,$2) AS result',[id,reason]),
 };
}
module.exports={createPgFulfilmentJournal};
