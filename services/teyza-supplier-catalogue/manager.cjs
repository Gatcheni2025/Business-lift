'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {retailCategory,proposedRetailCents}=require('./catalogue.cjs');
const hash=v=>createHash('sha256').update(v).digest('hex');
const integer=(v,min=0,max=1e11)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const str=(v,max)=>typeof v==='string'&&v.trim()&&v.length<=max;
const timestamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=Date.now()+300000;
const sources={cj:['live'],cobra:['live','sandbox'],gadgetgyz:['approved_feed']};
const suppliers=[
 ['CJ Dropshipping','cj','Live API pilot'],
 ['Cobra Connect','cobra','Awaiting live access'],
 ['GadgetGyz','gadgetgyz','Awaiting approved feed'],
 ['Syntech','syntech','Awaiting reseller approval'],
 ['KillerDeals','killerdeals','Awaiting confirmation/feed'],
 ['Greenbean Learning','greenbean','Application submitted'],
 ['Minglai','minglai','Awaiting supplier response']
];
const isFresh=(v,now=Date.now())=>timestamp(v)&&now-Date.parse(v)<=86400000;
function normalize(p,provider,mode){
 if(!p||p.provider!==provider||p.sourceMode!==mode||p.state!=='review_required'||p.orderable!==false||p.publicationAllowed!==false||
 !str(p.vendorId,200)||p.id!==hash(provider+'\0'+p.vendorId)||!str(p.sku,200)||!str(p.title,300)||!str(p.category,500)||
 !retailCategory(p.category+' '+p.title)||/\b(dummy|test product|example listing|mockup)\b/i.test(p.title)||
 !integer(p.unitCostCents,1)||!integer(p.stockQuantity,1,1e9)||!['USD','ZAR'].includes(p.currency)||!timestamp(p.observedAt))throw Error('Invalid candidate');
 const u=new URL(p.imageUrl);
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.href.length>2000)throw Error('Invalid image');
 const s=p.shipping;
 let shipping=null;
 if(s&&s.costCents!==null&&s.costCents!==undefined){
  if(p.shippingStatus!=='quoted'||!integer(s.costCents)||s.currency!==p.currency||s.country!=='ZA'||!/^\d{4}$/.test(s.postalCode)||s.quantity!==1||!timestamp(s.quotedAt)||!str(s.carrier,100)||!str(s.estimatedDays,60))throw Error('Invalid shipping quote');
  const m=s.estimatedDays.match(/^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/);
  const min=m?Number(m[1]):null,max=m?Number(m[2]??m[1]):null;
  shipping={costCents:s.costCents,currency:s.currency,country:'ZA',postalCode:s.postalCode,quantity:1,carrier:s.carrier,estimatedDays:s.estimatedDays,maximumDays:max!==null&&max>=min&&max>0?max:null,quotedAt:s.quotedAt};
 }else if(p.shippingStatus!=='not_confirmed')throw Error('Invalid shipping status');
 if(provider==='cj'&&(!shipping||p.currency!=='USD'))throw Error('CJ requires quoted shipping');
 if(provider!=='cj'&&p.currency!=='ZAR')throw Error('Local feed requires ZAR');
 return {key:hash(provider+'\0'+mode+'\0'+p.vendorId),provider,mode,vendorId:p.vendorId,sku:p.sku,title:p.title,category:p.category,imageUrl:u.href,unitCostCents:p.unitCostCents,currency:p.currency,stockQuantity:p.stockQuantity,stockCapped:p.stockCapped===true,observedAt:p.observedAt,shipping};
}
function open(file){
 const db=new DatabaseSync(file);
 db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS products(key TEXT PRIMARY KEY, provider TEXT NOT NULL, mode TEXT NOT NULL, observed INTEGER NOT NULL, fingerprint TEXT NOT NULL, data TEXT NOT NULL, review TEXT NOT NULL DEFAULT 'pending', price TEXT, reviewed_at TEXT);
 CREATE TABLE IF NOT EXISTS imports(digest TEXT PRIMARY KEY, filename TEXT NOT NULL, imported_at TEXT NOT NULL, count INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, product_key TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS products_provider ON products(provider,mode,review);
 CREATE TABLE IF NOT EXISTS source_status(filename TEXT PRIMARY KEY, state TEXT NOT NULL, checked_at TEXT NOT NULL, detail TEXT NOT NULL);`);
 return db;
}
function transaction(db,fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
function parseSnapshot(filename,raw){
 const a=JSON.parse(raw);
 if(a.schema!==1||!Object.hasOwn(sources,a.provider)||!sources[a.provider].includes(a.mode)||a.publicationAllowed!==false||a.orderable!==false||!timestamp(a.observedAt)||!Array.isArray(a.entries)||a.entries.length>20000)throw Error('Unsupported private snapshot');
 if(filename!==a.provider+'-'+a.mode+'.json'&&!(a.provider==='cj'&&a.mode==='live'&&/^cj-expanded-[0-9a-f-]{36}\.json$/.test(filename)))throw Error('Snapshot identity mismatch');
 const entries=a.entries.map(p=>normalize(p,a.provider,a.mode));
 if(new Set(entries.map(p=>p.key)).size!==entries.length)throw Error('Duplicate candidate');
 return entries;
}
function ingest(db,filename,raw){
 const digest=hash(raw);
 if(db.prepare('SELECT 1 FROM imports WHERE digest=?').get(digest))return 0;
 const entries=parseSnapshot(filename,raw);
 return transaction(db,()=>{
 let changed=0;
 for(const p of entries){
  const observed=Date.parse(p.observedAt);
  const material={...p,observedAt:undefined,shipping:p.shipping?{...p.shipping,quotedAt:undefined}:null};
  const fingerprint=hash(JSON.stringify(material));
  const prev=db.prepare('SELECT observed,fingerprint,review FROM products WHERE key=?').get(p.key);
  if(prev&&observed<prev.observed)continue;
  if(prev&&observed===prev.observed&&prev.fingerprint===fingerprint)continue;
  // Conflicting observations at the same instant are not allowed to replace approved facts.
  if(prev&&observed===prev.observed)throw Error('Conflicting candidate observation');
  const keep=prev&&prev.fingerprint===fingerprint;
  db.prepare(`INSERT INTO products(key,provider,mode,observed,fingerprint,data) VALUES(?,?,?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET observed=excluded.observed,fingerprint=excluded.fingerprint,data=excluded.data,
    review=CASE WHEN products.fingerprint=excluded.fingerprint THEN products.review ELSE 'pending' END,
    price=CASE WHEN products.fingerprint=excluded.fingerprint THEN products.price ELSE NULL END,
    reviewed_at=CASE WHEN products.fingerprint=excluded.fingerprint THEN products.reviewed_at ELSE NULL END`).run(p.key,p.provider,p.mode,observed,fingerprint,JSON.stringify(p));
  if(!keep)db.prepare('INSERT INTO audit(product_key,at,action,details) VALUES(?,?,?,?)').run(p.key,new Date().toISOString(),prev?'material_change':'new_candidate',JSON.stringify({fingerprint}));
  changed++;
 }
 db.prepare('INSERT INTO imports VALUES(?,?,?,?)').run(digest,filename,new Date().toISOString(),entries.length);
 return changed;
 });
}
const allowed=/^(cj-live|cj-expanded-[0-9a-f-]{36}|cobra-live|cobra-sandbox|gadgetgyz-approved_feed)\.json$/;
function scan(db,dir){
 const results=[];
 for(const file of fs.readdirSync(dir).filter(f=>allowed.test(f)).sort()){
  let state='accepted',detail;
  try{
   const fd=fs.openSync(path.join(dir,file),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
   try{const st=fs.fstatSync(fd);if(!st.isFile()||(st.mode&0o077)!==0||st.size>32*1024*1024)throw Error('Unsafe snapshot');
    const raw=fs.readFileSync(fd);detail='New or updated: '+ingest(db,file,raw);
   }finally{fs.closeSync(fd);}
  }catch{state='rejected';detail='Snapshot failed private schema, consistency or file safety checks';}
  db.prepare('INSERT INTO source_status VALUES(?,?,?,?) ON CONFLICT(filename) DO UPDATE SET state=excluded.state,checked_at=excluded.checked_at,detail=excluded.detail').run(file,state,new Date().toISOString(),detail);
  results.push({file,state,detail});
 }
 return results;
}
function calculate(p,inputs){
 if(p.mode==='sandbox'||!p.shipping||!isFresh(p.observedAt)||!isFresh(p.shipping.quotedAt)||p.shipping.maximumDays===null)throw Error('Fresh live stock and dated, scoped shipping are required');
 const {fxCents,extraCents,markupBps,paymentFeeBps,fixedFeeCents}=inputs;
 if(!integer(fxCents,p.currency==='USD'?1:100,100000)||(p.currency==='ZAR'&&fxCents!==100)||!integer(extraCents)||!integer(markupBps,0,10000)||!integer(paymentFeeBps,0,9999)||!integer(fixedFeeCents)||inputs.confirmed!==true)throw Error('Confirm exchange rate, landed extras and payment assumptions');
 const base=Number((BigInt(p.unitCostCents+p.shipping.costCents)*BigInt(fxCents)+99n)/100n);
 const landedCents=base+extraCents;
 const retailCents=proposedRetailCents({landedCents,markupBps,paymentFeeBps,fixedFeeCents});
 return {fxCents,extraCents,markupBps,paymentFeeBps,fixedFeeCents,landedCents,retailCents,currency:'ZAR',quotePostalCode:p.shipping.postalCode,pricedAt:new Date().toISOString()};
}
function review(db,key,fingerprint,decision,inputs={}){
 if(!['hold','rejected','prepared'].includes(decision))throw Error('Invalid decision');
 return transaction(db,()=>{
  const row=db.prepare('SELECT * FROM products WHERE key=?').get(key);
  if(!row||row.fingerprint!==fingerprint)throw Error('Candidate changed; reload');
  const price=decision==='prepared'?calculate(JSON.parse(row.data),inputs):null;
  const now=new Date().toISOString();
  db.prepare('UPDATE products SET review=?,price=?,reviewed_at=? WHERE key=?').run(decision,price?JSON.stringify(price):null,now,key);
  db.prepare('INSERT INTO audit(product_key,at,action,details) VALUES(?,?,?,?)').run(key,now,decision,JSON.stringify({fingerprint,price}));
  return price;
 });
}
function summary(db){
 return {publicationAllowed:false,orderable:false,counts:db.prepare('SELECT provider,mode,review,count(*) AS count FROM products GROUP BY provider,mode,review').all(),stale:db.prepare('SELECT count(*) AS count FROM products WHERE observed<?').get(Date.now()-86400000).count,sources:db.prepare('SELECT * FROM source_status ORDER BY filename').all()};
}
function exportPrepared(db){
 const entries=db.prepare("SELECT * FROM products WHERE review='prepared' AND mode!='sandbox'").all().flatMap(r=>{
 const p=JSON.parse(r.data);if(!isFresh(p.observedAt)||!p.shipping||!isFresh(p.shipping.quotedAt)||!isFresh(r.reviewed_at))return [];
 return [{...p,price:JSON.parse(r.price),review:'prepared',publicationAllowed:false,orderable:false}];
 });
 return {schema:1,scope:'private_review_only',publicationAllowed:false,orderable:false,observedAt:new Date().toISOString(),entries};
}
module.exports={open,scan,ingest,normalize,parseSnapshot,calculate,review,summary,exportPrepared,suppliers,isFresh,hash};
