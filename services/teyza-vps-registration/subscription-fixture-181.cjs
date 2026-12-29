'use strict';
const {Pool}=require('pg');
const {randomUUID,randomBytes}=require('node:crypto');
const assert=require('node:assert/strict');
const {seal}=require('./membership-worker.cjs');
const {processCycle}=require('./subscription-181.cjs');
async function main(){
 const db=new Pool({host:'127.0.0.1',user:'postgres',database:'teyza_trial_181_test',password:'fixture-only'});
 const key=randomBytes(32),setup=randomUUID(),email='owner@example.invalid',id=randomUUID();
 const code='AUTH_fixture',box=seal(key,'subscription181:'+setup,code);
 let pay=0,verify=false,ref;
 const api=async(path,body)=>{
  if(path==='/transaction/charge_authorization'){
   assert.equal(body.authorization_code,code);assert.equal(body.amount,9900);assert.equal(body.currency,'ZAR');pay++;ref=body.reference;throw Error('Simulated timeout');
  }
  assert.equal(path,'/transaction/verify/'+ref);
  return {domain:'test',id:1234,reference:ref,channel:'card',amount:verify?9900:5900,currency:'ZAR',customer:{email},status:'success',paid_at:new Date().toISOString()};
 };
 const opts={db,api,key,domain:'test',releaseReady:async()=>true};
 const q=async(sql,args)=>(await db.query(sql,args)).rows;
 try{
  const dates=await q("SELECT subscription181.due('2027-01-28 12:00+02',1)='2027-02-28 12:00+02'::timestamptz AS feb,subscription181.due('2027-01-28 12:00+02',2)='2027-03-31 12:00+02'::timestamptz AS mar");
  assert.deepEqual(dates,[{feb:true,mar:true}]);
  await q("INSERT INTO subscription181.mandates(intake,uid,agent_uid,registration_id,setup,domain,terms,email,consented_at,authorised_at,approved_at,authorization_box,approved) VALUES($1,'fixture','agent','test',$2,'test','za-agent-181-72h-99-recurring-v1',$3,now()-interval '5 days',now()-interval '4 days',now()-interval '71 hours',$4,true)",[id,setup,email,box]);
  await processCycle(opts);assert.equal(pay,0);
  await q("UPDATE subscription181.control SET enabled=true,certified_at=now()");
  await processCycle(opts);assert.equal(pay,0);
  await q("UPDATE subscription181.mandates SET approved_at=now()-interval '73 hours',cancelled_at=now()");
  await processCycle(opts);assert.equal(pay,0);
  await q("UPDATE subscription181.mandates SET cancelled_at=NULL");
  await processCycle({...opts,releaseReady:async()=>false});assert.equal(pay,0);
  await Promise.all([processCycle(opts),processCycle(opts)]);
  assert.equal(pay,1);assert.equal((await q('SELECT cycle FROM subscription181.mandates'))[0].cycle,0);
  verify=true;await processCycle(opts);await processCycle(opts);assert.equal(pay,1);
  assert.equal((await q('SELECT cycle FROM subscription181.mandates'))[0].cycle,1);
  assert.equal((await q('SELECT * FROM subscription181.sales')).length,0);
  console.log('R99 first debit, 72-hour hold, cancellation, month ends, wrong amount and ambiguous-response checks passed');
 }finally{await db.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
