'use strict';
const fs=require('node:fs');
const {createPaystackSupplier}=require('../commerce-159/paystack-supplier-159.cjs');
async function main(){
 if(process.getuid()!==0||process.argv.length!==3||!/^teyza-supplier-[a-f0-9-]{36}$/.test(process.argv[2]))throw Error('Invalid test reference');
 const fd=fs.openSync('/opt/teyza-registration-payment/private/paystack-test-secret',fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 let apiKey;
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==0||(st.mode&0o077)||st.size>4096)throw Error('Unsafe test secret');
 apiKey=fs.readFileSync(fd,'utf8').trim();if(!/^sk_test_[A-Za-z0-9_-]{8,512}$/.test(apiKey))throw Error('Test secret required');
 }finally{fs.closeSync(fd);}
 const provider=createPaystackSupplier({mode:'test',apiKey,callbackUrl:'https://teyza.co.za/api/commerce/v1/supplier-return'});
 const r=await provider.verify({reference:process.argv[2],mode:'test',amount:2000,currency:'ZAR'});
 console.log(JSON.stringify({paystackTestProviderVerified:true,mode:r.domain,amountCents:r.amount,currency:r.currency,status:r.status,reference:r.reference,customerCharged:false,databaseAcceptanceReceiptRequired:true}));
}
main().catch(e=>{console.error('PRIOR PAYSTACK TEST VERIFICATION STOPPED: '+(e.code||e.message));process.exitCode=1;});
