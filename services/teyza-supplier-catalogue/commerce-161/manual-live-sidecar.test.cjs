'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{makeReconciler}=require('./manual-live-sidecar.cjs');
test('manual reconciliation verifies exact references and records payment without an order API',async()=>{
 const seen=[],p={reference:'teyza-supplier-fixture',mode:'live',amount:42000,currency:'ZAR'};
 const ledger={pending:async()=>[p],recordVerified:async v=>{seen.push(v);return {state:'paid',orderStatus:'manual_fulfilment_pending',orderId:'fixture'};}};
 const provider={verify:async x=>({...x,id:'123',status:'success',domain:'live'})};
 await makeReconciler({ledger,provider})();assert.equal(seen.length,1);
 assert.equal(seen[0].amount,42000);
 await makeReconciler({ledger,provider:{verify:async x=>({...x,id:'123',status:'success',domain:'live',amount:1})}})();assert.equal(seen.length,1);
});
