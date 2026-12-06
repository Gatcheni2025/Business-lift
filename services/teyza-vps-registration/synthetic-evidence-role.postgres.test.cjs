'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
test('synthetic pilot role is function-only and records cannot become real evidence',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL}),c=await pool.connect();
 try{
  const rights=await c.query("SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolreplication FROM pg_roles WHERE rolname='teyza_evidence_pilot'");
  assert.deepEqual(rights.rows,[{rolcanlogin:true,rolsuper:false,rolcreatedb:false,rolcreaterole:false,rolinherit:false,rolreplication:false}]);
  const tableRights=await c.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('teyza','teyza_registration') AND c.relkind IN ('r','p','v','m','f') AND has_table_privilege('teyza_evidence_pilot',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')");
  assert.equal(tableRights.rows[0].n,0);
  const functions=await c.query("SELECT f.proname FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname IN ('teyza','teyza_registration') AND f.prosecdef AND has_function_privilege('teyza_evidence_pilot',f.oid,'EXECUTE') ORDER BY f.proname");
  assert.deepEqual(functions.rows.map(x=>x.proname),['pilot_evidence_context','pilot_evidence_save','pilot_location_save']);
  const labels=await c.query("SELECT table_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='teyza_registration' AND table_name IN ('pilot_evidence_assets','pilot_location_requests') AND column_name='synthetic_only' ORDER BY table_name");
  assert.equal(labels.rows.length,2);assert(labels.rows.every(x=>x.is_nullable==='NO'&&x.column_default==='true'));
  await c.query('SET ROLE teyza_evidence_pilot');
  await assert.rejects(()=>c.query('SELECT * FROM teyza_registration.pilot_evidence_assets'),e=>e.code==='42501');
  const result=await c.query("SELECT teyza_registration.pilot_evidence_context('unknown','google.com','unknown','test@example.invalid') AS r");
  assert.equal(result.rows[0].r.status,403);
 }finally{await c.query('RESET ROLE');c.release();await pool.end();}
});
