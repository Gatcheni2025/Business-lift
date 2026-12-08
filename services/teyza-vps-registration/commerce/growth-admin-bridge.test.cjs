'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createGrowthAdminBridge}=require('./growth-admin-bridge.cjs');
const {createReviewHandler,PREFIX}=require('../public-review-transport.cjs');
const {createReviewRuntime}=require('../public-review-runtime.cjs');
const token='a'.repeat(64),id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',admin={role:'admin',scope:'full'},nbc={role:'nbc',scope:'restricted'};
test('session-bound bridge refuses browser supplied identity, unconfirmed actions and nonadmins',async()=>{
 let calls=0;const db={query:async(sql,args)=>{calls++;assert.deepEqual(args[0],createHash('sha256').update(token).digest());return {rows:[{response:{status:200,result:{state:'approved'}}}]};}};
 const bridge=createGrowthAdminBridge({db,enabled:true}),input={id,decision:'approve',note:'Checked actual location and directory',confirmed:true};
 await assert.rejects(()=>bridge(nbc,token,'growth-location-decide',input),e=>e.status===403);
 await assert.rejects(()=>bridge(admin,token,'growth-location-decide',{...input,reviewer:'admin'}),e=>e.status===400);
 await assert.rejects(()=>bridge(admin,token,'growth-location-decide',{...input,confirmed:false}),e=>e.status===400);
 assert.equal(calls,0);assert.equal((await bridge(admin,token,'growth-location-decide',input)).state,'approved');
});
test('private runtime routes new commerce actions through original session hash and returns DB denial',async()=>{
 let state=403;const db={query:async(sql,args)=>{
 if(sql.includes('current_user AS role'))return {rows:[{role:'teyza_real_review',denied:{status:403}}]};
 assert.match(sql,/approved_growth_admin_queue/);assert.deepEqual(args[0],createHash('sha256').update(token).digest());
 return {rows:[{response:{status:state,result:{schema:1,totals:{},locations:[],advertisements:[]}}}]};}};
 const handle=await createReviewRuntime({db,key:Buffer.alloc(32),enabled:true});
 const req={method:'POST',url:PREFIX+'growth-list',headers:{authorization:'Bearer '+token,'content-type':'application/json','content-length':'2'},readBytes:async()=>Buffer.from('{}')};
 assert.equal((await handle({...req,headers:{...req.headers,authorization:''}})).status,401);
 assert.equal((await handle(req)).status,403);state=200;assert.equal((await handle(req)).status,200);
});
