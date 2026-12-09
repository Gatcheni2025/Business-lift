'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{createAdminAdStudio}=require('./admin-ad-studio-v5.cjs');
const admin={role:'admin',scope:'full'},nbc={role:'nbc',scope:'restricted'},token='a'.repeat(64),other='b'.repeat(64),id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
test('bounded private image upload requires full Admin and scans before immutable save',async()=>{
 const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150),Buffer.from('ffd9','hex')]);let scans=0,saves=0;
 const db={query:async(sql,args)=>{if(sql.includes('upload_allowed'))return {rows:[{allowed:true}]};assert.match(sql,/admin_ad_create/);assert.deepEqual(args[4],jpeg);saves++;return {rows:[{response:{status:200,result:{state:'pending_review'}}}]};}};
 const h=createAdminAdStudio({db,scan:async b=>{scans++;return Buffer.from(b);}});
 const begin={action:'begin',id,size:jpeg.length},chunk={action:'chunk',id,index:0,base64:jpeg.toString('base64')},save={action:'save',id,business:id,details:{title:'Local offer',message:'Information about this offer',offerPrice:'R25',area:'Durban',blocks:1,confirmed:true},note:'Authorized business promotion'};
 await assert.rejects(()=>h(nbc,token,begin),e=>e.status===403);
 await h(admin,token,begin);
 await assert.rejects(()=>h(admin,other,chunk),e=>e.status===409);
 await assert.rejects(()=>h(admin,token,{...chunk,index:1}),e=>e.status===400);
 await h(admin,token,chunk);await h(admin,token,chunk);
 assert.equal(scans,0);assert.equal((await h(admin,token,save)).state,'pending_review');assert.equal(scans,1);assert.equal(saves,1);
 await assert.rejects(()=>h(admin,token,save),e=>e.status===409);
});
test('expired, oversized and incomplete uploads never scan',async()=>{
 let now=0,scans=0;const h=createAdminAdStudio({clock:()=>now,db:{query:async()=>({rows:[{allowed:true}]})},scan:async()=>{scans++;}});
 await assert.rejects(()=>h(admin,token,{action:'begin',id,size:524289}),e=>e.status===409);
 await h(admin,token,{action:'begin',id,size:150});now=240001;
 await assert.rejects(()=>h(admin,token,{action:'chunk',id,index:0,base64:'AAAA'}),e=>e.status===409);
 assert.equal(scans,0);
});

test('invalid private session is denied before interpreting any studio action',async()=>{
 const h=createAdminAdStudio({db:{query:async()=>({rows:[{allowed:false}]})},scan:async()=>{throw Error('Must not scan');}});
 await assert.rejects(()=>h(admin,token,{}),e=>e.status===403);
});

test('map pin publication requires full active Admin and explicit valid location',async()=>{let calls=0;const h=createAdminAdStudio({db:{query:async(sql,args)=>{if(sql.includes('upload_allowed'))return {rows:[{allowed:true}]};assert.match(sql,/admin_publish_verified_map_pin/);assert.equal(args[1],id);calls++;return {rows:[{response:{status:200,result:{state:'published'}}}]};}},scan:async()=>{throw Error('No image upload expected');}});const x={action:'map-pin',business:id,latitude:-29.85,longitude:31.02,note:'Address verified using public map reference',confirmed:true};await assert.rejects(()=>h(nbc,token,x),e=>e.status===403);await assert.rejects(()=>h(admin,token,{...x,latitude:0}),e=>e.status===409);assert.equal((await h(admin,token,x)).state,'published');assert.equal(calls,1);});

test('full Admin saves and publishes a selected template in one operation',async()=>{
 const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150),Buffer.from('ffd9','hex')]);let published=0;
 const h=createAdminAdStudio({db:{query:async(sql,args)=>{if(sql.includes('upload_allowed'))return {rows:[{allowed:true}]};assert.match(sql,/admin_ad_save_publish/);assert.equal(JSON.parse(args[3]).templateKey,'food_dark');published++;return {rows:[{response:{status:200,result:{id,state:'published'}}}]};}},scan:async b=>Buffer.from(b)});
 const b={action:'save',id,business:id,details:{title:'Local offer',message:'Information about this offer',offerPrice:'R25',area:'Durban',blocks:1,confirmed:true,templateKey:'food_dark'},note:'Admin confirmed authorization',publish:true};
 await h(admin,token,{action:'begin',id,size:jpeg.length});await h(admin,token,{action:'chunk',id,index:0,base64:jpeg.toString('base64')});
 await assert.rejects(()=>h(admin,token,{...b,details:{...b.details,templateKey:'unknown'}}),e=>e.status===400);
 await assert.rejects(()=>h(nbc,token,b),e=>e.status===403);
 assert.equal((await h(admin,token,b)).state,'published');assert.equal(published,1);
});

test('profile publication uses separate authorized photo and verified contact actions',async()=>{
 const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150),Buffer.from('ffd9','hex')]);let photos=0,contacts=0;
 const h=createAdminAdStudio({db:{query:async(sql,args)=>{if(sql.includes('upload_allowed'))return {rows:[{allowed:true}]};if(sql.includes('admin_public_contacts')){assert.equal(args[2],true);assert.equal(args[3],false);contacts++;}else{assert.match(sql,/admin_public_storefront/);assert.deepEqual(args[3],jpeg);photos++;}return {rows:[{response:{status:200,result:{state:'published'}}}]};}},scan:async b=>Buffer.from(b)});
 const contact={action:'profile-contacts',business:id,call:true,chat:false,note:'Owner authorized business calls',confirmed:true};
 await assert.rejects(()=>h(nbc,token,contact),e=>e.status===403);assert.equal((await h(admin,token,contact)).state,'published');
 const photo={action:'save',id,business:id,photo:true,note:'Owner authorized storefront photo',confirmed:true};await h(admin,token,{action:'begin',id,size:jpeg.length});await h(admin,token,{action:'chunk',id,index:0,base64:jpeg.toString('base64')});
 await assert.rejects(()=>h(admin,token,{...photo,confirmed:false}),e=>e.status===400);
 assert.equal((await h(admin,token,photo)).state,'published');assert.equal(photos,1);assert.equal(contacts,1);
});

test('independent advertisers require explicit name and full Admin, not a fake listing',async()=>{
 const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150),Buffer.from('ffd9','hex')]);let writes=0;
 const h=createAdminAdStudio({db:{query:async(sql,args)=>{if(sql.includes('upload_allowed'))return {rows:[{allowed:true}]};assert.match(sql,/admin_ad_save_publish/);assert.equal(args[2],null);assert.equal(JSON.parse(args[3]).advertiserName,'Independent advertiser');writes++;return {rows:[{response:{status:200,result:{state:'published'}}}]};}},scan:async b=>Buffer.from(b)});
 const save={action:'save',id,business:null,details:{title:'Local offer',message:'Information about this offer',offerPrice:'R25',area:'Durban',blocks:1,confirmed:true,templateKey:'food_dark',advertiserName:'Independent advertiser'},note:'Authorized independent promotion',publish:true};
 await h(admin,token,{action:'begin',id,size:jpeg.length});await h(admin,token,{action:'chunk',id,index:0,base64:jpeg.toString('base64')});
 await assert.rejects(()=>h(nbc,token,save),e=>e.status===403);await assert.rejects(()=>h(admin,token,{...save,details:{...save.details,advertiserName:''}}),e=>e.status===400);
 assert.equal((await h(admin,token,save)).state,'published');assert.equal(writes,1);
});
