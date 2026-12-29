'use strict';
// Dedicated sandbox database only. Never reuse production membership rows.
function trialStore(pool){
 return {async transaction(id,run){
  const db=await pool.connect();
  try{
   await db.query('BEGIN');
   await db.query("SET LOCAL lock_timeout='4s'");
   await db.query("SET LOCAL statement_timeout='5s'");
   await db.query('INSERT INTO trial181.ledger(intake) VALUES($1) ON CONFLICT DO NOTHING',[id]);
   const {rows}=await db.query('SELECT payload FROM trial181.ledger WHERE intake=$1 FOR UPDATE',[id]);
   const state=rows[0].payload;
   const result=await run(state);
   if(result?.status>=400||!state.id){
    await db.query('ROLLBACK');return result;
   }
   if(state.id!==id)throw Error('Wrong trial owner');
   await db.query('UPDATE trial181.ledger SET payload=$2::jsonb WHERE intake=$1',[id,JSON.stringify(state)]);
   await db.query('COMMIT');return result;
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}
  finally{db.release();}
 }};
}
module.exports={trialStore};
