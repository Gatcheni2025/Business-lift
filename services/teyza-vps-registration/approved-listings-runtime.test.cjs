'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createApprovedListings,ROUTE}=require('./approved-listings-runtime.cjs');
const item={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',name:'Fixture shop',businessType:'spaza_shop',shopCategory:'spaza',area:'Test area',address:'Test business',latitude:-29.85,longitude:31.02,directoryPlaceId:null,teyzaVerified:true,sellingEnabled:false};
const req={method:'GET',url:ROUTE+'?lat=-29.85&lon=31.02&radius=3000&category=spaza'};
test('approved-only bounded public projection',async()=>{
 let calls=0,entries=[item];
 const db={query:async(q,args)=>{calls++;assert.deepEqual(args,[-29.85,31.02,3000,'spaza']);return {rows:[{response:{status:200,result:{schema:1,provider:'teyza_verified',entries}}}]};}};
 const h=createApprovedListings({db,enabled:true});
 assert.deepEqual((await h(req)).body.entries,[item]);
 assert.equal((await h({...req,url:req.url+'&lat=0'})).status,400);
 assert.equal((await h({...req,method:'POST'})).status,405);
 assert.equal((await createApprovedListings({db})(req)).status,404);
 assert.equal(calls,1);
 for(const x of [{...item,ownerEmail:'private@example.invalid'},{...item,sellingEnabled:true},{...item,teyzaVerified:false}]){entries=[x];assert.equal((await h(req)).status,503);}
});

test('SQL failure reports only safe SQLSTATE, never database error details',async()=>{
 const logs=[];
 const db={query:async()=>{throw Object.assign(Error('private fixture details'),{code:'42501'});}};
 const h=createApprovedListings({db,enabled:true,diagnostic:x=>logs.push(x)});
 assert.equal((await h(req)).status,503);
 assert.deepEqual(logs,['APPROVED_LISTINGS query_failed sqlstate=42501']);
});
