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

test('address-only approved listings are searchable without creating map pins or leaking private fields',async()=>{
 const row={id:item.id,name:'Fixture shop',category:'spaza',businessType:'spaza_shop',address:'Verified address',area:'Test area',city:'Durban',province:'KwaZulu-Natal',mapPublicationPending:true,teyzaVerified:true};
 let entries=[row],calls=0;
 const db={query:async(q,args)=>{calls++;assert.match(q,/public_approved_business_search/);assert.deepEqual(args,['Fixture']);return {rows:[{response:{status:200,result:{schema:1,provider:'teyza_verified_search',entries}}}]};}};
 const h=createApprovedListings({db,enabled:true});
 const req={method:'GET',url:ROUTE+'?q=Fixture'};
 assert.deepEqual((await h(req)).body.entries,[row]);
 assert.equal((await h({...req,url:ROUTE+'?q=x'})).status,400);
 assert.equal((await h({...req,url:ROUTE+'?q=Fixture&lat=0'})).status,400);
 assert.equal(calls,1);
 entries=[{...row,ownerEmail:'private@example.invalid'}];
 assert.equal((await h(req)).status,503);
});

test('public card fields permit only declared cash and explicitly shared verified phone numbers',async()=>{
 let entries=[{...item,cashAccepted:true,onlinePaymentsAccepted:false,publicPhone:'+27820000001',publicWhatsApp:null}];
 const db={query:async()=>({rows:[{response:{status:200,result:{schema:1,provider:'teyza_verified',entries}}}]})};
 const h=createApprovedListings({db,enabled:true});
 assert.equal((await h(req)).status,200);
 for(const extra of [{onlinePaymentsAccepted:true},{publicPhone:'private@example.invalid'},{ownerEmail:'private@example.invalid'}]){
  entries=[{...item,cashAccepted:true,onlinePaymentsAccepted:false,publicPhone:null,publicWhatsApp:null,...extra}];
  assert.equal((await h(req)).status,503);
 }
});

test('public photos are owner-bound first-party versioned URLs and read-only JPEG responses',async()=>{
 const {createApprovedPhoto}=require('./approved-listings-runtime.cjs'),{createHash}=require('node:crypto');
 const bytes=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(128),Buffer.from('ffd9','hex')]);
 const digest=createHash('sha256').update(bytes).digest('hex'),path='/public-business-logos/'+item.id+'-'+digest+'.jpg',url='https://teyza.co.za'+path;
 let entries=[{...item,cashAccepted:true,onlinePaymentsAccepted:false,publicPhone:null,publicWhatsApp:null,logoUrl:url}];
 const db={query:async(q,args)=>q.includes('public_business_photo_read')?{rows:[{photo:args[0]===item.id&&args[1]===digest?bytes:null}]}:{rows:[{response:{status:200,result:{schema:1,provider:'teyza_verified',entries}}}]}};
 const h=createApprovedListings({db,enabled:true}),read=createApprovedPhoto({db,enabled:true});
 assert.equal((await h(req)).body.entries[0].logoUrl,url);
 for(const bad of ['https://example.invalid'+path,url+'?x=1',url.replace(item.id,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')]){
  entries=[{...entries[0],logoUrl:bad}];assert.equal((await h(req)).status,503);
 }
 assert.deepEqual(await read({method:'GET',url:path}),{status:200,bytes});
 assert.equal((await read({method:'POST',url:path})).status,405);
 assert.equal((await read({method:'GET',url:path+'?private=1'})).status,404);
 assert.equal((await read({method:'GET',url:path.replace(digest,'0'.repeat(64))})).status,404);
 assert.equal((await createApprovedPhoto({db})({method:'GET',url:path})).status,404);
 const corrupted=createApprovedPhoto({db:{query:async()=>({rows:[{photo:Buffer.alloc(128)}]})},enabled:true});
 assert.equal((await corrupted({method:'GET',url:path})).status,503);
});
