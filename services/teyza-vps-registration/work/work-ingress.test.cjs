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
