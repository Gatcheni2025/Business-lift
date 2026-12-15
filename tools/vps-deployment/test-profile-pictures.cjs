const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require(process.cwd()+'/test-server.cjs');
const {spawnSync}=require('node:child_process');
const image=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=red:s=640x640','-threads','1','-frames:v','1','-metadata','comment=REMOVE_ME','-c:v','png','-f','image2pipe','pipe:1']);
test('authenticated profile image flow rejects a false owner, invalid image and unauthenticated requests',async t=>{
 assert.equal(image.status,0);
 const photo=image.stdout.toString('base64');
 const shop='00000000-0000-4000-a000-000000000001';
 let written=0;
 const db={release(){},async query(sql,args){
  if(sql.includes('edit_picture_v1')){
   assert.equal(args[0],'signed-in');assert.equal(args[4],shop);assert.equal(args[5],'save');
   assert.equal(args[7].subarray(0,3).toString('hex'),'ffd8ff');assert(!args[7].includes('REMOVE_ME'));written++;
   return {rows:[{result:{revision:'now'}}]};
  }
 }};
 const server=createServer({verify:async()=>({firebaseUid:'signed-in',providerId:'google.com',providerSubject:'verified',email:'sample@example.test',emailVerified:true}),pool:{
  query:async()=>({rows:[{shop}]}),connect:async()=>db}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 const send=async(data,auth=true)=>fetch('http://127.0.0.1:'+server.address().port+'/local/v1',{method:'POST',headers:{'Content-Type':'application/json',...auth?{Authorization:'Bearer '+'t'.repeat(40)}:{}},body:JSON.stringify({action:'profilePicture',data})});
 const d={op:'save',revision:'empty:',owner:shop,media:photo};
 assert.equal((await send(d,false)).status,401);
 assert.equal((await send({...d,uid:'other'})).status,400);
 assert.equal((await send({...d,owner:shop.slice(0,-1)+'2'})).status,403);
 assert.equal((await send({...d,media:'ZmFrZQ=='})).status,400);
 assert.equal((await send(d)).status,200);
 assert.equal(written,1);
});
