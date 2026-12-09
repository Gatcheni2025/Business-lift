'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{createAdHandler,BUILDER,IMAGE}=require('./premium-ad-runtime-v3.cjs');
const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150),Buffer.from('ffd9','hex')]);
test('owner-authenticated private creative scan and save; public image denied until published',async()=>{
 const calls=[];let published=false,scans=0;
 const db={query:async(sql,args)=>{calls.push({sql,args});if(sql.includes('public_paid_ad_image'))return {rows:[{image:published?jpeg:null}]};return {rows:[{response:{status:200,result:{registrationId:id,schema:1}}}]};}};
 const h=createAdHandler({db,verify:async()=>({emailVerified:true,firebaseUid:'owner',providerId:'google.com',providerSubject:'sub',email:'owner@example.invalid'}),scan:async b=>{scans++;return b;},other:async()=>({status:202})});
 const req=(body,auth=true)=>{const raw=Buffer.from(JSON.stringify(body));return {url:BUILDER,method:'POST',headers:{authorization:auth?'Bearer '+'x'.repeat(40):'','content-length':String(raw.length),'content-type':'application/json'},readBytes:async()=>raw};};
 const b={action:'save',business:id,revision:0,details:{title:'Fresh offer',message:'Information about offer',mode:'once',capped:true,blocks:1,offerPrice:'R25',area:'Durban'},imageBase64:jpeg.toString('base64'),consent:true};
 assert.equal((await h(req(b,false))).status,401);
 assert.equal((await h(req({...b,consent:false}))).status,400);assert.equal(scans,0);
 assert.equal((await h(req({...b,details:{...b.details,templateKey:'unknown'}}))).status,400);
 assert.equal((await h(req({...b,details:{...b.details,templateKey:'corporate_blue'}}))).status,200);
 assert.equal(JSON.parse(calls.at(-1).args[6]).templateKey,'corporate_blue');assert.equal(scans,1);assert.match(calls.at(-1).sql,/owner_ad_creative_save/);
 assert.equal((await h({url:IMAGE+'?id='+id,method:'GET'})).status,404);published=true;
 assert.deepEqual((await h({url:IMAGE+'?id='+id,method:'GET'})).image,jpeg);
});
