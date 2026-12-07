'use strict';
// Import only the review projection, not passwords, payment credentials,
// original evidence, raw source records or live identity permissions.
const fs=require('node:fs'),path=require('node:path');
const {loadFinal,reconcile}=require('./reconcile-legacy-history.cjs');
const {FIELDS}=require('./export-legacy-business-history.cjs');
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const text=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const field=(d,k)=>d.fields?.[k]?.stringValue;
function prepare(x,digest){
 const report=reconcile(x,digest),ownerIds=new Set(report.owners.map(r=>r.uid)),emails=new Set(),subjects=new Set(),places=new Set(),subscriptionCodes=new Set(),byOwner=new Map();
 const addEmail=e=>{e=text(e,254).toLowerCase();if(e&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))emails.add(e);};
 for(const u of x.users){
  addEmail(u.email);
  for(const p of u.providerUserInfo)if(['google.com','apple.com','facebook.com'].includes(p.providerId)&&id(p.rawId))subjects.add(p.providerId+':'+p.rawId);
 }
 for(const n of Object.keys(FIELDS))for(const d of x.collections[n]){
  addEmail(field(d,'email'));addEmail(field(d,'ownerEmail'));
  for(const p of [field(d,'placeId'),field(d,'googlePlaceId')])if(typeof p==='string'&&p.length>0&&p.length<=512)places.add(p);
  if(n==='teyzaBilling'&&field(d,'paystackSubscriptionCode')){
   const c=field(d,'paystackSubscriptionCode');if(!/^SUB_[A-Za-z0-9_-]{4,128}$/.test(c))throw Error('Legacy subscription contract invalid');subscriptionCodes.add(c);
  }
  if(n==='teyzaSellerAccounts')byOwner.set(d.name.split('/').pop(),d);
 }
 const accounts=report.owners.filter(r=>r.seller).map(r=>{
  const d=byOwner.get(r.uid),u=x.users.find(u=>u.localId===r.uid);
  return {uid:r.uid,name:text(field(d||{},'shopName'),180)||text(field(d||{},'companyName'),180)||'Historical business',
   email:text(u?.email||field(d||{},'ownerEmail'),254),approvalStatus:text(field(d||{},'approvalStatus'),60),
   authMatched:r.authMatched,flags:r.flags,disposition:r.disposition};
 });
 return {schema:1,sourceSha256:digest,sourceReadTime:x.firestoreReadTime,authLookupCompletedAt:x.authLookupCompletedAt,
  totals:report.totals,ownerIds:[...ownerIds].sort(),emails:[...emails].sort(),subjects:[...subjects].sort(),places:[...places].sort(),subscriptionCodes:[...subscriptionCodes].sort(),accounts};
}
function main(){
 try{
  const folder=process.argv[2],file=process.argv[3];
  if(!path.isAbsolute(folder)||path.dirname(file)!==folder)throw Error();
  const {snapshot,digest}=loadFinal(folder),p=prepare(snapshot,digest);
  const b=Buffer.from(JSON.stringify(p));if(b.length>2000000)throw Error();
  try{fs.writeFileSync(file,b,{flag:'wx',mode:0o600});}finally{b.fill(0);}
  console.log('PRIVATE LEGACY REVIEW REGISTRY PREPARED: '+p.accounts.length+' SELLER RECORDS; NO ACCOUNT ACTIVATION');
 }catch{console.error('Historical registry preparation stopped; private source unchanged');process.exitCode=1;}
}
if(require.main===module)main();
module.exports={prepare};
