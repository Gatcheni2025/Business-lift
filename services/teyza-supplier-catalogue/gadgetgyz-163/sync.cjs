'use strict';
// Full authenticated GadgetGyz CSV, private inventory and independently bounded browse-only feed.
// No supplier order calls, Paystack, user addresses, other provider edits or credentials in output.
const fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {parseCSV,cents,retailCategory}=require('../catalogue.cjs');
const M=require('../manager.cjs');
const HASH=s=>createHash('sha256').update(s).digest('hex');
const REQUIRED=['sku','name','description','category','price','regular_price','currency','stock_status','stock_quantity','image','permalink','type'];
const MAX_BYTES=32*1024*1024,MAX_ROWS=18000,MIN_ROWS=100;
const RESTRICTED=/\b(grocer(?:y|ies)?|spaza|food|beverage|alcohol|tobacco|nicotine|vape|cbd|cannabis|pharma(?:cy|ceutical)?|medicine|medication|supplement|firearm|ammunition|weapon|explosive|pesticide|adult|sexual|counterfeit|surveillance|spy|hidden camera|rf jammer|signal jammer|laser weapon)\b/i;
const CLAIM=/\b(cure|therapeutic|medical device|blood pressure|blood glucose|glucose monitor|dental implant|anti virus treatment)\b/i;
// Category translation uses provider categories first, not a blanket "electronics" fallback.
const GROUPS=[
 ['Pet accessories',/pet |pet$|grooming kit.*pet/i],
 ['Automotive accessories',/automotive|vehicle|car chargers|car mount|car accessory|car accessories|dash cam|car care/i],
 ['Beauty and hair',/beauty|grooming|hair care|hair styling|hair curl|hair dryer|personal care/i],
 ['Arts & crafts',/craft|sewing|fabric repair|art supplies/i],
 ['Stationery and office supplies',/stationery|ruler|pen(s|cil)?\b|whiteboard|blackboard|chalk|bulletin|info boards|educational boards|notice board|drawing pins|label| laminat|laminat|binding|paper|document|office supplies|desk mat|wall signs|photoluminescent|signs|magnetic |magnet|eraser|file folder|clipboard|badge holder|stapler|office board/i],
 ['Sport and outdoor',/sport|fitness|camping|outdoor|exercise|cycling/i],
 ['Fashion and clothing',/fashion|apparel|clothing|footwear|shoe|slipper/i],
 ['Bags and travel',/bags|backpacks|luggage|sleeves|travel accessories/i],
 ['Jewellery and watches',/jewellery|jewelry|watches|smart watch/i],
 ['Tools and hardware',/tools|hardware|screw|fastener|clamp|bracket|conduit|electrical supplies|hand tools|cable ties|cable management|drill|measuring tools|solder|mounting|workbench/i],
 ['Electronics and computers',/network|comput|cpu\b|gpu\b|graphic[s]? card|motherboard|gaming|router|mesh|switch|extender|access point|wireless|wifi|wi-fi|fibre|fiber|cable|adapter|adaptor|display|hdmi|usb|connector|plug|charger|power bank|power suppl|power station|solar|inverter|ups\b|battery|power|peripheral|laptop|notebook|desktop|monitor|case fan|cooler|chassis|memory|ram\b|sdram|ssd|hdd|hard drive|storage|enclosure|hub|dock|keyboard|mouse|mice|headset|headphone|speaker|earphone|in-ears|over-ears|audio|microphone|amplifier|camera|tablet|phone|smart home|smart light|printer|3d print|projector|barcode|scanner|touchscreen|webcam|graphics|keycaps|controller|joystick|playseat|processor|toner|cartridge|electronics|sfp|transceiver|patch panel|rackmount|workstation/i],
 ['Home and living',/appliance|home|furniture|decor|lighting|kitchen|household|bathroom|cleaning|vacuum|linen|bedding|curtain|tile|wall art|garden|fan|heater|clock|humidifier|air purifier|coffee|mop|broom|bin\b|storage/i],
 ['Toys and kids',/toy|educational games|kids|children|baby accessories/i],
];
function clean(v,max){if(typeof v!=='string')return '';v=v.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();return v.length<=max?v:'';}
function urlOk(v,kind){try{const u=new URL(v);return u.protocol==='https:'&&u.hostname==='gadgetgyz.com'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.href.length<=1800&&(kind==='image'?u.pathname.startsWith('/wp-content/uploads/')&&/\.(jpe?g|png|webp)$/i.test(u.pathname)&&!/placeholder|no-image|awaiting-image/i.test(u.pathname):u.pathname.startsWith('/shop/'))?u.href:null;}catch{return null;}}
function group(cat,title){for(let [g,re] of GROUPS)if(re.test(cat))return g;
 // Generic "Best Products", "All Products" etc require an explicit title-derived class.
 for(let [g,re] of GROUPS)if(re.test(title))return g;
 return null;}
function safeCents(s){return cents(s);}
function preprocess(csv,{now=Date.now(),minRows=MIN_ROWS,previousCount=0}={}){
 const {headers,rows}=parseCSV(csv); // current actual 6 MB; retain parser's existing safe body limit.
 if(headers.length!==REQUIRED.length||REQUIRED.some(h=>!headers.includes(h)))throw Error('GadgetGyz CSV schema differs; no publication');
 if(rows.length<minRows||rows.length>MAX_ROWS||previousCount&&rows.length<Math.ceil(previousCount*0.65))throw Error('Unverified completeness; no publication');
 // The authenticated Product Feed explicitly lists all priced, available SKUs; only the completed response authorizes removal.
 const identity=new Map(),hold={},review=[],publicRows=[],candidates=[],observedAt=new Date(now).toISOString(),validUntil=new Date(now+30*60*1000).toISOString();
 for(const x of rows){const sku=clean(x.sku,200);if(sku)identity.set(sku,(identity.get(sku)||0)+1);}
 const deny=(x,reason)=>{hold[reason]=(hold[reason]||0)+1;review.push({sku:clean(x.sku,200),name:clean(x.name,300),category:clean(x.category,500),reason});};
 for(const x of rows){
  const sku=clean(x.sku,200),title=clean(x.name,300),cat=clean(x.category,360),imageUrl=urlOk(x.image,'image'),productUrl=urlOk(x.permalink,'product');
  if(!sku||identity.get(sku)!==1){deny(x,'missing_or_duplicate_sku');continue;}
  if(x.type!=='simple'){deny(x,'variable_parent_needs_exact_variant');continue;}
  if(x.stock_status!=='instock'||!/^\d{1,9}$/.test(x.stock_quantity)||Number(x.stock_quantity)<1){deny(x,'no_positive_numeric_stock');continue;}
  if(x.currency!=='ZAR'||!safeCents(x.price)||!safeCents(x.regular_price)||safeCents(x.price)>safeCents(x.regular_price)){deny(x,'invalid_wholesale_or_reference_price');continue;}
  if(!title||!cat||/[<>]/.test(title+cat)||RESTRICTED.test(cat+' '+title)||CLAIM.test(cat+' '+title)||/\b(dummy|test product|example listing|mockup)\b/i.test(title)){deny(x,'category_or_claim_review');continue;}
  if(!imageUrl||!productUrl){deny(x,'missing_or_unusable_image_or_listing');continue;}
  const g=group(cat,title),category=g?g+' / '+cat:null;
  if(!category||category.length>500||!retailCategory(category+' '+title)){deny(x,'unclassified_category');continue;}
  const cost=safeCents(x.price),retail=safeCents(x.regular_price),quantity=Number(x.stock_quantity);
  const p={id:HASH('gadgetgyz\0'+sku),provider:'gadgetgyz',sourceMode:'approved_feed',vendorId:sku,sku,title,category,imageUrl,unitCostCents:cost,currency:'ZAR',stockQuantity:quantity,stockCapped:false,shipping:null,shippingStatus:'not_confirmed',observedAt,state:'review_required',orderable:false,publicationAllowed:false};
  candidates.push(p);
  // Match supplier reference headline price, not a double discount; don't promise a delivered price.
  // 3.34% + R1.15 gateway estimate; require at least R5 before overhead/delivery/returns, not a profit guarantee.
  const contribution=retail-cost-Math.ceil(retail*334/10000)-115;
  if(retail>10000000||contribution<500){deny(x,'price_or_margin_review');continue;}
  if(quantity<10){deny(x,'below_launch_stock_threshold');continue;}
  publicRows.push({id:HASH('gadgetgyz-public\0'+sku),title,category,imageUrl,priceCents:retail,currency:'ZAR',published:true,orderable:false,source:'gadgetgyz_domestic_browse',priceScope:'item_only_delivery_unconfirmed',validUntil});
  review.push({sku,title,category,unitCostCents:cost,referenceRetailCents:retail,quantity,contributionBeforeOtherCostsCents:contribution,reason:'browse_eligible'});
 }
 // Publish cheaper candidates first, evenly spread among real departments for initial Home merchandising.
 const buckets=new Map();for(const p of publicRows){const g=p.category.split(' / ')[0]; if(!buckets.has(g))buckets.set(g,[]);buckets.get(g).push(p);}
 for(const b of buckets.values())b.sort((a,b)=>a.priceCents-b.priceCents||a.title.localeCompare(b.title));
 const ordered=[];while(buckets.size){for(const [g,b] of buckets){ordered.push(b.shift());if(!b.length)buckets.delete(g);}}
 return {observedAt,validUntil,received:rows.length,candidates,review,hold,public:{schema:1,scope:'gadgetgyz_domestic_browse',generatedAt:observedAt,validUntil,checkoutEnabled:false,orderable:false,currency:'ZAR',entries:ordered},counts:{received:rows.length,sourceUniqueSKU:identity.size,privateCandidates:candidates.length,browseEligible:ordered.length,withheld:hold}};
}
function atomic(file,bytes,mode){const t=file+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(t,bytes,{mode,flag:'wx'});fs.chmodSync(t,mode);fs.renameSync(t,file);}finally{try{fs.unlinkSync(t);}catch(e){if(e.code!=='ENOENT')throw e;}}}
function lastCount(file){try{const x=JSON.parse(fs.readFileSync(file));return Number.isSafeInteger(x.received)&&x.received>0?x.received:0;}catch(e){if(e.code==='ENOENT')return 0;throw Error('Previous feed metadata invalid');}}
function ingestComplete(db, batch,rawDigest){
 // Stock withdrawal is scoped strictly to GadgetGyz; the original manager's CJ/Cobra behavior is not changed.
 // Keep held records for history but remove availability/price at the moment of a verified complete replacement.
 const timestamp=Date.parse(batch.observedAt),keys=new Set();let changed=0,withdrawn=0;
 db.exec('BEGIN IMMEDIATE');
 try{
  for(const p of batch.candidates){
   const n=M.normalize(p,'gadgetgyz','approved_feed');keys.add(n.key);
   const material={...n,observedAt:undefined,shipping:null};
   const fingerprint=M.hash(JSON.stringify(material));
   const prev=db.prepare('SELECT observed,fingerprint FROM products WHERE key=?').get(n.key);
   if(prev&&prev.observed>timestamp)throw Error('Newer stock observation exists');
   if(prev&&prev.observed===timestamp&&prev.fingerprint!==fingerprint)throw Error('Conflicting observation');
   db.prepare(`INSERT INTO products(key,provider,mode,observed,fingerprint,data) VALUES(?,?,?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET observed=excluded.observed,fingerprint=excluded.fingerprint,data=excluded.data,review=CASE WHEN products.fingerprint=excluded.fingerprint THEN products.review ELSE 'pending' END,price=CASE WHEN products.fingerprint=excluded.fingerprint THEN products.price ELSE NULL END,reviewed_at=CASE WHEN products.fingerprint=excluded.fingerprint THEN products.reviewed_at ELSE NULL END`).run(n.key,n.provider,n.mode,timestamp,fingerprint,JSON.stringify(n));
   if(!prev||prev.fingerprint!==fingerprint){db.prepare('INSERT INTO audit(product_key,at,action,details) VALUES(?,?,?,?)').run(n.key,batch.observedAt,prev?'material_change':'new_candidate',JSON.stringify({fingerprint}));changed++;}
  }
  for(const row of db.prepare("SELECT key,observed,fingerprint,data FROM products WHERE provider='gadgetgyz' AND mode='approved_feed'").all()){
   if(keys.has(row.key))continue;
   if(row.observed>timestamp)throw Error('Newer stock observation exists');
   const old=JSON.parse(row.data);
   if(old.stockQuantity===0)continue;
   const n={...old,stockQuantity:0,observedAt:batch.observedAt,shipping:null};
   const fingerprint=M.hash(JSON.stringify({...n,observedAt:undefined}));
   db.prepare("UPDATE products SET observed=?,fingerprint=?,data=?,review='hold',price=NULL,reviewed_at=NULL WHERE key=?").run(timestamp,fingerprint,JSON.stringify(n),row.key);
   db.prepare('INSERT INTO audit(product_key,at,action,details) VALUES(?,?,?,?)').run(row.key,batch.observedAt,'gadgetgyz_withdrawn_complete_feed',JSON.stringify({fingerprint}));withdrawn++;
  }
  db.prepare('INSERT OR IGNORE INTO imports VALUES(?,?,?,?)').run(HASH(rawDigest+batch.observedAt),'gadgetgyz-complete-163.csv',batch.observedAt,batch.candidates.length);
  db.exec('COMMIT');
  return {changed,withdrawn};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
async function download(url,fetcher=fetch){
 const first=new URL(url);if(first.protocol!=='https:'||first.hostname!=='gadgetgyz.com'||first.username||first.password||first.port||first.search||first.hash||!/^\/dropshipper-feed\/[A-Za-z0-9_-]{32}\.csv$/.test(first.pathname))throw Error('Use approved private CSV feed address');
 let dest=first, res;
 for(let i=0;i<2;i++){
  try{res=await fetcher(dest,{redirect:'manual',signal:AbortSignal.timeout(90000),headers:{Accept:'text/csv','User-Agent':'Teyza supplier catalogue importer'}});}catch{throw Error('GadgetGyz connection unsuccessful');}
  if(res.status>=300&&res.status<400){
   const next=new URL(res.headers.get('location')||'',dest);
   if(next.protocol!=='https:'||next.hostname!==first.hostname||next.pathname.replace(/\/$/,'')!==first.pathname||next.search||next.hash||next.username||next.password||next.port)throw Error('Unexpected redirect');
   dest=next;continue;
  }break;
 }
 if(!res?.ok||!/^text\/csv(?:;|$)/i.test(res.headers.get('content-type')||''))throw Error('Approved feed unavailable or wrong content');
 const chunks=[];let size=0;
 try{for await(const chunk of res.body){size+=chunk.byteLength;if(size>MAX_BYTES)throw Error();chunks.push(Buffer.from(chunk));}}catch{throw Error('Incomplete or oversize feed; no publication');}
 const data=Buffer.concat(chunks);
 const length=res.headers.get('content-length');if(length&&/^\d+$/.test(length)&&!res.headers.get('content-encoding')&&Number(length)!==data.length)throw Error('Incomplete feed');
 return data;
}
const SERVICE_CREDENTIAL_DIR='/run/credentials/teyza-gadgetgyz-163.service';
// systemd can grant the service UID access using a named ACL; its group mode
// bits then represent the ACL mask. Accept only the isolated read-only copy.
function readServiceCredential(file,{directory=process.env.CREDENTIALS_DIRECTORY,expectedDir=SERVICE_CREDENTIAL_DIR,uid=process.getuid()}={}){
 const bad=()=>Error('Unsafe private credential');
 try{
  if(directory!==expectedDir||file!==path.join(expectedDir,'feed-url')||fs.realpathSync(directory)!==directory)throw bad();
  const dir=fs.lstatSync(directory);
  if(!dir.isDirectory()||![0,uid].includes(dir.uid)||(dir.mode&0o027)!==0)throw bad();
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
   const st=fs.fstatSync(fd);
   if(!st.isFile()||st.nlink!==1||![0,uid].includes(st.uid)||![0o400,0o440].includes(st.mode&0o777)||st.size<1||st.size>1024)throw bad();
   const raw=Buffer.alloc(1025);let n=0;
   while(n<raw.length){const k=fs.readSync(fd,raw,n,raw.length-n,null);if(!k)break;n+=k;}
   if(n<1||n>1024)throw bad();
   return raw.subarray(0,n).toString('utf8').trim();
  }finally{fs.closeSync(fd);}
 }catch{throw bad();}
}
async function main(){
 const [mode,file,privateDir,publicFile,dbFile]=process.argv.slice(2);
 if(mode==='inspect'&&file){const b=preprocess(fs.readFileSync(file,'utf8'));console.log(JSON.stringify(b.counts));return;}
 if(mode!=='sync'||![file,privateDir,publicFile,dbFile].every(x=>path.isAbsolute(x||'')))throw Error('Configure private full catalogue sync');
 const raw=await download(readServiceCredential(file));
 const meta=path.join(privateDir,'last-success.json');
 const b=preprocess(raw.toString('utf8'),{previousCount:lastCount(meta)});
 const db=M.open(dbFile);
 let changes;try{changes=ingestComplete(db,b,HASH(raw));}finally{db.close();}
 // Only successful validated feeds replace stock, report and public projection. Secret URL is never persisted in public data.
 atomic(path.join(privateDir,'current.csv'),raw,0o600);
 atomic(path.join(privateDir,'review.json'),JSON.stringify({counts:b.counts,rows:b.review}),0o600);
 atomic(publicFile,JSON.stringify(b.public)+'\n',0o644);
 atomic(meta,JSON.stringify({received:b.received,generatedAt:b.observedAt,validUntil:b.validUntil,counts:b.counts}),0o600);
 console.log(JSON.stringify({...b.counts,...changes,checkoutEnabled:false}));
}
if(require.main===module)main().catch(e=>{console.error('GADGETGYZ SYNC STOPPED: '+(e.message?.includes('http')?'Supplier request failed':e.message||'Unknown'));process.exitCode=1;});
module.exports={preprocess,ingestComplete,download,group,urlOk,readServiceCredential};
