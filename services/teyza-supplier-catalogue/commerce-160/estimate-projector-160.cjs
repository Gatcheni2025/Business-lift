'use strict';
// Run as the existing root projection service. First preserve baseline previews
// and priced offers, then append optional explicitly non-orderable estimates.
// Build 159 ignores the additional top-level key and retains regular previews.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{projectEstimates}=require('./indicative-estimates.cjs');
const CODE='/opt/teyza-public-catalogue-151',OUTPUT='/var/lib/teyza-public-catalogue-151/catalogue.json';
const GRANT='/etc/teyza-public-estimates-160.json';
function readGrant(){
 const fd=fs.openSync(GRANT,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==0||(st.mode&0o077)||st.size>128000)throw Error('Unsafe estimate approval file');return JSON.parse(fs.readFileSync(fd,'utf8'));}
 finally{fs.closeSync(fd);}
}
function run(){
 const base=spawnSync('/usr/bin/node',[CODE+'/public-preview-157.cjs'],{stdio:'inherit',timeout:30000});
 if(base.status!==0)throw Error('Baseline projection failed');
 const baseline=JSON.parse(fs.readFileSync(OUTPUT,'utf8')),now=Date.now();
 if(!Number.isFinite(Date.parse(baseline.generatedAt))||now-Date.parse(baseline.generatedAt)>120000)throw Error('Baseline not current');
 let g;try{g=readGrant();}catch(e){if(e.code==='ENOENT')return;throw e;}
 const db=new DatabaseSync('/var/lib/teyza-supplier-manager/catalogue.sqlite',{readOnly:true});
 let estimates;try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const rows=db.prepare("SELECT key,fingerprint,review,data FROM products WHERE provider='cj' AND mode='live'").all().map(r=>({...r,data:JSON.parse(r.data)}));
  estimates=projectEstimates(baseline,g,rows,now);
  db.exec('COMMIT');
 }finally{db.close();}
 if(!estimates.length)return console.log('Indicative supplier price estimates: 0');
 const output={...baseline,indicativePublicationAllowed:true,indicativeOffers:estimates};
 const tmp=path.join(path.dirname(OUTPUT),'.estimate-'+randomUUID());
 try{fs.writeFileSync(tmp,JSON.stringify(output)+'\n',{flag:'wx',mode:0o644});fs.chmodSync(tmp,0o644);fs.renameSync(tmp,OUTPUT);}
 finally{fs.rmSync(tmp,{force:true});}
 console.log(JSON.stringify({indicativeOffers:estimates.length,distinctParents:new Set(estimates.map(x=>x.parentGroup)).size,orderable:false,importPending:true}));
}
if(require.main===module)try{run();}catch{console.error('Estimate projection stopped; baseline projection remains in place.');process.exitCode=1;}
