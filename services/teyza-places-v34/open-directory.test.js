'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {DatabaseSync}=require('node:sqlite');
const {openDirectory,createHandler,ADMIN_SCOPE}=require('./open-directory');
function fixture(t){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-open-')),file=path.join(folder,'test.sqlite'),db=new DatabaseSync(file);
 db.exec(fs.readFileSync(path.join(__dirname,'open-directory-schema.sql'),'utf8'));
 const ins=db.prepare('INSERT INTO places(id,source_id,name,address,area,province,latitude,longitude,category,types,phone,email,website,source_records) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
 for(const [id,lat,lon,cat] of [['a',-29.85,31.02,'spaza'],['b',-29.86,31.03,'variety'],['c',-29.1,31.02,'spaza'],['d',-29.85,31.025,'wholesale']]){
  ins.run('ovt_'+id.repeat(64),'fixture-'+id,'Synthetic '+id,'Synthetic address','Durban','KwaZulu-Natal',lat,lon,cat,'[]','+27820000001','business@example.test','https://example.test/','[]');
 }
 const m=db.prepare('INSERT INTO metadata VALUES(?,?)');for(const [k,v] of Object.entries({schema_version:'2',provider:'overture_maps',country:'ZA',scope:'pilot',release:'synthetic',bounds:'[30,-31,32,-28]',rows:'4'}))m.run(k,v);db.close();return {file,folder};
}
test('Independent provider separates categories, applies radius and has no invented rating, hours or seller approval',t=>{
 const {file,folder}=fixture(t),d=openDirectory(file);t.after(()=>{d.close();fs.rmSync(folder,{recursive:true,force:true});});
 const v=d.discover({lat:-29.85,lon:31.02,radius:5000,kind:'spaza',scope:ADMIN_SCOPE});
 assert.equal(v.provider,'overture_maps');assert.equal(v.searchScope,ADMIN_SCOPE);assert.equal(v.searchRadiusKm,5);assert.equal(v.entries.length,1);
 assert.equal(v.entries[0].origin,'overture_maps');assert.equal(v.entries[0].rating,null);assert.equal(v.entries[0].openNow,null);assert.equal(v.entries[0].photoRef,null);assert.equal(v.entries[0].isTeyzaMerchant,false);
 assert(!Object.hasOwn(v.entries[0],'email'));assert.equal(d.discover({lat:-29.85,lon:31.02,radius:5000,kind:'wholesale'}).entries.length,1);
 assert.throws(()=>d.discover({lat:-26.2,lon:28,radius:5000,kind:'spaza'}),e=>e.status===422);
 assert.equal(d.suggest('Dur','KwaZulu-Natal').suggestions[0].area.approximate,true);assert.equal(d.suggest('Dur','Gauteng').suggestions.length,0);
 assert.throws(()=>openDirectory(file,{requireNational:true}),e=>e.status===503);
 assert.equal(d.discover({lat:-29.85,lon:31.02,radius:5000,kind:'spaza',q:'Synth a'}).entries.length,1);
 assert.equal(d.discover({lat:-29.85,lon:31.02,radius:5000,kind:'spaza',q:'notpresent'}).entries.length,0);
 const readonly=new DatabaseSync(file,{readOnly:true});try{assert.throws(()=>readonly.exec("DELETE FROM places"),/readonly/i);}finally{readonly.close();}
 const contact=d.contact(v.entries[0].placeId);assert.equal(contact.email,'business@example.test');assert.equal(contact.whatsappVerified,false);assert.equal(contact.permissionToMarket,false);
 assert.throws(()=>d.contact('ChIJLegacyGoogle123'),e=>e.status===410);
});
test('HTTP routes match existing clients and never fall back to Google or another service',async t=>{
 const {file,folder}=fixture(t),handler=createHandler({file}),server=http.createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>server.close(r));handler.close();fs.rmSync(folder,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port+'/teyzaPlaces';
 const r=await fetch(base+'/shopper-discover.php?lat=-29.85&lon=31.02&radius=5000&category=spaza&scope=admin-local-v1',{headers:{Origin:'https://teyza.co.za'}});
 assert.equal(r.status,200);assert.equal(r.headers.get('access-control-allow-origin'),'https://teyza.co.za');const data=await r.json();assert.equal(data.returned,1);
 assert.equal((await fetch(base+'/shopper-place-contact.php?placeId='+data.entries[0].placeId)).status,200);
 const current=await (await fetch(base+'/directory-search?lat=-29.85&lon=31.02&radius=5000&category=spaza&scope=admin-local-v1')).json();
 assert.deepEqual(current,data);
 assert.equal(data.count,data.entries.length);assert.equal(data.shopCategory,'spaza');assert.equal(data.areaSearchKm,5);
 const publicContact=await (await fetch(base+'/directory-contact?placeId='+current.entries[0].placeId)).json();
 assert.equal(publicContact.provider,'overture_maps');assert.equal(publicContact.phone,'+27820000001');
 const listing=await (await fetch(base+'/listing?placeId='+data.entries[0].placeId)).json();assert.equal(listing.listing.id,data.entries[0].placeId);assert.equal(listing.listing.name,data.entries[0].name);assert.equal(listing.provider,'overture_maps');assert(!Object.hasOwn(listing.listing,'phone'));
 assert.equal((await fetch(base+'/listing?placeId=legacy')).status,400);
 assert.equal((await fetch(base+'/shopper-place-photo.php?ref=legacy')).status,410);
 const filtered=await (await fetch(base+'/shopper-discover.php?lat=-29.85&lon=31.02&radius=5000&category=spaza&q=Synthetic')).json();assert.equal(filtered.returned,1);
 assert.equal((await fetch(base+'/shopper-discover.php?lat=-29.85&lon=31.02&q=a&q=b')).status,400);
 const areas=await (await fetch(base+'/locality-suggest?q=Dur&province=KwaZulu-Natal')).json();assert.equal(areas.suggestions.length,1);assert.equal(areas.suggestions[0].area.area,'Durban');
 assert.equal((await fetch(base+'/shopper-discover.php?lat=-29&lat=-30&lon=31')).status,400);
});
test('Missing dataset fails closed instead of making a paid request',async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-open-missing-'));t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const server=http.createServer(createHandler({file:path.join(folder,'missing.sqlite')}));await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const r=await fetch('http://127.0.0.1:'+server.address().port+'/health');assert.equal(r.status,503);assert.match((await r.json()).error,/No paid provider fallback/);
});

test('Admin paging covers a dense locality with stable ties, no overlap and query-bound cursors',t=>{
 const {file,folder}=fixture(t),db=new DatabaseSync(file);
 const ins=db.prepare('INSERT INTO places(id,source_id,name,address,area,province,latitude,longitude,category,types,phone,email,website,source_records) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<205;i++){
  const id='ovt_'+i.toString(16).padStart(64,'0');
  ins.run(id,'dense-'+i,'Synthetic Salon '+i,'Test address','Durban','KwaZulu-Natal',-29.86,31.03,'variety','[]','','','','[]');
 }
 db.prepare("UPDATE metadata SET value='209' WHERE key='rows'").run();db.close();
 const d=openDirectory(file);t.after(()=>{d.close();fs.rmSync(folder,{recursive:true,force:true});});
 const q={lat:-29.86,lon:31.03,radius:5000,kind:'variety',scope:ADMIN_SCOPE,q:'salon'};
 let token='',found=[],pages=0;
 do{const page=d.discover({...q,pageCursor:token});assert.equal(page.matched,205);assert.equal(page.hasMore,!!page.nextCursor);assert(page.entries.length<=100);found.push(...page.entries.map(p=>p.id));token=page.nextCursor||'';pages++;assert(pages<=3);}while(token);
 assert.equal(pages,3);assert.equal(found.length,205);assert.equal(new Set(found).size,205);assert.deepEqual(found,[...found].sort());
 const first=d.discover(q);assert(first.nextCursor);
 for(const delta of [{q:'Synthetic'},{radius:10000},{kind:'spaza'},{limit:50},{pageCursor:'invalid'},{scope:undefined}])assert.throws(()=>d.discover({...q,pageCursor:first.nextCursor,...delta}),e=>e.status===400);
 const shopper=d.discover({...q,scope:undefined});assert.equal(shopper.returned,100);assert.equal(shopper.nextCursor,undefined);
});
