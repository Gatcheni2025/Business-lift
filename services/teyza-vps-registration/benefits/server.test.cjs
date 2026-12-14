'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {existsSync}=require('node:fs');
const {page,createServer,transcode}=require('./server.cjs');
test('public page escapes untrusted text, has no shopper fields and only uses public numbers',()=>{
 const html=page({info:{name:'<script>alert(1)</script>',address:'A & B',email:'secret',phone:'not a phone'},products:[{name:'Tea',price:5000}],offers:[{title:'<img>',price:800}]});
 assert.doesNotMatch(html,/<script>|<img>|secret|tel:/);
 assert.match(html,/R50.00/);
});
test('public transport enforces authenticated API and safe origins before reaching PostgreSQL',async t=>{
 const s=createServer({pool:{connect:()=>assert.fail('Unexpected database call')},verify:async()=>({emailVerified:false})});
 await new Promise(r=>s.listen(0,'127.0.0.1',r));
 t.after(()=>s.close());
 const url='http://127.0.0.1:'+s.address().port+'/local/v1';
 const req=headers=>fetch(url,{method:'POST',body:'{}',headers:{'content-type':'application/json',...headers}});
 assert.equal((await req({})).status,401);
 assert.equal((await req({origin:'https://invalid.example'})).status,403);
 assert.equal((await req({authorization:'Bearer '+('a'.repeat(30))})).status,401);
 assert.equal((await fetch(url)).status,404);
});
test('media rejects untrusted data',()=>{
 assert.throws(()=>transcode(Buffer.from('<html>').toString('base64')),{status:400});
});
test('status photos and MP4 clips are re-encoded',{skip:!existsSync('/usr/bin/ffmpeg')},async()=>{
 for(const video of [false,true]){
  const args=['-v','error','-f','lavfi','-i','color=c=red:s=100x100:d=1','-threads','1','-metadata','comment=PRIVATE-METADATA',...video?['-c:v','libx264','-movflags','frag_keyframe+empty_moov','-f','mp4']:['-frames:v','1','-f','image2pipe','-c:v','mjpeg'],'pipe:1'];
  const fixture=spawnSync('/usr/bin/ffmpeg',args);
  assert.equal(fixture.status,0);
  const result=await transcode(fixture.stdout.toString('base64'));
  assert.equal(result.mime,video?'video/mp4':'image/jpeg');
  assert.ok(!result.bytes.includes('PRIVATE-METADATA'));
 }
});
