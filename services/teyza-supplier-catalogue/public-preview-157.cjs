'use strict';
// An isolated, read-only public projection. No merchant policy, payment,
// order, supplier purchasing, inventory write or credential access.
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const M=require('./manager.cjs'),Q=require('./qualification.cjs'),C=require('./commercial.cjs'),A=require('./catalogue.cjs');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const safeInt=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const ref=x=>typeof x==='string'&&x.trim().length>=4&&x.length<=200;
const empty=(now=Date.now())=>({schema:1,scope:'public_supplier_catalogue',generatedAt:new Date(now).toISOString(),publicationAllowed:false,orderable:false,entries:[]});
const media=/^[a-f0-9]{64}\.(?:jpg|jpeg|png|webp)$/;
function approvals(raw){
 if(!exact(raw,['schema','enabled','entries'])||raw.schema!==1||typeof raw.enabled!=='boolean'||!Array.isArray(raw.entries)||raw.entries.length>500)throw Error('Invalid publication policy');
 const out=new Map();
 for(const e of raw.entries){
  if(!exact(e,['key','fingerprint','priceHash','policyRevision','imageFile','resaleEvidence','imageRightsEvidence','returnsEvidence','importCostEvidence','expiresAt'])||
    !hex(e.key)||!hex(e.fingerprint)||!hex(e.priceHash)||!safeInt(e.policyRevision,0,1000000000)||
    typeof e.imageFile!=='string'||!media.test(e.imageFile)||!ref(e.resaleEvidence)||!ref(e.imageRightsEvidence)||
    !ref(e.returnsEvidence)||!ref(e.importCostEvidence)||typeof e.expiresAt!=='string'||!Number.isFinite(Date.parse(e.expiresAt))||out.has(e.key))throw Error('Invalid publication approval');
  out.set(e.key,e);
 }
 return {enabled:raw.enabled,entries:out};
}
function project(db,raw,{now=Date.now(),policy=Q.rules(),imageExists=()=>false}={}){
 const grant=approvals(raw);
 if(!grant.enabled)return empty(now);
 const state=C.current(db,policy),qualified=C.qualification(db,policy);
 const result=empty(now);
 for(const a of grant.entries.values()){
  const row=db.prepare('SELECT * FROM products WHERE key=?').get(a.key);
  if(!row||row.review!=='prepared'||!['live','approved_feed'].includes(row.mode)||row.fingerprint!==a.fingerprint||!row.price||
     M.hash(row.price)!==a.priceHash||a.policyRevision!==state.revision||Date.parse(a.expiresAt)<=now||!imageExists(a.imageFile))continue;
  const p=JSON.parse(row.data),price=JSON.parse(row.price);
  if(p.key!==a.key||p.mode!==row.mode||p.provider!==row.provider||
    !A.retailCategory(p.category+' '+p.title)||/\b(dummy|test product|example listing|mockup)\b/i.test(p.title)||
    Q.evaluate(p,price,qualified,now).state!=='recommended'||
    price.paymentFeeBps!==state.policy.paymentFeeBps||price.fixedFeeCents!==state.policy.fixedFeeCents||
    price.quotePostalCode!==p.shipping?.postalCode||price.currency!=='ZAR'||
    !safeInt(price.fxCents,1,100000)||(p.currency==='ZAR'&&price.fxCents!==100)||!safeInt(price.extraCents,0,100000000)||p.shipping.quantity!==1)continue;
  // The prepared retail total includes the quoted freight, landed extras,
  // markup and payment fee estimate. Split the delivery/landed component
  // exactly once; the merchandise subtotal is a scoped estimate.
  const freight=Number((BigInt(p.shipping.costCents)*BigInt(price.fxCents)+99n)/100n);
  const delivery=freight+price.extraCents,subtotal=price.retailCents-delivery;
  const expectedLanded=Number((BigInt(p.unitCostCents+p.shipping.costCents)*BigInt(price.fxCents)+99n)/100n)+price.extraCents;
  if(price.landedCents!==expectedLanded||!safeInt(subtotal,1,100000000)||!safeInt(delivery,0,100000000)||price.retailCents>100000000||
    A.proposedRetailCents({landedCents:expectedLanded,markupBps:price.markupBps,paymentFeeBps:price.paymentFeeBps,fixedFeeCents:price.fixedFeeCents})!==price.retailCents)continue;
  const times=[p.observedAt,p.shipping.quotedAt,price.pricedAt,row.reviewed_at,price.benchmark?.observedAt].map(Date.parse);
  if(times.some(t=>!Number.isFinite(t)||t>now+120000||now-t>=86400000))continue;
  const valid=Math.min(...times.map(t=>t+86400000),Date.parse(a.expiresAt),now+15*60000);
  if(valid<=now)continue;
  result.entries.push({id:p.key,title:p.title,category:p.category,source:'approved_supplier',
   imageUrl:'https://teyza.co.za/supplier-catalogue-images/'+a.imageFile,
   currency:'ZAR',priceCents:subtotal,deliveryCents:delivery,totalCents:price.retailCents,
   postalCode:p.shipping.postalCode,estimatedDays:p.shipping.estimatedDays.replace(/\s+/g,''),
   quantity:1,published:true,orderable:false,validUntil:new Date(valid).toISOString()});
 }
 result.publicationAllowed=result.entries.length>0;
 return result;
}

// Explicit browse-only approvals: no price, delivery promise, order, or payment.
function previewApprovals(raw){
 if(!exact(raw,['schema','enabled','entries'])||raw.schema!==1||typeof raw.enabled!=='boolean'||!Array.isArray(raw.entries)||raw.entries.length>100)throw Error('Invalid preview policy');
 const entries=new Map();
 for(const e of raw.entries){
  if(!exact(e,['key','fingerprint','imageFile','listingEvidence','imageRightsEvidence','expiresAt'])||
    !hex(e.key)||!hex(e.fingerprint)||typeof e.imageFile!=='string'||!media.test(e.imageFile)||!ref(e.listingEvidence)||!ref(e.imageRightsEvidence)||
    typeof e.expiresAt!=='string'||!Number.isFinite(Date.parse(e.expiresAt))||entries.has(e.key))throw Error('Invalid preview approval');
  entries.set(e.key,e);
 }
 return {enabled:raw.enabled,entries};
}
function projectPreviews(db,raw,{now=Date.now(),policy=Q.rules(),imageExists=()=>false,excludedIds=[]}={}){
 const grant=previewApprovals(raw),out=[],excluded=new Set(excludedIds);
 if(!grant.enabled)return out;
 for(const a of grant.entries.values()){
  if(excluded.has(a.key)||Date.parse(a.expiresAt)<=now||!imageExists(a.imageFile))continue;
  const row=db.prepare('SELECT * FROM products WHERE key=?').get(a.key);
  if(!row||!['live','approved_feed'].includes(row.mode)||row.fingerprint!==a.fingerprint||['hold','rejected'].includes(row.review))continue;
  const p=JSON.parse(row.data);
  if(p.key!==a.key||p.provider!==row.provider||p.mode!==row.mode||
   !A.retailCategory(p.category+' '+p.title)||/\\b(dummy|test product|example listing|mockup)\\b/i.test(p.title)||
   !safeInt(p.stockQuantity,policy.minStock,1000000000)||!M.isFresh(p.observedAt,now)||!p.shipping||
   !M.isFresh(p.shipping.quotedAt,now)||!safeInt(p.shipping.maximumDays,1,p.currency==='USD'?policy.internationalMaxDays:policy.localMaxDays))continue;
  const valid=Math.min(Date.parse(p.observedAt)+86400000,Date.parse(p.shipping.quotedAt)+86400000,Date.parse(a.expiresAt),now+15*60000);
  if(valid<=now)continue;
  out.push({id:p.key,title:p.title,category:p.category,source:'approved_supplier_preview',
    imageUrl:'https://teyza.co.za/supplier-catalogue-images/'+a.imageFile,
    published:true,orderable:false,validUntil:new Date(valid).toISOString()});
 }
 return out;
}
function readProtected(file,max=128000){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==0||(st.mode&0o022)||st.size>max)throw Error('Unsafe publication policy');return JSON.parse(fs.readFileSync(fd,'utf8'));}
 finally{fs.closeSync(fd);}
}
function atomic(file,value){
 const temp=path.join(path.dirname(file),'.catalogue-'+process.pid+'-'+require('node:crypto').randomBytes(6).toString('hex'));
 try{fs.writeFileSync(temp,JSON.stringify(value)+'\n',{mode:0o644,flag:'wx'});fs.chmodSync(temp,0o644);fs.renameSync(temp,file);}
 finally{fs.rmSync(temp,{force:true});}
}
function exportPublic(){
 const root='/var/lib/teyza-public-catalogue-151',filename=root+'/catalogue.json';
 let db;
 try{
  const grant=readProtected('/etc/teyza-public-catalogue-151.json');
  const safe=approvals(grant);
  let preview={schema:1,enabled:false,entries:[]};
  try{preview=readProtected('/etc/teyza-public-preview-157.json');}catch(e){if(e.code!=='ENOENT')throw e;}
  const previewSafe=previewApprovals(preview);
  if(!safe.enabled&&!previewSafe.enabled){atomic(filename,empty());return console.log(JSON.stringify({published:0,previews:0,orderable:false}));}
  db=new DatabaseSync('/var/lib/teyza-supplier-manager/catalogue.sqlite',{readOnly:true});
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const policy=Q.load('/opt/teyza-supplier-admin-145/qualification-policy.json');
  const imageExists=name=>{
    try{const st=fs.lstatSync(root+'/images/'+name);return st.isFile()&&!st.isSymbolicLink()&&st.uid===0&&(st.mode&0o022)===0&&st.size>0&&st.size<=8*1024*1024&&M.hash(fs.readFileSync(root+'/images/'+name))===name.split('.')[0];}catch{return false;}
   };
  const snap=project(db,grant,{policy,imageExists});
  const previews=projectPreviews(db,preview,{policy,imageExists,excludedIds:snap.entries.map(e=>e.id)});
  if(previews.length){snap.previewPublicationAllowed=true;snap.previews=previews;}
  db.exec('COMMIT');atomic(filename,snap);
  console.log(JSON.stringify({published:snap.entries.length,previews:previews.length,orderable:false}));
 }catch(e){atomic(filename,empty());console.error('Public catalogue cleared: projection or policy unavailable');process.exitCode=1;}
 finally{db?.close();}
}
if(require.main===module)exportPublic();
module.exports={project,approvals,empty,projectPreviews,previewApprovals};
