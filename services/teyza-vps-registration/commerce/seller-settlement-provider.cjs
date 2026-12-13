'use strict';
// Provider request contract for the private seller review worker.
// Caller must authenticate independent Admin, verify owner consent/evidence,
// claim each external operation durably before sending it, and persist results.
// No network, database writes, credentials or raw evidence persistence here.
const fail=()=>{throw Error('Seller settlement requires independent review');};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const text=(x,min=1,max=200)=>typeof x==='string'&&x.trim().length>=min&&x.length<=max&&!/\p{C}/u.test(x);
function check(p){
 if(!p||!uuid(p.requestId)||!uuid(p.registrationId)||!uuid(p.ownerId)||!uuid(p.reviewerId)||p.ownerId===p.reviewerId||
 !uuid(p.termsConsentReference)||p.independentEvidenceVerified!==true||p.ownerConsentVerified!==true||
 !Number.isInteger(p.commissionBps)||p.commissionBps<0||p.commissionBps>=10000||
 !['account','subaccount'].includes(p.feeBearer)||!text(p.businessName,2)||
 !text(p.accountHolder,2)||typeof p.bankCode!=='string'||!/^[0-9]{3,12}$/.test(p.bankCode)||
 typeof p.accountNumber!=='string'||!/^[0-9]{5,20}$/.test(p.accountNumber)||
 !['personal','business'].includes(p.accountType)||!text(p.documentNumber,3,40)||
 (p.accountType==='personal'?!['identityNumber','passportNumber'].includes(p.documentType):p.documentType!=='businessRegistrationNumber'))fail();
 return p;
}
function validationRequest(p){
 check(p);
 if(p.validationClaimed!==true||p.validationFeeAuthorized!==true)fail();
 return {bank_code:p.bankCode,country_code:'ZA',account_number:p.accountNumber,account_name:p.accountHolder,
 account_type:p.accountType,document_type:p.documentType,document_number:p.documentNumber};
}
function validationAccepted(r){
 return r?.verified===true&&r.accountHolderMatch===true&&r.accountOpen===true&&r.accountAcceptsCredits===true;
}
function subaccountRequest(p,validation){
 check(p);
 if(!validationAccepted(validation)||p.subaccountCreationClaimed!==true)fail();
 return {business_name:p.businessName,settlement_bank:p.bankCode,account_number:p.accountNumber,
 percentage_charge:p.commissionBps/100,
 description:'Teyza seller '+p.registrationId+' request '+p.requestId};
}
function subaccountCreated(p,x){
 check(p);
 if(!x||typeof x.subaccount_code!=='string'||!/^ACCT_[A-Za-z0-9]{1,100}$/.test(x.subaccount_code)||
 !Number.isSafeInteger(x.id)||x.id<1||x.currency!=='ZAR'||x.active!==true||
 x.account_number!==p.accountNumber||Number(x.percentage_charge)!==p.commissionBps/100)fail();
 // Creation is not independent verification. Never promote based on this response.
 return {subaccountCode:x.subaccount_code,providerId:String(x.id),state:'provider_review_required'};
}
module.exports={validationRequest,validationAccepted,subaccountRequest,subaccountCreated};
