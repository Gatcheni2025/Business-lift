  if(action==='list'&&exact(input,['markets178'])){
   // Run the installed full-review authorisation for every request. Never return the seller list.
   const gate=await command(tokenHash,'list',null,null,null,null,false,null);
   if(!Array.isArray(gate?.items))throw fail(403);
   const key=require('node:fs').readFileSync('/etc/teyza-markets178.key','utf8').trim();
   const reply=await fetch('http://127.0.0.1:18798/internal/markets',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5500),
    headers:{'Content-Type':'application/json','X-Markets-Key':key},body:JSON.stringify(input.markets178)
   });
   if(!reply.ok)throw fail(503);
   return {items:[],markets178:await reply.json()};
  }
