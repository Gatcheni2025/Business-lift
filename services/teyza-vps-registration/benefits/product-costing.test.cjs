'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {execute}=require('./actions-product-costing.cjs');
const a='11111111-0000-0000-0000-000000000001',b='22222222-0000-0000-0000-000000000001';
test('Private costing: verify listing owner, never return costs in public feeds or other accounts',async t=>{
 const db=new Client();await db.connect();t.after(()=>db.end());
 await db.query("SET search_path=tz_local,pg_catalog");
 const api=async(u,action,data)=>{
  await db.query('BEGIN');
  try{await db.query('SET LOCAL ROLE teyza_local_api');const x=await execute(db,{firebaseUid:u,providerId:'google.com',providerSubject:u,email:u+'@example.org'},action,data);await db.query('COMMIT');return x;}
  catch(e){await db.query('ROLLBACK');throw e;}
 };
 const record={owner:a,name:'Bread 700 g',category:'Groceries',priceCents:2200,costCents:1739};
 const p=await api('a','sourcing_save',record);
 assert.equal((await api('a','sourcing_products',{owner:a})).products.find(r=>r.id===p.id).costCents,1739);
 assert.equal((await api('b','sourcing_products',{owner:b})).products.some(r=>r.id===p.id),false);
 await assert.rejects(api('b','sourcing_products',{owner:a}),{status:403});
 await assert.rejects(api('s','sourcing_save',record),{status:403});
 await assert.rejects(api('b','sourcing_save',{...record,owner:b,id:p.id}),{status:409});
 await assert.rejects(api('b','sourcing_remove',{owner:b,id:p.id}),{status:409});
 await assert.rejects(api('a','sourcing_save',{...record,costCents:-1}),{status:400});
 const feed=await api('s','near',{lat:-29.85,lon:31.02,km:5});
 assert.equal(JSON.stringify(feed).includes('costCents'),false);
 assert.equal(JSON.stringify(feed).includes(p.id),false);
 const item=(await db.query('SELECT id,name,category,price FROM stock WHERE shop=$1',[b])).rows[0];
 await assert.rejects(api('a','advert_product',{owner:a,id:item.id}),{status:409});
 await assert.rejects(api('a','sourcing_save',{...record,catalogueProduct:item.id,priceCents:item.price}),{status:409});
 await api('a','sourcing_save',{...record,id:p.id,costCents:1600});
 assert.equal((await api('a','sourcing_products',{owner:a})).products.find(r=>r.id===p.id).costCents,1600);
 await api('a','sourcing_remove',{owner:a,id:p.id});
 assert.equal((await api('a','sourcing_products',{owner:a})).products.some(r=>r.id===p.id),false);
});
