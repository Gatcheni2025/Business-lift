const fs=require('node:fs'),assert=require('node:assert/strict');
const js=fs.readFileSync('bridge.js','utf8');
const C=Object.getPrototypeOf(async()=>{}).constructor;
const invoke=new C('action','input','command','tokenHash','exact','fail','fetch','require',js);
let called=0;
async function run(gate){
 return invoke('list',{markets178:{country:'BW',action:'read'}},async(t,action)=>{assert.equal(action,'list');return gate},Buffer.alloc(32),
 (obj,keys)=>Object.keys(obj).join()===keys.join(),n=>new Error(String(n)),
 async(u,opt)=>{called++;assert.equal(u,'http://127.0.0.1:18798/internal/markets');assert.equal(JSON.parse(opt.body).country,'BW');return {ok:true,json:async()=>({ok:true})}},
 ()=>({readFileSync:()=> 'test-only'}));
}
(async()=>{
 await assert.rejects(run(null),/403/);
 assert.equal(called,0);
 const result=await run({items:['do not expose']});
 assert.deepEqual(result,{items:[],markets178:{ok:true}});
 assert.equal(called,1);
 console.log('Admin bridge checks passed');
})().catch(e=>{console.error(e);process.exitCode=1});
