'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),path=require('node:path');
test('standalone renewal process exits without credentials or database when either gate is closed',()=>{
 for(const [a,b] of [['false','false'],['true','false'],['false','true'],['','']]){
  const env={...process.env,TEYZA_LISTING_BILLING_ENABLED:a,TEYZA_LISTING_BILLING_LIVE_ACCEPTED:b,CREDENTIALS_DIRECTORY:'/nonexistent/fixture'};
  const r=spawnSync(process.execPath,[path.join(__dirname,'listing-billing-runtime.cjs')],{env,encoding:'utf8',timeout:5000});
  assert.equal(r.status,0);assert.equal(r.stderr,'');assert.equal(r.stdout,'LISTING BILLING: DISABLED; NO PROVIDER CALLS\n');
 }
});
