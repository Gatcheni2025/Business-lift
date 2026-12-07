'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createReviewHandler,makeReviewClient,PREFIX}=require('./public-review-transport.cjs');
const {createReviewRuntime}=require('./public-review-runtime.cjs');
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
