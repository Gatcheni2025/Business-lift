'use strict';
const fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const M=require('./manager.cjs'),Q=require('./qualification.cjs'),C=require('./commercial.cjs');
const DB='/var/lib/teyza-supplier-manager/catalogue.sqlite';
function report(db,result,existing,now=Date.now()){
 const state=C.current(db,existing),policy=C.qualification(db,existing),products=[];
 const rows=db.prepare("SELECT * FROM products WHERE provider='cj' AND mode='live' ORDER BY key").all();
 const checked=new Map(result.results.map(r=>[r.key,r]));
 for(const row of rows){
  const p=JSON.parse(row.data),observation=checked.get(row.key),status=observation?.reason||'not_checked';
  const refreshed=status==='refreshed'&&row.observed>=Date.parse(result.startedAt)&&row.observed===Date.parse(observation.observedAt);
  if(!refreshed){
   products.push({product:p.title,ref:row.key.slice(0,12),refresh:status==='refreshed'?'snapshot_not_imported_or_superseded':status,qualified:false});
   continue;
  }
  const price=row.price?JSON.parse(row.price):null;
  const q=Q.evaluate(p,price,policy,now);
  const blockers=[...q.blockers,...q.warnings];
  if(row.review!=='prepared')blockers.push('admin_preparation_required');
  if(price&&(price.paymentFeeBps!==state.policy.paymentFeeBps||price.fixedFeeCents!==state.policy.fixedFeeCents))blockers.push('current_fee_policy_required');
  products.push({product:p.title,ref:row.key.slice(0,12),refresh:'refreshed',stock:p.stockQuantity,productUSD:p.unitCostCents/100,freightUSD:p.shipping.costCents/100,deliveryDays:p.shipping.estimatedDays,quotePostcode:p.shipping.postalCode,suggestedMarkupPercent:q.suggestedMarkupBps/100,
   preparedRetailZAR:price?price.retailCents/100:null,qualified:blockers.length===0,blockers});
 }
 return {privateReview:true,policyRevision:state.revision,supplierMarkupPercent:state.policy.defaultMarkupBps/100,sellerCommissionPercent:state.policy.sellerCommissionBps/100,serviceCommissionPercent:state.policy.serviceCommissionBps/100,paymentFeePercent:state.policy.paymentFeeBps/100,fixedFeeRand:state.policy.fixedFeeCents/100,
  total:rows.length,refreshed:products.filter(p=>p.refresh==='refreshed').length,commerciallyQualified:products.filter(p=>p.qualified).length,snapshotAccepted:result.snapshotAccepted===true,
  publicationAllowed:false,orderable:false,liveCollectionEnabled:false,
  stillRequired:['verified_resale_and_image_rights','confirmed_landed_cost_and_comparable_market_prices','operator_publication_approval','physical_device_acceptance','live_address_specific_checkout_returns_and_fulfilment'],
  products};
}
function main(){
 const mode=process.argv[2],db=new DatabaseSync(DB,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  if(mode==='targets'){
   const rows=db.prepare("SELECT data FROM products WHERE provider='cj' AND mode='live' ORDER BY key").all();
   if(!rows.length||rows.length>30)throw Error('Expected 1–30 existing CJ live candidates');
   console.log(JSON.stringify(rows.map(r=>{const p=JSON.parse(r.data);return {vendorId:p.vendorId,sku:p.sku};})));
  }else if(mode==='report'){
   const f=process.argv[3],start=process.argv[4],fd=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
   let r;
   try{const st=fs.fstatSync(fd);if(!st.isFile()||st.size>65536||(st.mode&0o077))throw Error('Unsafe refresh report');r=JSON.parse(fs.readFileSync(fd,'utf8'));}finally{fs.closeSync(fd);}
   if(!Array.isArray(r.results)||r.results.length>30||!/^cj-expanded-[a-f0-9-]{36}\.json$/.test(r.snapshot)||!Number.isFinite(Date.parse(start)))throw Error('Invalid result');
   const source=db.prepare('SELECT state FROM source_status WHERE filename=?').get(r.snapshot);
   if(source?.state!=='accepted')throw Error('Private manager has not accepted refreshed snapshot');
   console.log(JSON.stringify(report(db,{...r,startedAt:start,snapshotAccepted:true},Q.load('/opt/teyza-supplier-admin-145/qualification-policy.json')),null,2));
  }else throw Error('Invalid mode');
  db.exec('COMMIT');
 }finally{db.close();}
}
if(require.main===module)main();
module.exports={report};
