'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createEvidenceHandler,createEvidenceServer}=require('./native-owner-pilot-evidence.cjs');
const bearer='vps1.'+'b'.repeat(43);
const ctx={intakeId:crypto.randomUUID(),contextHash:'a'.repeat(64),legalType:'individual',assets:[]};
function fixture(){
 let scanner=0,save=0,allowed=true,rawReads=0;const assets=[];
 const handler=createEvidenceHandler({pool:{query:async(sql,args)=>{
  if(sql.includes('context('))return {rows:[{response:allowed?{...ctx,assets:[...assets]}:null}]};
  assert.equal(args[0],crypto.createHash('sha256').update(bearer).digest('hex'));save++;assets.push({slot:args[3],kind:args[4]});return {rows:[{response:true}]};
 }},processImage:async bytes=>{scanner++;return Buffer.from(bytes);},seal:()=>({iv:Buffer.alloc(12),tag:Buffer.alloc(16),ciphertext:Buffer.alloc(5)}),encryptionKey:Buffer.alloc(32)});
 const request={action:'owner_evidence_upload',bearer,slot:'legal',kind:'passport',mime:'image/png',length:5,consent:true,readBytes:async()=>{rawReads++;return Buffer.from([1,2,3,4,5]);}};
 return {handler,request,deny:()=>allowed=false,counters:()=>[scanner,save,rawReads]};
}
test('owner session checked before reading image, invalid types and missing consent denied',async()=>{const f=fixture();assert.equal((await f.handler({...f.request,bearer:null})).status,401);assert.equal((await f.handler({...f.request,kind:'company_registration'})).status,400);assert.equal((await f.handler({...f.request,consent:false})).status,400);f.deny();assert.equal((await f.handler(f.request)).status,403);assert.deepEqual(f.counters(),[0,0,0]);});
test('scanner and encrypted save are mandatory; only slot metadata returned',async()=>{const f=fixture();const r=await f.handler(f.request);assert.equal(r.status,200);assert.equal(r.result.saved,true);assert.deepEqual(r.result.assets,[{slot:'legal',kind:'passport'}]);assert.equal(r.result.approvalEnabled,false);assert.equal(r.result.paymentEnabled,false);assert.deepEqual(f.counters(),[1,1,1]);});
test('loopback proxy secret and origin are mandatory',async()=>{const f=fixture();const secret='c'.repeat(64),s=createEvidenceServer({handle:f.handler,ingressSecret:secret});await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));try{const url='http://127.0.0.1:'+s.address().port+'/api/registration/v1/agent-native/owner_evidence_status';const post=headers=>fetch(url,{method:'POST',headers});assert.equal((await post({Origin:'https://teyza.co.za'})).status,403);assert.equal((await post({Origin:'https://else.invalid','X-Teyza-Agent-Ingress':secret})).status,403);assert.equal((await post({Origin:'https://teyza.co.za','X-Teyza-Agent-Ingress':secret})).status,401);assert.equal((await post({Origin:'https://teyza.co.za','X-Teyza-Agent-Ingress':secret,Authorization:'Bearer '+bearer})).status,200);}finally{await new Promise(resolve=>s.close(resolve));}});
