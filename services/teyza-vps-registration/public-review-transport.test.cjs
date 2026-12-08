'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createReviewHandler,makeReviewClient,PREFIX}=require('./public-review-transport.cjs');
const {createReviewRuntime,createConfiguredReviewRuntime}=require('./public-review-runtime.cjs');
const {createServer}=require('./real-evidence-gateway.cjs');
const staff={role:'admin',scope:'full'},nbc={role:'nbc',scope:'restricted'},token='a'.repeat(64);
test('disabled and missing session stop before reading body',async()=>{
 let calls=0,reads=0;
 const bridge=async()=>{calls++;return {};};
 const request={method:'POST',url:PREFIX+'attestations',headers:{'content-type':'application/json','content-length':'2'},readBytes:async()=>{reads++;return Buffer.from('{}');}};
 assert.equal((await createReviewHandler({bridge})(request)).status,404);
 const handler=createReviewHandler({bridge,enabled:true});
 assert.equal((await handler(request)).status,401);
 assert.equal((await handler({...request,url:PREFIX+'unrecognized'})).status,404);
 assert.deepEqual([calls,reads],[0,0]);
});
test('real socket forwards original session, restricts role and scrubs image buffer',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-review-ci-')),socket=path.join(dir,'review.sock'),image=Buffer.from([255,216,255,255,217]);let calls=0;
 const handler=createReviewHandler({enabled:true,bridge:async(id,t,action,input)=>{
  calls++;assert.equal(t,token);assert.deepEqual(id,staff);
  if(action==='view'){assert.deepEqual(input,{id:'fixture'});return {mime:'image/jpeg',bytes:image};}
  if(action==='final-decide')throw Object.assign(Error('Locked'),{status:404});
  return {items:[],businessApprovalEnabled:false};
 }});
 const server=createServer(handler);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(socket,resolve);});
 try{
  const client=makeReviewClient({socketPath:socket});
  await assert.rejects(()=>client(nbc,token,'attestations',{}),e=>e.status===403);
  await assert.rejects(()=>client(staff,'bad','attestations',{}),e=>e.status===403);
  assert.equal(calls,0);
  assert.deepEqual(await client(staff,token,'attestations',{}),{items:[],businessApprovalEnabled:false});
  const r=await client(staff,token,'view',{id:'fixture'});
  assert.equal(r.mime,'image/jpeg');assert.deepEqual(Buffer.from(r.base64,'base64'),Buffer.from([255,216,255,255,217]));
  assert(image.every(v=>v===0));
  await assert.rejects(()=>client(staff,token,'final-decide',{}),e=>e.status===404);
 }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
});
test('runtime refuses a broad database role; DB rejects invalid staff session',async()=>{
 const key=Buffer.alloc(32),db=role=>({query:async()=>({rows:[{role,denied:{status:403},response:{status:403}}]})});
 await assert.rejects(()=>createReviewRuntime({db:db('postgres'),key}));
 const h=await createReviewRuntime({db:db('teyza_real_review'),key,enabled:true});
 const r=await h({method:'POST',url:PREFIX+'attestations',headers:{authorization:'Bearer '+token,'content-type':'application/json','content-length':'2'},readBytes:async()=>Buffer.from('{}')});
 assert.equal(r.status,403);
});

test('configured final review is disabled by default and requires both explicit flags',async()=>{
 const db={query:async()=>({rows:[{role:'teyza_real_review',denied:{status:403}}]})},key=Buffer.alloc(32);
 const request=action=>({method:'POST',url:PREFIX+action,headers:{authorization:'Bearer '+token,'content-type':'application/json','content-length':'2'},readBytes:async()=>Buffer.from('{}')});
 const h=await createConfiguredReviewRuntime({db,key,enabled:true});
 assert.equal((await h(request('final-list'))).status,404);
 assert.equal((await h(request('membership-status'))).status,404);
 await assert.rejects(()=>createConfiguredReviewRuntime({db,key,enabled:true,finalReady:true}));
 await assert.rejects(()=>createConfiguredReviewRuntime({db,key,enabled:true,membershipReady:true}));
 await assert.rejects(()=>createConfiguredReviewRuntime({db,key,enabled:false,finalReady:true,membershipReady:true}));
});
test('configured review uses the database history verdict and never approves incomplete or legacy identities',async()=>{
 const id='12345678-1234-1234-1234-123456789abc',key=Buffer.alloc(32);
 const {REVIEW_CHECKS}=require('./registration-policy.cjs');
 const ctx={id,revision:1,evidenceReviewerMatches:true,snapshotHash:'b'.repeat(64),firebaseUid:'fixture-owner',provider:'google.com',providerSubject:'fixture-subject',verifiedEmail:'fixture@example.invalid',placeId:null,claimKind:'new',mode:'voucher',location:{addressReviewAccepted:true,mapPublicationPending:true}};
 let verdict={complete:false,hasRegistration:false,identityConflict:false},writes=0,directoryCalls=0,historyCalls=0,continuationCalls=0,allowPending=false;
 const db={query:async(sql,args)=>{
  if(sql.includes('current_user AS role'))return {rows:[{role:'teyza_real_review',denied:{status:403}}]};
  if(sql.includes('public_final_admin_queue'))return {rows:[{response:{status:200,result:{items:[]}}}]};
  if(sql.includes('public_final_admin_context'))return {rows:[{response:{status:200,result:ctx}}]};
  if(sql.includes('legacy_registration_verdict')){historyCalls++;assert.deepEqual(args,['fixture-owner','google.com','fixture-subject','fixture@example.invalid',null]);return {rows:[{response:verdict}]};}
  if(sql.includes('pending_legacy_registration_allowed')){continuationCalls++;assert.deepEqual(args,[id]);return {rows:[{allowed:allowPending}]};}
  if(sql.includes('public_final_admin_review')){writes++;assert.equal(allowPending,true);return {rows:[{response:{status:200,result:{state:'approved'}}}]};}
  throw Error('Unexpected query');
 }};
 const h=await createConfiguredReviewRuntime({db,key,enabled:true,membershipReady:true,finalReady:true,fetchImpl:async()=>{directoryCalls++;throw Error('Unexpected directory request');}});
 const request=(action,input)=>{const s=JSON.stringify(input);return {method:'POST',url:PREFIX+action,headers:{authorization:'Bearer '+token,'content-type':'application/json','content-length':String(Buffer.byteLength(s))},readBytes:async()=>Buffer.from(s)};};
 assert.deepEqual((await h(request('final-list',{offset:0}))).body,{items:[]});
 const input={id,revision:1,decision:'approve',checks:Object.fromEntries(REVIEW_CHECKS.map(k=>[k,true])),reason:'Fixture review only'};
 assert.equal((await h(request('final-decide',input))).status,409);
 verdict={complete:true,hasRegistration:true,identityConflict:false};
 assert.equal((await h(request('final-decide',input))).status,409);
 verdict={complete:true,hasRegistration:false,identityConflict:true};
 assert.equal((await h(request('final-decide',input))).status,409);
 assert.deepEqual([historyCalls,directoryCalls,writes,continuationCalls],[3,0,0,1]);
 verdict={complete:true,hasRegistration:true,identityConflict:false};allowPending=true;
 const approved=await h(request('final-decide',input));assert.equal(approved.status,200);assert.equal(approved.body.state,'approved');assert.deepEqual([historyCalls,directoryCalls,writes,continuationCalls],[4,0,1,2]);
});

test('migration review requires explicit confirmation, note and private DB eligibility',async()=>{
 const {createFinalReview}=require('./public-final-review.cjs'),{REVIEW_CHECKS}=require('./registration-policy.cjs');
 const id='12345678-1234-1234-1234-123456789abc',key='a'.repeat(64),identity={role:'admin',scope:'full'};
 const ctx={id,revision:1,evidenceReviewerMatches:true,snapshotHash:'b'.repeat(64),firebaseUid:'fixture-owner',provider:'google.com',providerSubject:'fixture-subject',verifiedEmail:'fixture@example.invalid',placeId:null,claimKind:'new',mode:'voucher',location:{addressReviewAccepted:true,mapPublicationPending:true}};
 let eligible=false,writes=0;
 const review=createFinalReview({enabled:true,checkHistoricalRegistration:async()=>({complete:true,hasRegistration:true,identityConflict:true}),db:{query:async(sql,args)=>{
  if(sql.includes('public_final_admin_context'))return {rows:[{response:{status:200,result:ctx}}]};
  if(sql.includes('legacy_migration_approval_ready'))return {rows:[{allowed:eligible}]};
  if(sql.includes('public_final_admin_migration_review')){writes++;assert.equal(args[4],'Verified migrated business and billing history');return {rows:[{response:{status:200,result:{businessApproved:true}}}]};}
  throw Error('Unexpected query');
 }}});
 const input={id,revision:1,decision:'approve',checks:Object.fromEntries(REVIEW_CHECKS.map(k=>[k,true])),reason:'Verified migrated business and billing history'};
 await assert.rejects(()=>review(identity,key,'decide',input),e=>e.status===409);
 await assert.rejects(()=>review(identity,key,'decide',{...input,migrationConfirmed:true}),e=>e.status===409);
 eligible=true;
 await assert.rejects(()=>review(identity,key,'decide',{...input,migrationConfirmed:true,reason:'Too short'}),e=>e.status===400);
 await assert.rejects(()=>review({role:'nbc',scope:'province'},key,'decide',{...input,migrationConfirmed:true}),e=>e.status===403);
 assert.equal(writes,0);
 assert.equal((await review(identity,key,'decide',{...input,migrationConfirmed:true})).businessApproved,true);
 assert.equal(writes,1);
});
