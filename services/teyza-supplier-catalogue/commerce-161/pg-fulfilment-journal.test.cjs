'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createPgFulfilmentJournal}=require('./pg-fulfilment-journal.cjs');
test('dedicated account lock spans work and releases despite thrown provider error',async()=>{
 const calls=[];const pool={query:async()=>({rows:[{result:true}]}),connect:async()=>({query:async query=>{calls.push(query.includes('unlock')?'unlock':'lock');return {rows:[{locked:true}]};},release:()=>calls.push('release')})};
 const x=createPgFulfilmentJournal(pool);
 await assert.rejects(x.withAccountLock(async()=>{calls.push('work');throw Error('fixture timeout');}));
 assert.deepEqual(calls,['lock','work','unlock','release']);
 assert.equal(await x.journal.cas('fixture',null,{version:0}),true);
});
