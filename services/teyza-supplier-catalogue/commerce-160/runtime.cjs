'use strict';
// Dependency composition for an isolated VPS supplier checkout listener.
// Not auto-started; provisioning must bind only the verified supplier role,
// existing trusted identity verifier, provider mode and controlled secrets.
// Live activation stays false pending real payment-to-fulfilment validation.
const fs=require('node:fs'),{createHash}=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {createPgLedger}=require('./pg-ledger.cjs'),{makeCartQuote}=require('./cart-quote.cjs'),
 {makeCjAddressQuote}=require('./cj-address-quote.cjs'),{makeOfferResolver,project}=require('./commercial-projection.cjs'),
 {makeHandler,createServer}=require('./supplier-http.cjs');
const DB='/var/lib/teyza-supplier-manager/catalogue.sqlite';
const evidencePath='/etc/teyza-supplier-commercial-160.json';
const imageRoot='/var/lib/teyza-public-catalogue-151/images/';
function readEvidence(){
 const fd=fs.openSync(evidencePath,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.uid!==0||(st.mode&0o022)||st.size>1024*1024)throw Error('Unsafe commercial evidence file');
  const value=JSON.parse(fs.readFileSync(fd,'utf8'));
  if(value.schema!==1||typeof value.enabled!=='boolean'||!Array.isArray(value.offers)||value.offers.length>500)throw Error('Invalid commercial evidence');
  return value;
 }finally{fs.closeSync(fd);}
}
function readProducts(){
 const db=new DatabaseSync(DB,{readOnly:true});
 try{db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const r=db.prepare("SELECT key,fingerprint,review,data FROM products WHERE provider='cj' AND mode='live' LIMIT 20001").all();
  if(r.length>20000)throw Error('Catalogue too large');
  const result=r.map(row=>({...JSON.parse(row.data),key:row.key,fingerprint:row.fingerprint,review:row.review}));
  db.exec('COMMIT');return result;
 }finally{db.close();}
}
function imageExists(file){
 if(typeof file!=='string'||!/^[a-f0-9]{64}\.(jpg|jpeg|png|webp)$/.test(file))return false;
 try{const f=imageRoot+file,st=fs.lstatSync(f);return st.isFile()&&!st.isSymbolicLink()&&st.uid===0&&(st.mode&0o022)===0&&st.size>0&&st.size<=8*1024*1024&&createHash('sha256').update(fs.readFileSync(f)).digest('hex')===file.split('.')[0];}catch{return false;}
}
function dryRunPriceProjection(){
 const evidence=readEvidence(),products=readProducts(),r=project({products,evidence:evidence.offers,enabled:evidence.enabled,imageExists});
 return {pricedOffers:r.entries.length,publicationAllowed:r.publicationAllowed,orderable:false};
}
function makeRuntime({db,verifyIdentity,paystack,cjLookup,readReviewedProducts,readReviewedEvidence,reviewedImageExists,mode='test',enabled=false}){
 // A live payment provider is deliberately rejected in this source revision:
 // no production CJ payment-to-fulfilled-order implementation is yet accepted.
 if(mode!=='test'||paystack?.mode!=='test')throw Error('Live supplier runtime not accepted');
 // The unprivileged HTTP service receives read-only reviewed evidence snapshots;
 // it must not be given the private supplier manager database or API key files.
 const ledger=createPgLedger(db),resolveOffer=makeOfferResolver({readProducts:readReviewedProducts,readEvidence:readReviewedEvidence,imageExists:reviewedImageExists});
 const quoteAddress=makeCjAddressQuote({lookup:cjLookup}),cartQuote=makeCartQuote({resolveOffer,quoteAddress,readSettings:ledger.readSettings,save:ledger.save});
 return createServer(makeHandler({verifyIdentity,cartQuote,ledger,provider:paystack,mode,enabled,liveRuntimeReady:false}));
}
module.exports={makeRuntime,dryRunPriceProjection,readProducts,readEvidence,imageExists};
