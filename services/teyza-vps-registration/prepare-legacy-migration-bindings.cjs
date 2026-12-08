'use strict';
// Run ONLY on the administrator's Windows PC with the original accepted
// historical snapshot. Export hashes, never raw authentication subjects,
// email addresses, identity documents, or payment data.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {loadFinal,reconcile}=require('./reconcile-legacy-history.cjs');
const allowed=new Set(['google.com','apple.com','facebook.com']);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
function project(snapshot,digest){
 if(!/^[a-f0-9]{64}$/.test(digest))throw Error('Accepted source digest required');
 const report=reconcile(snapshot,digest),owners=new Map(report.owners.map(x=>[x.uid,x]));
 const keys=new Map();
 for(const u of snapshot.users){
  for(const p of u.providerUserInfo){
   if(!allowed.has(p.providerId)||!id(p.rawId))continue;
   const key=p.providerId+':'+p.rawId;
   if(!keys.has(key))keys.set(key,new Set());keys.get(key).add(u.localId);
  }
 }
 const bindings=[];
 for(const u of snapshot.users){
  const o=owners.get(u.localId);
  if(!o?.seller||!o.authMatched||!u.emailVerified||u.disabled||o.flags.some(x=>x!=='legacy_payment_review'))continue;
  const seen=new Set();
  for(const p of u.providerUserInfo){
   if(!allowed.has(p.providerId)||!id(p.rawId))continue;
   const key=p.providerId+':'+p.rawId;
   if(keys.get(key)?.size!==1||seen.has(key))continue;
   seen.add(key);bindings.push({historicalUid:u.localId,providerKeySha256:crypto.createHash('sha256').update(key).digest('hex')});
  }
 }
 bindings.sort((a,b)=>a.historicalUid.localeCompare(b.historicalUid)||a.providerKeySha256.localeCompare(b.providerKeySha256));
 return {schema:1,sourceSha256:digest,bindings};
}
function main(){
 try{
  const [folder,expected,out]=process.argv.slice(2);
  if(!folder||!out||!path.isAbsolute(folder)||!path.isAbsolute(out)||!/^[a-f0-9]{64}$/.test(expected))throw Error('Expected local source, digest and output file');
  const {snapshot,digest}=loadFinal(folder);
  if(digest!==expected)throw Error('Frozen registry digest mismatch');
  const p=project(snapshot,digest);
  if(!p.bindings.length||p.bindings.length>5000)throw Error('No valid bindings or unexpected count');
  fs.writeFileSync(out,JSON.stringify(p),{flag:'wx',mode:0o600});
  console.log('VERIFIED PRIVATE MIGRATION BINDINGS: '+p.bindings.length+'; NO RAW SUBJECTS OR PAYMENT DATA EXPORTED');
 }catch{console.error('STOPPED: original accepted source or private output not verified');process.exitCode=1;}
}
if(require.main===module)main();
module.exports={project};
