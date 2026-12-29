'use strict';
const {Pool}=require('pg');
const {trialStore}=require('./trial-store-181.cjs');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
async function check(){
 const pool=new Pool({host:'127.0.0.1',user:'postgres',database:'teyza_trial_181_test',password:'fixture-only'});
 try{
 const store=trialStore(pool),id=randomUUID();
 await store.transaction(id,s=>Object.assign(s,{id,uid:'fixture',state:'trial',count:0}));
 const attempts=await Promise.all(Array.from({length:10},()=>store.transaction(id,async s=>{
  if(s.state!=='trial')return false;
  s.state='processing';s.reference=randomUUID();s.count++;return true;
 })));
 assert.equal(attempts.filter(Boolean).length,1);
 await assert.rejects(store.transaction(id,s=>{s.state='paid';throw Error('simulated outage');}));
 await store.transaction(id,s=>{assert.equal(s.count,1);assert.equal(s.state,'processing');});
 const other=randomUUID();
 await assert.rejects(store.transaction(other,s=>Object.assign(s,{id:other,uid:'fixture',state:'trial'})),{code:'23505'});
 console.log('Concurrent claim, rollback and duplicate owner checks passed');
 }finally{await pool.end();}
}
check().catch(e=>{console.error(e);process.exitCode=1;});
