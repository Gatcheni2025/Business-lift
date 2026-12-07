'use strict';
// One combined release gate, independently backed by the database. Never sets
// history acceptance flags or changes provider state. Old locked deployments
// need not load this module until the explicit combined release is selected.
const http=require('node:http');
const FLAGS=Object.freeze(['TEYZA_PUBLIC_COMBINED_RELEASE_ACCEPTED','TEYZA_PUBLIC_RETENTION_ACCEPTED','TEYZA_PUBLIC_PAYMENT_LIVE_ACCEPTED','TEYZA_PUBLIC_BILLING_SUPPORT_ACCEPTED']);
function combinedRequested(env=process.env){
 const values=FLAGS.map(k=>env[k]==='true');
 if(values.some(Boolean)&&!values.every(Boolean))throw Error('Combined registration acceptance is incomplete');
 return values.every(Boolean);
}
async function assertHistoryReady(db){
 if(!db||typeof db.query!=='function')throw Error('Registration database unavailable');
 const row=(await db.query('SELECT teyza_registration.combined_history_ready() AS ready')).rows[0];
 if(row?.ready!==true)throw Error('Historical coverage, source freeze or finance inventory not accepted');
}
function paymentSocketReady({socketPath='/run/teyza-public-payment/payment.sock',requestImpl=http.request}={}){
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(Error('Private checkout socket unavailable'));
  let req;
  try{
   req=requestImpl({socketPath,path:'/health',method:'GET',headers:{Connection:'close'}},res=>{
    let size=0;const chunks=[];
    res.on('data',b=>{size+=b.length;if(size>1024){res.destroy();fail();}else chunks.push(b);});
    res.on('error',fail);
    res.on('end',()=>{try{
     const x=JSON.parse(Buffer.concat(chunks).toString('utf8'));
     if(res.statusCode!==200||x?.schema!==1||x.paymentReady!==true)return fail();
     resolve(true);
    }catch{fail();}});
   });
   req.setTimeout(3000,()=>req.destroy());req.on('error',fail);req.end();
  }catch{fail();}
 });
}
module.exports={FLAGS,combinedRequested,assertHistoryReady,paymentSocketReady};
