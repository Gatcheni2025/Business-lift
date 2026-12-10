'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {registrations}=require('./live-business-registration-feed.cjs');
const admin={role:'admin',scope:'full'},token='a'.repeat(64),d={filter:'all',offset:0};
const row={business_name:'Fixture Shop',area:'Alexandra',province:'Gauteng',source:'self_registered',status:'pending',registered_at:'2026-12-10T11:00:00Z'};
const result={feed:'connected',coverage:'vps_business_submissions',lastSyncedAt:'2026-12-10T11:01:00Z',counts:{total:1,selfRegistered:1,nbcReferred:0,unknown:0,pending:1},total:1,offset:0,items:[row]};
test('admin reads live minimal business projection using digest only',async()=>{
 const db={async query(q,args){assert.match(q,/dashboard_business_feed_v1/);assert.deepEqual(args,[createHash('sha256').update(token).digest(),'all',0]);return {rows:[{r:{status:200,result}}]};}};
 assert.deepEqual(await registrations(db,admin,token,d),result);
});
test('reject unauthorized, malformed filters, invalid pages and unavailable feed without fabricated totals',async()=>{
 let n=0;const db={async query(){n++;return {rows:[{r:{status:200,result:{...result,counts:{total:0}}}}]};}};
 for(const [id,t,req,status] of [[{role:'nbc',scope:'acquisition'},token,d,403],[admin,'invalid',d,403],[admin,token,{...d,actor:'x'},400],[admin,token,{...d,offset:-1},400],[admin,token,{...d,filter:'anything'},400]]){
  await assert.rejects(registrations(db,id,t,req),e=>e.status===status);
 }
 assert.equal(n,0);await assert.rejects(registrations(db,admin,token,d),e=>e.status===503);
});
