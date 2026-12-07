'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{Pool}=require('pg');
if(process.env.TEST_DATABASE_URL!=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff')throw Error('Disposable CI only');
const owner=["real_evidence_context(text,text,text,text)","real_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean)","real_location_save(text,text,text,text,text,uuid[],jsonb,text,text)","real_review_submit(text,text,text,text,boolean)","real_review_status(text,text,text,text)","real_capture_withdraw(text,text,text,text,boolean)"],admin=["real_capture_grant(bytea,uuid,uuid,boolean)","real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)"];
test('private role cannot create capture permit or access direct evidence, Admin remains locked',async()=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 try{
  const q=async(sql,args)=>(await pool.query(sql,args)).rows[0];
  const roles=(await pool.query("SELECT rolname,rolcanlogin,rolsuper,rolbypassrls FROM pg_roles WHERE rolname IN ('teyza_real_evidence','teyza_real_review') ORDER BY rolname")).rows;
  assert.deepEqual(roles,[{rolname:'teyza_real_evidence',rolcanlogin:true,rolsuper:false,rolbypassrls:false},{rolname:'teyza_real_review',rolcanlogin:false,rolsuper:false,rolbypassrls:false}]);
  for(const role of ['teyza_real_evidence','teyza_real_review','teyza_staff_app','teyza_evidence_pilot','teyza_registration_intake']){
   for(const fn of [...owner,...admin,'real_review_snapshot(uuid)','real_capture_purge_expired()']){
    assert.equal((await q("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[role,'teyza_registration.'+fn])).allowed,role==='teyza_real_evidence'&&owner.includes(fn),role+' '+fn);
   }
   for(const t of ['real_evidence_assets','real_capture_permits','real_review_requests','real_evidence_access','real_location_requests']){
    assert.equal((await q("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS allowed",[role,'teyza_registration.'+t])).allowed,false,role+' '+t);
   }
  }
  const c=await pool.connect();
  try{
   await c.query('SET ROLE teyza_real_evidence');
   const {rows:[{r}]}=await c.query("SELECT teyza_registration.real_evidence_context('unknown','google.com','unknown','unknown@example.invalid') AS r");
   assert.equal(r.status,403);
   await assert.rejects(()=>c.query('SELECT * FROM teyza_registration.real_evidence_assets'),e=>e.code==='42501');
   await assert.rejects(()=>c.query("SELECT teyza_registration.real_capture_grant(NULL,NULL,NULL,true)"),e=>e.code==='42501');
  }finally{await c.query('RESET ROLE');c.release();}
 }finally{await pool.end();}
});
