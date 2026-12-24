'use strict';
// The operator-controlled live admission must be distinct from the app flag,
// irrespective of valid Paystack credentials or successful offline fixtures.
const fs=require('node:fs');
const text=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.length<=max&&!/^fixture|^test-only|^placeholder/i.test(v);
function admitted(receipt,heartbeat,now=Date.now()){
 return receipt?.schema===1&&receipt.enabled===true&&receipt.operatorPaidOrdersApproved===true&&
 receipt.paidResaleAndPhotosConfirmed===true&&receipt.importCostAndReturnsConfirmed===true&&
 receipt.actualPaystackTestAccepted===true&&receipt.actualCjSandboxAccepted===true&&receipt.controlledLiveFulfilmentAccepted===true&&
 text(receipt.operatorApprovalEvidence,4,300)&&text(receipt.paymentTestEvidence,4,300)&&text(receipt.supplierSandboxEvidence,4,300)&&text(receipt.controlledLiveFulfilmentEvidence,4,300)&&
 Number.isFinite(Date.parse(receipt.expiresAt))&&Date.parse(receipt.expiresAt)>now&&
 heartbeat?.workerReady===true&&heartbeat.allowLiveCreate===true&&heartbeat.allowLiveBalancePayment===true&&
 Number.isFinite(Date.parse(heartbeat.checkedAt))&&Date.parse(heartbeat.checkedAt)<=now&&now-Date.parse(heartbeat.checkedAt)<300000;
}
function protectedFile(path,owner){
 const fd=fs.openSync(path,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);if(!st.isFile()||(st.mode&0o022)||st.uid!==owner||st.size>32768)throw Error('Unsafe acceptance evidence');return JSON.parse(fs.readFileSync(fd,'utf8'));}
 finally{fs.closeSync(fd);}
}
function makeLiveAcceptance({receiptPath,workerHeartbeatPath,workerUid,clock=Date.now,approvedPaidOffers}){
 if(typeof approvedPaidOffers!=='function'||!Number.isSafeInteger(workerUid)||workerUid<=0)throw Error('Worker acceptance dependencies required');
 return async()=>{
  try{
   const receipt=protectedFile(receiptPath,0),heartbeat=protectedFile(workerHeartbeatPath,workerUid);
   if(!admitted(receipt,heartbeat,clock()))return false;
   return (await approvedPaidOffers())>0;
  }catch{return false;}
 };
}
module.exports={admitted,makeLiveAcceptance};
