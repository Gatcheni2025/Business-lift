'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const M=require('./manager.cjs');
const now=()=>new Date().toISOString();
const make=(options={})=>({id:M.hash('cj\0v1'),provider:'cj',vendorId:'v1',sku:'SKU1',title:'Phone holder',category:'Phone accessories',imageUrl:'https://example.invalid/image.jpg',unitCostCents:100,currency:'USD',stockQuantity:25,shippingStatus:'quoted',shipping:{costCents:500,currency:'USD',country:'ZA',postalCode:'4001',quantity:1,carrier:'Carrier',estimatedDays:'8-14',quotedAt:now()},observedAt:now(),sourceMode:'live',state:'review_required',orderable:false,publicationAllowed:false,...options});
const snapshot=(entries,provider='cj',mode='live')=>JSON.stringify({schema:1,provider,mode,observedAt:now(),publicationAllowed:false,orderable:false,entries});
const input={fxCents:1800,extraCents:1000,markupBps:2500,paymentFeeBps:300,fixedFeeCents:200,confirmed:true};
const row=db=>db.prepare('SELECT * FROM products').get();
test('Idempotent import, stale observations cannot overwrite, empty batches retain catalogue',()=>{
 const db=M.open(':memory:');const p=make(), raw=snapshot([p]);
 assert.equal(M.ingest(db,'cj-live.json',raw),1);assert.equal(M.ingest(db,'cj-live.json',raw),0);
 M.ingest(db,'cj-live.json',snapshot([make({observedAt:'2020-01-01T00:00:00Z',stockQuantity:99})]));
 M.ingest(db,'cj-live.json',snapshot([]));
 assert.equal(JSON.parse(row(db).data).stockQuantity,25);assert.equal(M.summary(db).counts[0].count,1);db.close();
});
test('Reject public flags, nonmatching or dummy or grocery candidates and duplicate variants',()=>{
 const p=make();
 for(const bad of [{...p,publicationAllowed:true},{...p,title:'Dummy phone holder'},{...p,category:'Grocery food'},{...p,shipping:{...p.shipping,postalCode:'US'}},{...p,id:'wrong'}])assert.throws(()=>M.parseSnapshot('cj-live.json',snapshot([bad])));
 assert.throws(()=>M.parseSnapshot('cj-live.json',snapshot([p,p])));
 assert.throws(()=>M.parseSnapshot('cobra-live.json',snapshot([p])));
});
test('Explicit ZAR cost, markup and gateway fee; preparation remains private',()=>{
 const db=M.open(':memory:');M.ingest(db,'cj-live.json',snapshot([make()]));
 const r=row(db);
 assert.throws(()=>M.review(db,r.key,r.fingerprint,'prepared',{...input,confirmed:false}));
 const price=M.review(db,r.key,r.fingerprint,'prepared',input);
 assert.equal(price.landedCents,11800);assert.equal(price.retailCents,15413);
 const output=M.exportPrepared(db);assert.equal(output.entries.length,1);assert.equal(output.publicationAllowed,false);assert.equal(output.entries[0].orderable,false);
 db.close();
});
test('Changed stock invalidates prior decision and pricing; stale fingerprint cannot approve',()=>{
 const db=M.open(':memory:');const p=make({observedAt:new Date(Date.now()-1000).toISOString()});
 M.ingest(db,'cj-live.json',snapshot([p]));const r=row(db);
 M.review(db,r.key,r.fingerprint,'prepared',input);
 M.ingest(db,'cj-live.json',snapshot([{...p,observedAt:now(),stockQuantity:10}]));
 assert.equal(row(db).review,'pending');assert.equal(row(db).price,null);assert.throws(()=>M.review(db,r.key,r.fingerprint,'prepared',input));
 assert.equal(M.exportPrepared(db).entries.length,0);db.close();
});
test('Sandbox cannot prepare; unquoted and stale candidates cannot prepare',()=>{
 for(const p of [make({observedAt:'2020-01-01T00:00:00Z'}),make({shipping:{...make().shipping,estimatedDays:'unknown'}})])assert.throws(()=>M.calculate(M.normalize(p,'cj','live'),input));
 const p=make({id:M.hash('cobra\0v1'),provider:'cobra',sourceMode:'sandbox',currency:'ZAR',shipping:null,shippingStatus:'not_confirmed'});
 const db=M.open(':memory:');M.ingest(db,'cobra-sandbox.json',snapshot([p],'cobra','sandbox'));
 const r=row(db);assert.throws(()=>M.review(db,r.key,r.fingerprint,'prepared',input));assert.equal(M.exportPrepared(db).entries.length,0);db.close();
});
test('Scanner ignores credentials and fails closed on symlinks or unsafe files',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-test-'));const db=M.open(':memory:');
 try{fs.writeFileSync(path.join(dir,'.cj-token.json'),'secret',{mode:0o600});fs.writeFileSync(path.join(dir,'cj-live.json'),snapshot([make()]),{mode:0o600});
 fs.symlinkSync(path.join(dir,'.cj-token.json'),path.join(dir,'cobra-live.json'));
 const r=M.scan(db,dir);assert.equal(r.length,2);assert.equal(r.find(x=>x.file==='cj-live.json').state,'accepted');assert.equal(r.find(x=>x.file==='cobra-live.json').state,'rejected');
 }finally{db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('Loopback dashboard requires auth, rejects wrong origin, provides only private export',async()=>{
 const {spawn}=require('node:child_process'),net=require('node:net'),{once}=require('node:events');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-http-'));
 const stage=path.join(dir,'staging');fs.mkdirSync(stage,{mode:0o700});
 const secret='a'.repeat(64);fs.writeFileSync(path.join(dir,'dashboard.key'),secret,{mode:0o600});
 fs.writeFileSync(path.join(stage,'cj-live.json'),snapshot([make()]),{mode:0o600});
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const child=spawn(process.execPath,[path.join(__dirname,'manager-server.cjs')],{env:{...process.env,TEYZA_MANAGER_DATA:dir,TEYZA_SUPPLIER_STAGE_DIR:stage,TEYZA_MANAGER_PORT:String(port)},stdio:'pipe'});
 try{
  await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Dashboard startup timed out')),5000);child.stdout.on('data',d=>{if(d.toString().includes('listening on loopback')){clearTimeout(t);resolve();}});child.once('exit',()=>{clearTimeout(t);reject(Error('Dashboard exited'));});});
  const url='http://127.0.0.1:'+port;const auth={Authorization:'Basic '+Buffer.from('teyza:'+secret).toString('base64')};
  assert.equal((await fetch(url)).status,401);
  const page=await fetch(url,{headers:auth});assert.equal(page.status,200);const html=await page.text();assert.match(html,/Phone holder/);assert.match(html,/Private staging only/);
  const state=await (await fetch(url+'/status',{headers:auth})).json();assert.equal(state.counts[0].count,1);assert.equal(state.publicationAllowed,false);
  assert.equal((await fetch(url+'/scan',{method:'POST',headers:{...auth,Origin:'https://bad.invalid','Content-Type':'application/x-www-form-urlencoded'},body:'csrf=bad'})).status,403);
  const out=await (await fetch(url+'/export',{headers:auth})).json();assert.equal(out.orderable,false);assert.equal(out.entries.length,0);
 }finally{child.kill();await once(child,'exit');fs.rmSync(dir,{recursive:true,force:true});}
});
