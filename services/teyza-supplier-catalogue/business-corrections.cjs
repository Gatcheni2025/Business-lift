'use strict';
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const path='/var/lib/teyza-business-corrections-154/approved.json';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const fingerprint=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const fail=()=>{throw Error('Invalid, stale or conflicting correction');};
const kinds=new Set(['classification','map_location','listing_entitlement','business_identity']);
function init(db){
 db.exec(`CREATE TABLE IF NOT EXISTS business_correction_154 (id TEXT PRIMARY KEY,business_id TEXT NOT NULL,fingerprint TEXT NOT NULL,kind TEXT NOT NULL,proposal TEXT NOT NULL,evidence_ref TEXT NOT NULL,reason TEXT NOT NULL,state TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS correction_open_154 ON business_correction_154(business_id,kind) WHERE state IN ('pending','ready_for_existing_review','hold');
 CREATE TABLE IF NOT EXISTS business_correction_audit_154 (id INTEGER PRIMARY KEY,correction_id TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,decision TEXT NOT NULL,reason TEXT NOT NULL,revision INTEGER NOT NULL)`);
}
function snapshot(file=path){
 try{
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  let s;try{const st=fs.fstatSync(fd);if(!st.isFile()||st.size>8000000||st.uid!==0||(st.mode&0o027)!==0)fail();s=JSON.parse(fs.readFileSync(fd,'utf8'));}finally{fs.closeSync(fd);}
  return validate(s);
 }catch{return null;}
}
function validate(s){
 if(!s||s.schema!==1||s.source!=='canonical_read_only'||!Array.isArray(s.entries)||s.entries.length>10000)fail();
 const age=Date.now()-Date.parse(s.observedAt);if(!Number.isFinite(age)||age< -1000||age>1800000)fail();
 const ids=new Set();
 for(const b of s.entries){if(!uuid(b.businessId)||!fingerprint(b.fingerprint)||ids.has(b.businessId)||!text(b.name,250)||!['category','businessType','area','province'].every(k=>typeof b[k]==='string'&&b[k].length<=120)||!['evidenceCurrent','publicationConsent','listingActive','finalApproved'].every(k=>typeof b[k]==='boolean'))fail();ids.add(b.businessId);}
 return s;
}
function tx(db,fn){db.exec('BEGIN IMMEDIATE');try{const o=fn();db.exec('COMMIT');return o;}catch(e){db.exec('ROLLBACK');throw e;}}
function operate(db,actor,action,input,s=snapshot()){
 if(!/^[a-f0-9]{64}$/.test(actor)||!input||typeof input!=='object'||Array.isArray(input))fail();
 const safe={canonicalChanged:false,publicationChanged:false,membershipChanged:false,paymentChanged:false};
 if(action==='correction-list'){
  const q=typeof input.q==='string'?input.q.slice(0,120).toLowerCase():'',offset=Number.isSafeInteger(input.offset)&&input.offset>=0?input.offset:0;
  const entries=s?s.entries.filter(b=>[b.name,b.area,b.province,b.businessId].some(v=>v.toLowerCase().includes(q))):[];
  const page=entries.slice(offset,offset+30);
  return {...safe,available:!!s,observedAt:s?.observedAt??null,total:entries.length,entries:page.map(b=>({...b,corrections:db.prepare('SELECT * FROM business_correction_154 WHERE business_id=? ORDER BY updated_at DESC LIMIT 20').all(b.businessId).map(c=>({...c,stale:c.fingerprint!==b.fingerprint}))}))};
 }
 if(!s)fail();validate(s);
 const now=new Date().toISOString(),business=s.entries.find(b=>b.businessId===input.businessId);
 if(!business||input.fingerprint!==business.fingerprint)fail();
 return tx(db,()=>{
  if(action==='correction-add'){
   if(!kinds.has(input.kind)||!text(input.proposal,500)||!text(input.evidenceRef,150)||!text(input.reason,500))fail();
   const id=randomUUID();
   db.prepare('INSERT INTO business_correction_154 VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,business.businessId,business.fingerprint,input.kind,input.proposal.trim(),input.evidenceRef.trim(),input.reason.trim(),'pending',1,now);
   db.prepare('INSERT INTO business_correction_audit_154(correction_id,actor,at,decision,reason,revision) VALUES(?,?,?,?,?,?)').run(id,actor,now,'pending',input.reason.trim(),1);
   return {...safe,id,revision:1,state:'pending'};
  }
  if(action==='correction-review'){
   const c=db.prepare('SELECT * FROM business_correction_154 WHERE id=? AND business_id=?').get(input.id,business.businessId);
   const state=input.decision;
   if(!c||c.revision!==input.expectedRevision||!['pending','hold','ready_for_existing_review'].includes(c.state)||!['hold','rejected','ready_for_existing_review'].includes(state)||!text(input.reason,500)||state===c.state)fail();
   // A stale proposal may be closed, never advanced.
   if(state==='ready_for_existing_review'&&(c.fingerprint!==business.fingerprint||!business.evidenceCurrent||!business.finalApproved||!business.publicationConsent||input.confirm!==true))fail();
   db.prepare('UPDATE business_correction_154 SET state=?,revision=revision+1,updated_at=? WHERE id=?').run(state,now,c.id);
   db.prepare('INSERT INTO business_correction_audit_154(correction_id,actor,at,decision,reason,revision) VALUES(?,?,?,?,?,?)').run(c.id,actor,now,state,input.reason.trim(),c.revision+1);
   return {...safe,id:c.id,revision:c.revision+1,state};
  }
  fail();
 });
}
module.exports={init,operate,validate,snapshot};
