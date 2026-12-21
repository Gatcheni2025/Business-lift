const {test}=require('node:test'),assert=require('node:assert/strict');
const {createWorkIngress}=require('./work-ingress.cjs');
const id='a0000000-0000-0000-0000-000000000000';
function fixture({verified=true,status=200}={}){
 const calls=[];
 const handler=createWorkIngress({db:{query:async(q,args)=>{calls.push(args);return {rows:[{response:{status,result:{items:[]}}}]};}},verify:async()=>verified?{firebaseUid:'fixture',emailVerified:true,providerSubject:'subject',providerId:'google.com',email:'test@example.invalid'}:null,other:async()=>({status:418})});
 const send=(action,data,headers={})=>{const b=Buffer.from(JSON.stringify({action,data}));return handler({url:'/api/commerce/v1',method:'POST',headers:{'x-teyza-work':'1',authorization:'Bearer '+'a'.repeat(30),'content-type':'application/json','content-length':String(b.length),...headers},readBytes:async()=>b});};
 return {calls,send};
}
test('existing merchant transport untouched',async()=>{const f=fixture();assert.equal((await f.send('jobs',{query:''},{'x-teyza-work':undefined})).status,418);});
test('anonymous and unverified identity denied',async()=>{const f=fixture({verified:false});assert.equal((await f.send('jobs',{query:''})).status,401);assert.equal(f.calls.length,0);});
test('never trust client registration id, identity or CV consent',async()=>{const f=fixture();assert.equal((await f.send('jobs',{query:'',uid:'other'})).status,400);assert.equal((await f.send('apply',{id,consent:false})).status,400);assert.equal(f.calls.length,0);});
test('social and native identities separated; session hash only',async()=>{const f=fixture();assert.equal((await f.send('jobs',{query:'sales'})).status,200);assert.deepEqual(f.calls[0].slice(0,3),['social','fixture','google.com']);assert.equal((await f.send('my_vacancies',{}, {authorization:'Bearer vps1.'+'0'.repeat(43)})).status,200);assert.equal(f.calls[1][0],'native');assert.match(f.calls[1][5],/^[0-9a-f]{64}$/);assert.equal(f.calls[1][1],null);});
test('database employer denial preserved',async()=>{const f=fixture({status:403});assert.equal((await f.send('talent',{query:''})).status,403);});
test('internal PDF scan and publication cannot be invoked by clients',async()=>{const f=fixture();assert.equal((await f.send('pdf_scan_internal',{ticket:id})).status,400);assert.equal((await f.send('pdf_publish_internal',{ticket:id,sha:'0'.repeat(64)})).status,400);assert.equal(f.calls.length,0);});
test('PDF publish requires scanner success and binds the scanned digest',async()=>{
 const calls=[];const bytes=Buffer.from('%PDF-1.4\nfixture\n%%EOF\n');
 const handler=createWorkIngress({db:{query:async(q,args)=>{calls.push(args);return {rows:[{response:{status:200,result:args[6]==='pdf_scan_internal'?{base64:bytes.toString('base64')}:{saved:true}}}]};}},verify:async()=>({firebaseUid:'fixture',emailVerified:true,providerSubject:'subject',providerId:'google.com',email:'fixture@example.invalid'}),other:async()=>({status:418}),pdfScanner:async b=>b.equals(bytes)});
 const b=Buffer.from(JSON.stringify({action:'pdf_finish',data:{ticket:id}}));
 const r=await handler({url:'/api/commerce/v1',method:'POST',headers:{'x-teyza-work':'1',authorization:'Bearer '+'a'.repeat(30),'content-type':'application/json','content-length':String(b.length)},readBytes:async()=>b});
 assert.equal(r.status,200);assert.equal(calls[0][6],'pdf_scan_internal');assert.equal(calls[1][6],'pdf_publish_internal');assert.match(JSON.parse(calls[1][7]).sha,/^[0-9a-f]{64}$/);
});
test('scanner fails closed and refuses obvious active or non-PDF data',async()=>{
 const {scanPdf}=require('./work-pdf-scan.cjs');
 assert.equal(await scanPdf(Buffer.from('%PDF-1.4\n/JavaScript\n%%EOF'),async()=> 'stream: OK'),false);
 assert.equal(await scanPdf(Buffer.from('not a pdf'),async()=> 'stream: OK'),false);
 assert.equal(await scanPdf(Buffer.from('%PDF-1.4\nfixture\n%%EOF'),async()=> 'stream: malware FOUND'),false);
 assert.equal(await scanPdf(Buffer.from('%PDF-1.4\nfixture\n%%EOF'),async()=> 'stream: OK'),true);
});
