'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{projectMerchandise}=require('./merchandise-preview.cjs');
const CODE='/opt/teyza-public-catalogue-151',OUTPUT='/var/lib/teyza-public-catalogue-151/catalogue.json';
const GRANT='/etc/teyza-public-estimates-160.json',POLICY='/etc/teyza-supplier-manual-policy-161.json';
function grant(){
 const fd=fs.openSync(GRANT,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==0||(st.mode&0o077)||st.size>128000)throw Error('Unsafe merchandise approval file');return JSON.parse(fs.readFileSync(fd,'utf8'));}
 finally{fs.closeSync(fd);}
}
function policy(){
 try{
  const fd=fs.openSync(POLICY,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==0||(st.mode&0o027)||st.size>1024*1024)throw Error('Unsafe manual policy');return JSON.parse(fs.readFileSync(fd,'utf8'));}finally{fs.closeSync(fd);}
 }catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function run(){
 const base=spawnSync('/usr/bin/node',[CODE+'/public-preview-157.cjs'],{stdio:'inherit',timeout:30000});
 if(base.status!==0)throw Error('Baseline projection failed');
 const baseline=JSON.parse(fs.readFileSync(OUTPUT,'utf8')),now=Date.now();
 if(!Number.isFinite(Date.parse(baseline.generatedAt))||now-Date.parse(baseline.generatedAt)>120000)throw Error('Baseline not current');
 const g=grant(),db=new DatabaseSync('/var/lib/teyza-supplier-manager/catalogue.sqlite',{readOnly:true});
 let output;try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const rows=db.prepare("SELECT key,fingerprint,review,data FROM products WHERE provider='cj' AND mode='live'").all().map(r=>({...r,data:JSON.parse(r.data)}));
  output=projectMerchandise(baseline,g,rows,now,policy());
  db.exec('COMMIT');
 }finally{db.close();}
 const tmp=path.join(path.dirname(OUTPUT),'.merchandise-'+randomUUID());
 try{fs.writeFileSync(tmp,JSON.stringify(output)+'\n',{flag:'wx',mode:0o644});fs.chmodSync(tmp,0o644);fs.renameSync(tmp,OUTPUT);}
 finally{fs.rmSync(tmp,{force:true});}
 console.log(JSON.stringify({merchandisePricedVariants:output.merchandiseOffers?.length??0,distinctParents:new Set(output.merchandiseOffers?.map(x=>x.parentGroup)??[]).size,manualCheckoutCandidates:output.merchandiseOffers?.filter(x=>x.checkoutCandidate).length??0,cachedFreightPublished:false}));
}
if(require.main===module)try{run();}catch{console.error('Merchandise projection stopped; no customer freight or checkout price generated.');process.exitCode=1;}
