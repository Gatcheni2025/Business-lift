'use strict';
// Private admin operations; authorization is enforced by the existing staff gateway
// and the Unix socket's OS permissions. No public routes or orders.
const M=require('./manager.cjs');
const Q=require('./qualification.cjs');
const S=require('./service-providers.cjs');
const Commercial=require('./commercial.cjs');
const Launch=require('./launch-readiness.cjs');
const Corrections=require('./business-corrections.cjs');
const policyFile=()=>process.env.TEYZA_QUALIFICATION_POLICY||(process.env.TEYZA_MANAGER_DATA?require('node:path').join(__dirname,'qualification-policy.json'):undefined);
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v);
const fail=()=>{throw Error('Invalid request or changed record');};
function init(db){
 Commercial.init(db);
 Corrections.init(db);
 db.exec(`CREATE TABLE IF NOT EXISTS service_candidates (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, area TEXT NOT NULL, evidence_ref TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS service_audit(id INTEGER PRIMARY KEY, candidate_id TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, decision TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS service_offer_drafts(id TEXT PRIMARY KEY, business_id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS admin_review_audit(id INTEGER PRIMARY KEY, product_key TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, decision TEXT NOT NULL)`);
}
function tx(db,fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}}
function operations(db,actor,action,input){
 if(!hex(actor)||!obj(input))fail();
 if(['correction-list','correction-add','correction-review'].includes(action))return Corrections.operate(db,actor,action,input);
 if(action==='launch-readiness')return Launch.report(db,Q.load(policyFile()));
 if(action==='commercial-policy')return {...Commercial.current(db,Q.load(policyFile())),history:Commercial.history(db),publicationAllowed:false,orderable:false};
 if(action==='commercial-save')return {...Commercial.save(db,actor,input,Q.load(policyFile())),publicationAllowed:false,orderable:false};
 if(action==='commercial-estimate')return {...Commercial.estimate(Commercial.current(db,Q.load(policyFile())),input),publicationAllowed:false,orderable:false};
 if(action==='summary')return {...M.summary(db),suppliers:M.suppliers,qualificationPolicy:Commercial.qualification(db,Q.load(policyFile()))};
 if(action==='list'){
  const filter=typeof input.q==='string'?input.q.slice(0,100):'',provider=typeof input.provider==='string'?input.provider.slice(0,30):'',state=typeof input.state==='string'?input.state.slice(0,30):'';
  const offset=Number.isSafeInteger(input.offset)&&input.offset>=0&&input.offset<=1000000?input.offset:0;
  const where="WHERE (?='' OR provider=?) AND (?='' OR review=?) AND (?='' OR instr(lower(data),lower(?))>0)";
  const args=[provider,provider,state,state,filter,filter];
  const policy=Commercial.qualification(db,Q.load(policyFile()));
  return {schema:1,total:db.prepare('SELECT count(*) n FROM products '+where).get(...args).n,entries:db.prepare('SELECT * FROM products '+where+' ORDER BY observed DESC,key LIMIT 30 OFFSET ?').all(...args,offset).map(r=>{const p=JSON.parse(r.data),price=r.price?JSON.parse(r.price):null;return {...p,fingerprint:r.fingerprint,review:r.review,price,reviewedAt:r.reviewed_at,qualification:Q.evaluate(p,price,policy)};}),publicationAllowed:false,orderable:false};
 }
 if(action==='bulk-review'){
  if(!['hold','rejected','prepared'].includes(input.decision)||!Array.isArray(input.items)||!input.items.length||input.items.length>30||new Set(input.items.map(x=>x?.key)).size!==input.items.length)fail();
  return tx(db,()=>{
   const at=new Date().toISOString();
   for(const i of input.items){
    if(!obj(i)||!hex(i.key)||!hex(i.fingerprint))fail();
    const r=db.prepare('SELECT * FROM products WHERE key=?').get(i.key);
    if(!r||r.fingerprint!==i.fingerprint)fail();
    const p=JSON.parse(r.data);
    const price=input.decision==='prepared'?M.calculate(p,i.pricing??{}):null;
    if(price&&i.pricing?.benchmark!=null)price.benchmark=Q.benchmark(p,i.pricing.benchmark);
    db.prepare('UPDATE products SET review=?,price=?,reviewed_at=? WHERE key=?').run(input.decision,price?JSON.stringify(price):null,at,i.key);
    db.prepare('INSERT INTO audit(product_key,at,action,details) VALUES(?,?,?,?)').run(i.key,at,input.decision,JSON.stringify({fingerprint:i.fingerprint,price}));
    db.prepare('INSERT INTO admin_review_audit(product_key,actor,at,decision) VALUES(?,?,?,?)').run(i.key,actor,at,input.decision);
   }
   return {schema:1,updated:input.items.length,publicationAllowed:false,orderable:false};
  });
 }
 if(action==='services'){
  const snap=S.read(),offset=Number.isSafeInteger(input.offset)&&input.offset>=0&&input.offset<10000?input.offset:0;
  const q=typeof input.q==='string'?input.q.trim().toLowerCase().slice(0,100):'';
  const matches=(snap?.entries??[]).filter(p=>!q||[p.name,p.businessType,p.area,p.province].some(v=>v.toLowerCase().includes(q)));
  const entries=db.prepare('SELECT * FROM service_candidates ORDER BY updated_at DESC LIMIT 100').all().map(p=>({...p,listingEligible:!!snap?.entries.find(x=>x.businessId===p.business_id&&x.businessType===p.category),draft:db.prepare('SELECT data FROM service_offer_drafts WHERE id=?').get(p.id)?.data??null}));
  return {schema:1,entries,canonical:{state:snap?'available':'unavailable',observedAt:snap?.observedAt??null,total:snap?.entries.length??0,matching:matches.length,offset,entries:matches.slice(offset,offset+50)},publicationAllowed:false,bookable:false};
 }
 if(action==='service-add'&&input.source==='canonical'){
  const p=S.link(S.read(),input.businessId),draft=S.offer(input.offer),id=S.candidateId(p);
  return tx(db,()=>{
   const at=new Date().toISOString(),previous=db.prepare('SELECT state FROM service_candidates WHERE id=?').get(id);
   if(previous?.state==='rejected'||previous?.state==='hold')fail();
   db.prepare('INSERT INTO service_candidates VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,area=excluded.area,evidence_ref=excluded.evidence_ref,updated_at=excluded.updated_at').run(id,p.businessId,p.name,p.businessType,p.area,draft.evidenceRef,'pending',at);
   db.prepare('INSERT INTO service_offer_drafts VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at').run(id,p.businessId,JSON.stringify(draft),at);
   db.prepare('INSERT INTO service_audit(candidate_id,actor,at,decision) VALUES(?,?,?,?)').run(id,actor,at,'canonical_listing_private_draft');
   return {schema:1,id,publicationAllowed:false,bookable:false};
  });
 }
 if(action==='service-add'){
  // Existing business and evidence references are claims for review, NOT proof of verification.
  for(const [k,n] of [['businessId',100],['name',160],['category',100],['area',160],['evidenceRef',160]])if(!text(input[k],n))fail();
  const id=M.hash(input.businessId.trim()+'\0'+input.category.trim().toLowerCase());
  return tx(db,()=>{
   const at=new Date().toISOString();
   db.prepare('INSERT INTO service_candidates VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').run(id,input.businessId.trim(),input.name.trim(),input.category.trim(),input.area.trim(),input.evidenceRef.trim(),'pending',at);
   db.prepare('INSERT INTO service_audit(candidate_id,actor,at,decision) VALUES(?,?,?,?)').run(id,actor,at,'submitted_for_review');
   return {schema:1,id,publicationAllowed:false};
  });
 }
 if(action==='service-review'){
  if(!hex(input.id)||!['hold','rejected'].includes(input.decision))fail();
  return tx(db,()=>{
   const at=new Date().toISOString();
   if(db.prepare('UPDATE service_candidates SET state=?,updated_at=? WHERE id=?').run(input.decision,at,input.id).changes!==1)fail();
   db.prepare('INSERT INTO service_audit(candidate_id,actor,at,decision) VALUES(?,?,?,?)').run(input.id,actor,at,input.decision);
   return {schema:1,publicationAllowed:false};
  });
 }
 if(action==='preview'){
  // No source SKU, cost, private supplier identity, or orderable flag leaks to the future client contract.
  return {schema:1,scope:'private_catalogue_preview',publicationAllowed:false,orderable:false,entries:M.exportPrepared(db).entries.slice(0,100).map(p=>({id:p.key,title:p.title,category:p.category,imageUrl:p.imageUrl,priceCents:p.price.retailCents,currency:'ZAR',deliveryEstimate:p.shipping.estimatedDays,quotePostalCode:p.shipping.postalCode,orderable:false}))};
 }
 fail();
}
module.exports={init,operations};
