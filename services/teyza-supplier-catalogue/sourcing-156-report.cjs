'use strict';
const fs=require('node:fs'),{DatabaseSync}=require('node:sqlite');
const {screen}=require('./sourcing-156.cjs'),Q=require('./qualification.cjs'),C=require('./commercial.cjs');
const root='/var/lib/teyza-cj-pilot-144/staging/';
const M=require('./manager.cjs');
function main(){
 if(process.getuid()!==0||process.argv.length!==3||!/^cj-expanded-[a-f0-9-]{36}\.json$/.test(process.argv[2]))throw Error('Root and exact snapshot required');
 const file=process.argv[2],fd=fs.openSync(root+file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);let source;
 try{const s=fs.fstatSync(fd);if(!s.isFile()||(s.mode&0o077)||s.size>8000000)throw Error('Unsafe snapshot');source=M.parseSnapshot(file,fs.readFileSync(fd,'utf8'));}
 finally{fs.closeSync(fd);}
 const db=new DatabaseSync('/var/lib/teyza-supplier-manager/catalogue.sqlite',{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  if(db.prepare('SELECT state FROM source_status WHERE filename=?').get(file)?.state!=='accepted')throw Error('Snapshot not accepted');
  const policy=Q.load('/opt/teyza-supplier-admin-145/qualification-policy.json'),p=C.current(db,policy);
  const rows=[];
  for(const x of source){
   const row=db.prepare('SELECT data,review,price,observed FROM products WHERE key=?').get(x.key);
   if(!row||row.observed!==Date.parse(x.observedAt))continue;
   const d=JSON.parse(row.data),s=screen(d,{minStock:policy.minStock,maxDays:policy.internationalMaxDays,maxFreightBps:policy.maxShippingShareBps});rows.push({ref:d.key.slice(0,12),product:d.title,category:d.category,stock:d.stockQuantity,productUSD:d.unitCostCents/100,freightUSD:d.shipping.costCents/100,deliveryDays:d.shipping.estimatedDays,quotePostcode:d.shipping.postalCode,review:row.review,...s,pricingEvidenceRequired:true});
  }
  const recommended=rows.filter(x=>x.potential).sort((a,b)=>a.freightSharePercent-b.freightSharePercent||b.stock-a.stock);
  const counts={};for(const x of rows)for(const y of x.blockers)counts[y]=(counts[y]||0)+1;
  console.log(JSON.stringify({snapshot:file,imported:rows.length,logisticsShortlist:recommended.length,blockers:counts,policyRevision:p.revision,markupPercent:p.policy.defaultMarkupBps/100,paymentFeePercent:p.policy.paymentFeeBps/100,fixedFeeRand:p.policy.fixedFeeCents/100,publicationAllowed:false,orderable:false,shortlist:recommended.slice(0,12)},null,2));
  db.exec('COMMIT');
 }finally{db.close();}
}
try{main();}catch(e){console.error('Sourcing report unavailable; inspect private import status.');process.exitCode=1;}
