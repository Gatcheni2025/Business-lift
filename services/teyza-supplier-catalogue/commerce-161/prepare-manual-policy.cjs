'use strict';
const fs=require('node:fs'),{DatabaseSync}=require('node:sqlite'),{parseLogisticsEvidence}=require('./cj-provider-acceptance.cjs'),{needsBrandReview}=require('./merchandise-preview.cjs');
const DB='/var/lib/teyza-supplier-manager/catalogue.sqlite',E='/etc/teyza-public-estimates-160.json',G='/etc/teyza-public-preview-157.json';
const norm=x=>typeof x==='string'&&/^[A-Za-z0-9{}_.-]{1,200}$/.test(x)?x.toLowerCase().replace(/[{}-]/g,''):null;
function privateFile(file,max,owner){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const s=fs.fstatSync(fd);if(!s.isFile()||(s.mode&0o077)||s.size>max||(owner!==undefined&&s.uid!==owner))throw Error('Unsafe evidence file');return fs.readFileSync(fd,'utf8');}finally{fs.closeSync(fd);}
}
function initialPolicy({records,estimate,preview,lookup,now=Date.now()}){
 if(estimate?.enabled!==true||preview?.enabled!==true||!Array.isArray(estimate.entries)||!Array.isArray(preview.entries))throw Error('Catalogue permission missing');
 const grants=new Map(estimate.entries.map(e=>[e.key,e])),pictures=new Map(preview.entries.map(e=>[e.key,e])),offers=[],rejected={};const expiry=now+36*3600000;
 const deny=why=>{rejected[why]=(rejected[why]??0)+1;};
 for(const r of records){
  const e=grants.get(r.key),g=pictures.get(r.key),current=lookup(r.key);
  if(!e||!g||!current||current.fingerprint!==e.fingerprint||current.fingerprint!==g.fingerprint||['hold','rejected'].includes(current.review)){deny('grant_or_fingerprint');continue;}
  const p=JSON.parse(current.data),until=Math.min(Date.parse(e.expiresAt),Date.parse(g.expiresAt),expiry);
  if(!Number.isFinite(until)||until<=now||p.provider!=='cj'||p.mode!=='live'||p.vendorId!==r.vendorId||p.sku!==r.sku||p.currency!=='USD'||!Number.isSafeInteger(p.stockQuantity)||p.stockQuantity<10){deny('identity_or_grant_expiry');continue;}
  if(needsBrandReview(p.title)){deny('brand_review');continue;}
  if(/child|educational toy|eyebrow|sunscreen|tanning|prank|dental|denture|wig ornament/i.test(p.title)){deny('additional_product_review');continue;}
  if(!Number.isSafeInteger(p.unitCostCents)||p.unitCostCents<100){deny('low_value_single_unit');continue;}
  const w=r.currentVerifiedStock?.find(x=>x.directStock>=10&&norm(x.stockId)&&norm(x.stockId)===norm(x.storageId));
  if(!w||r.shipping?.carrier!=='CJPacket Ordinary'){deny('warehouse_or_carrier');continue;}
  // Retain identity of the selected original warehouse and carrier only.
  // No historic freight prices, timing, stock or supplier cost reused in quotes.
  offers.push({id:r.key,fingerprint:current.fingerprint,vendorId:p.vendorId,parentId:r.parentId,sku:p.sku,title:p.title,category:p.category,stockId:w.stockId,warehouseStorageId:w.storageId,carrier:r.shipping.carrier,approved:true,expiresAt:new Date(until).toISOString()});
 }
 return {policy:{schema:1,enabled:true,mode:'manual_live',resaleAndImageRights:true,teyzaCoversImportOverageAndReturns:true,automaticSupplierDebits:false,fxBudgetCentsPerUsd:1900,marginBps:2500,feeBps:334,fixedFeeCents:115,dailyOrderLimit:10,maxOrderCents:300000,expiresAt:new Date(expiry).toISOString(),offers},rejected};
}
if(require.main===module)try{
 if(process.getuid()!==0||process.argv.length!==4)throw Error('Root preparation required');
 const records=parseLogisticsEvidence(privateFile(process.argv[2],1024*1024)),estimate=JSON.parse(privateFile(E,128000,0)),preview=JSON.parse(privateFile(G,128000,0)),db=new DatabaseSync(DB,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const q=db.prepare('SELECT fingerprint,review,data FROM products WHERE key=?'),r=initialPolicy({records,estimate,preview,lookup:k=>q.get(k)});
  db.exec('COMMIT');
  if(!r.policy.offers.length)throw Error('No approved current manual order candidates');
  fs.writeFileSync(process.argv[3],JSON.stringify(r.policy)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({manualCheckoutCandidates:r.policy.offers.length,distinctParents:new Set(r.policy.offers.map(x=>x.parentId)).size,withheld:r.rejected,dailyOrderLimit:r.policy.dailyOrderLimit,automaticSupplierDebits:false}));
 }finally{db.close();}
}catch(e){console.error('Manual checkout policy preparation stopped: '+e.message);process.exitCode=1;}
module.exports={initialPolicy};
