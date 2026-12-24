'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{preprocess,ingestComplete,download}=require('./sync.cjs'),M=require('../manager.cjs'),{DatabaseSync}=require('node:sqlite');
const headers='sku,name,description,category,price,regular_price,currency,stock_status,stock_quantity,image,permalink,type';
const make=(sku,qty='12',price='93.00',regular='110.00',name='USB keyboard',cat='Networking accessories',type='simple')=>[sku,name,'Approved feed text',cat,price,regular,'ZAR','instock',qty,'https://gadgetgyz.com/wp-content/uploads/keyboard.jpg','https://gadgetgyz.com/shop/keyboard/',type].join(',');
const file=(...rows)=>headers+'\n'+rows.join('\n')+'\n';
const now=Date.now()-5000;
test('actual schema mappings distinguish wholesale and retail; public never exposes supplier details, stock or checkout',()=>{
 const b=preprocess(file(make('sku-a'),make('sku-b','2'),make('sku-c','','12','15'),make('sku-d','12','10','10'),make('sku-e','12','93','110','Hidden camera','Cameras'),make('sku-f','12','93','110','Gaming keyboard','Computer peripherals','variable')),{minRows:1,now});
 assert.equal(b.counts.received,6);assert.equal(b.counts.privateCandidates,3);assert.equal(b.public.entries.length,1);
 const p=b.public.entries[0];assert.equal(p.priceCents,11000);assert.equal(b.candidates[0].unitCostCents,9300);
 assert.equal(p.orderable,false);assert.equal(b.public.checkoutEnabled,false);assert.equal(p.priceScope,'item_only_delivery_unconfirmed');assert.equal(p.currency,'ZAR');
 assert.equal('sku' in p,false);assert.equal('stockQuantity' in p,false);assert.equal('unitCostCents' in p,false);assert.equal('description' in p,false);
 assert.equal(new Date(p.validUntil).getTime()-now,1800000);
 assert.equal(b.hold.below_launch_stock_threshold,1);assert.equal(b.hold.no_positive_numeric_stock,1);assert.equal(b.hold.price_or_margin_review,1);assert.equal(b.hold.category_or_claim_review,1);assert.equal(b.hold.variable_parent_needs_exact_variant,1);
});
test('duplicate SKU, false stock and incomplete feed are held; reject schema and major unexpected count drop',()=>{
 const b=preprocess(file(make('A'),make('A'),make('B','0'),make('C')),{minRows:1,now});
 assert.equal(b.public.entries.length,1);assert.equal(b.hold.missing_or_duplicate_sku,2);assert.equal(b.hold.no_positive_numeric_stock,1);
 assert.throws(()=>preprocess(file(make('B')),{minRows:1,previousCount:100,now}),/completeness/);
 assert.throws(()=>preprocess('a,b\n1,2',{minRows:1,now}),/schema/);
});
test('complete refresh withdraws missing or explicit zero GG variants, other provider unchanged; outage preserves state',()=>{
 const db=M.open(':memory:');
 const old=preprocess(file(make('A'),make('B'),make('C')),{minRows:1,now});
 ingestComplete(db,old,'a');
 db.prepare("INSERT INTO products(key,provider,mode,observed,fingerprint,data,review) VALUES('cj-sentinel','cj','live',0,'same','{}','prepared')").run();
 const b=preprocess(file(make('A','0'),make('B')),{minRows:1,now:now+1000});
 const changes=ingestComplete(db,b,'b');assert.equal(changes.withdrawn,2);
 const rows=db.prepare("SELECT data,review,price FROM products WHERE provider='gadgetgyz'").all().map(r=>({...JSON.parse(r.data),review:r.review,price:r.price}));
 for(const sku of ['A','C']){const p=rows.find(x=>x.sku===sku);assert.equal(p.stockQuantity,0);assert.equal(p.review,'hold');assert.equal(p.price,null);}
 assert.equal(rows.find(x=>x.sku==='B').stockQuantity,12);
 assert.equal(db.prepare("SELECT review FROM products WHERE key='cj-sentinel'").get().review,'prepared');
 const before=JSON.stringify(rows);assert.throws(()=>preprocess('not a feed',{minRows:1,now:now+2000}),/schema/);
 assert.equal(db.prepare("SELECT count(*) count FROM products WHERE provider='gadgetgyz'").get().count,3);
 db.close();
});
test('fetch is limited to authorised HTTPS exact CSV, safe same path canonical redirect, refuses arbitrary redirect or partial response',async()=>{
 const url='https://gadgetgyz.com/dropshipper-feed/'+('A'.repeat(32))+'.csv';
 let calls=0;
 const good=await download(url,async(dest,opts)=>{assert.equal(opts.redirect,'manual');calls++;if(calls===1)return new Response(null,{status:301,headers:{location:url+'/'}});return new Response('test',{headers:{'content-type':'text/csv','content-length':'4'}});});assert.equal(good.toString(),'test');
 await assert.rejects(download(url,async()=>new Response(null,{status:301,headers:{location:'https://evil.example/feed'}})),/redirect/);
 await assert.rejects(download(url,async()=>new Response('<html>login</html>',{headers:{'content-type':'text/html'}})),/wrong content/);
 await assert.rejects(download(url,async()=>new Response('short',{headers:{'content-type':'text/csv','content-length':'40'}})),/Incomplete/);
 await assert.rejects(download('https://other.test/token.csv'),/approved private/);
});

test('systemd credential copy accepts 0400 and ACL-masked 0440 only inside its protected directory',()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{readServiceCredential}=require('./sync.cjs');
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'gg-credential-')),file=path.join(d,'feed-url'),o={directory:d,expectedDir:d,uid:process.getuid()};
 try{
  fs.chmodSync(d,0o550);fs.chmodSync(d,0o750);fs.writeFileSync(file,'fixture-only',{mode:0o400});fs.chmodSync(d,0o550);
  assert.equal(readServiceCredential(file,o),'fixture-only');
  fs.chmodSync(file,0o440);assert.equal(readServiceCredential(file,o),'fixture-only');
  for(const m of [0o444,0o640,0o600,0o660]){fs.chmodSync(file,m);assert.throws(()=>readServiceCredential(file,o),/Unsafe private credential/);}
  fs.chmodSync(file,0o440);assert.throws(()=>readServiceCredential(file,{...o,directory:'/wrong'}),/Unsafe private credential/);
  fs.chmodSync(d,0o770);assert.throws(()=>readServiceCredential(file,o),/Unsafe private credential/);
  fs.chmodSync(d,0o750);fs.unlinkSync(file);fs.symlinkSync('/etc/passwd',file);assert.throws(()=>readServiceCredential(file,o),/Unsafe private credential/);
 }finally{fs.chmodSync(d,0o700);fs.rmSync(d,{recursive:true,force:true});}
});
