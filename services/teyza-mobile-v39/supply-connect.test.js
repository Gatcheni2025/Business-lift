'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {categories,validate,catalogueDemand,createSupplyConnect}=require('./supply-connect');
const account=(uid,status='approved')=>({uid,category:'retail',approvalStatus:status,shopName:uid});
const base={category:'Bread & bakery',name:'White bread',brand:'Example bakery',unit:'700g',area:'Umlazi, Durban',quantity:300,priceCents:1400,period:'monthly',kind:'demand'};
function fakeDb(){
 const data=new Map();
 const doc=path=>({id:path.split('/').at(-1),async get(){return snap(path)},async set(d){data.set(path,d)},async delete(){data.delete(path)}});
 const snap=path=>({id:path.split('/').at(-1),exists:data.has(path),data:()=>data.get(path)});
 function query(path,filters=[],limit=Infinity,after=null){
  return {doc:id=>doc(path+'/'+id),where:(k,_op,v)=>query(path,[...filters,[k,v]],limit,after),orderBy:()=>query(path,filters,limit,after),
   limit:n=>query(path,filters,n,after),startAfter:id=>query(path,filters,limit,id),
   async get(){return {docs:[...data.keys()].filter(k=>k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/')).sort().filter(k=>!after||k.split('/').at(-1)>after).filter(k=>filters.every(([f,v])=>data.get(k)[f]===v)).slice(0,limit).map(snap)}}};
 }
 return {data,doc,collection:query,runTransaction:async fn=>fn({get:r=>r.get(),delete:r=>r.delete()})};
}
test('category breadth, private cost optional, strict money and pack validation',()=>{
 assert.ok(categories.length>=70);
 const r=validate({...base,priceCents:null},account('buyer'));
 assert.equal(r.priceCents,null);
 assert.equal(r.matchKey,validate({...base,name:' WHITE  BREAD '},account('buyer')).matchKey);
 assert.notEqual(r.matchKey,validate({...base,unit:'600g'},account('buyer')).matchKey);
 assert.notEqual(r.matchKey,validate({...base,brand:'different'},account('buyer')).matchKey);
 assert.throws(()=>validate({...base,priceCents:-1},account('buyer')));
 assert.throws(()=>validate({...base,quantity:1.4},account('buyer')));
 assert.throws(()=>validate({...base,productId:'foreign'},account('buyer'),{ownerUid:'someone-else',status:'draft',priceCents:1800}));
 assert.equal(validate({...base,productId:'mine',sellingCents:1},account('buyer'),{ownerUid:'buyer',status:'draft',priceCents:1800}).sellingCents,1800);
});
test('matching respects locality, verified supply, minimum quantity, privacy and ownership',async()=>{
 const db=fakeDb();
 for(const uid of ['buyer','supplier','other','pending'])db.data.set('teyzaSellerAccounts/'+uid,account(uid,uid==='pending'?'pending':'approved'));
 const svc=createSupplyConnect({db,clock:()=>123,rate:async()=>{},workspaceScope:a=>a.teyzaAdmin?'full':null});
 const call=(uid,action,data)=>svc.execute({uid},action,data);
 const r=await call('buyer','supply_connect_save',base);
 assert.equal(r.matches,0);
 const offer={...base,kind:'offer',quantity:100,priceCents:1200,deliveryCents:0};
 assert.equal((await call('supplier','supply_connect_save',offer)).matches,1);
 await call('other','supply_connect_save',{...offer,area:'Durban Central'});
 await assert.rejects(call('pending','supply_connect_save',offer),{status:403});
 const m=await call('buyer','supply_connect_match',{id:r.id});assert.equal(m.matches,1);
 const own=await call('buyer','supply_connect_list');assert.equal(own.records.length,1);assert.equal(own.records[0].priceCents,1400);assert.equal(own.records[0].ownerUid,undefined);
 assert.deepEqual(Object.keys(m).sort(),['matchSampleLimited','matches']);
 await assert.rejects(call('other','supply_connect_remove',{id:r.id}),{status:404});
 await assert.rejects(call('other','ops_supply_connect_report',{}),{status:403});
 const report=await svc.execute({uid:'admin',teyzaAdmin:true},'ops_supply_connect_report',{});assert.equal(report.records.length,3);
 await call('supplier','supply_connect_save',{...offer,quantity:500});
 assert.equal((await call('buyer','supply_connect_match',{id:r.id})).matches,0);
 await call('buyer','supply_connect_remove',{id:r.id});
 assert.equal((await call('buyer','supply_connect_list')).records.length,0);
});

test('canonical capture stores cost apart from selling price and refuses portion mismatch',()=>{
 const row={id:'catalog_tomatoes-500-g',priceCents:1800,saleUnit:'original_pack'};
 const r=catalogueDemand(account('buyer'),row,{area:'Umlazi, Durban',quantity:30,priceCents:1200},123);
 assert.equal(r.record.sellingCents,1800);assert.equal(r.record.priceCents,1200);assert.equal(r.record.unit,'500 g');assert.equal(r.record.category,'Fruit & vegetables');assert.equal(row.priceCents,1800);assert.equal(row.costPrice,undefined);
 assert.throws(()=>catalogueDemand(account('buyer'),{...row,saleUnit:'portion'},{area:'Umlazi',quantity:30},123));
});
