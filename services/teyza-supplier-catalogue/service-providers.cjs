'use strict';
const fs=require('node:fs'),M=require('./manager.cjs');
const types=new Set(['salon','barber','beauty_nails','tailoring','laundry','upholstery','car_wash','mechanic','tyre_repair','phone_repair','printing','cleaning','plumber','electrician','building','photography','catering','professional_services','tech_services','logistics','education_training','events','accommodation']);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v);
const dummy=v=>/test|dummy|mock|example|meva essentials|demonstration|sample store/i.test(v);
function validate(a,now=Date.now()){
 if(a?.schema!==1||a.source!=='canonical_approved_listing_snapshot'||a.publicationAllowed!==false||a.bookable!==false||typeof a.observedAt!=='string'||!Number.isFinite(Date.parse(a.observedAt))||Date.parse(a.observedAt)>now+5000||now-Date.parse(a.observedAt)>20*60*1000||!Array.isArray(a.entries)||a.entries.length>10000)throw Error('Canonical listing snapshot unavailable or expired');
 const seen=new Set();
 for(const p of a.entries){
  if(!uuid(p?.businessId)||seen.has(p.businessId)||!text(p.name,250)||dummy(p.name)||!types.has(p.businessType)||!text(p.area,100)||!text(p.province,80)||p.listingEligible!==true)throw Error('Invalid source provider');
  seen.add(p.businessId);
 }
 return a;
}
function read(file='/var/lib/teyza-service-providers-147/approved.json'){
 try{
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{const s=fs.fstatSync(fd);if(!s.isFile()||s.uid!==0||(s.mode&0o027)!==0||s.size>8*1024*1024)throw Error();return validate(JSON.parse(fs.readFileSync(fd,'utf8')));}
  finally{fs.closeSync(fd);}
 }catch{return null;}
}
function link(snapshot,id){
 if(!snapshot||!uuid(id))throw Error('Approved business not currently available');
 const p=snapshot.entries.find(x=>x.businessId===id);if(!p)throw Error('Approved business not currently available');return p;
}
function offer(raw){
 if(!raw||!['quote','fixed'].includes(raw.pricingMode)||!['request_only','appointment_request'].includes(raw.requestMode)||!text(raw.title,120)||!text(raw.coverage,160)||!text(raw.evidenceRef,160))throw Error('Invalid private service draft');
 if(raw.pricingMode==='fixed'&&(!Number.isSafeInteger(raw.priceCents)||raw.priceCents<1||raw.priceCents>100000000))throw Error('Invalid fixed price');
 if(raw.pricingMode==='quote'&&raw.priceCents!==null)throw Error('Quote request must not show a fixed price');
 // An admin reference is not owner consent or evidence of availability.
 return {title:raw.title.trim(),coverage:raw.coverage.trim(),pricingMode:raw.pricingMode,priceCents:raw.priceCents,requestMode:raw.requestMode,evidenceRef:raw.evidenceRef.trim(),ownerConsentVerified:false,publicationAllowed:false,bookable:false};
}
function candidateId(p){return M.hash(p.businessId+'\0'+p.businessType);}
module.exports={types,validate,read,link,offer,candidateId};
