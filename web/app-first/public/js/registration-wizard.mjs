// Candidate UI controller for the independent Business Account Centre.
// Do not mount on the legacy Firebase portal. Feed only a fresh authenticated
// server wizardProgress response after each completed save; never infer evidence.
const ids=Object.freeze(['account','phone','whatsapp','business','selfie','frontage','documents','location','services','membership','verification']);
const providers=Object.freeze({google:'Google',apple:'Apple',facebook:'Facebook'});
const ios='https://teyza.co.za/i.html',android='https://teyza.co.za/a.html';
export {claimChoices,claimSelection,renderClaimChoices} from './registration-claim.mjs';
export function stepControls(snapshot,selected){
 if(snapshot?.schema!==1||!Number.isSafeInteger(snapshot.revision)||
    !Array.isArray(snapshot.steps)||snapshot.steps.length!==ids.length||
    snapshot.steps.some((s,i)=>s.id!==ids[i]||typeof s.complete!=='boolean'||typeof s.accessible!=='boolean')){
   throw Error('Registration progress could not be verified. Refresh.');
 }
 const editable=['draft','needs_correction'].includes(snapshot.status);
 const first=snapshot.steps.findIndex(s=>!s.complete);
 const current=first===-1?'review':ids[first];
 if(snapshot.currentStep!==current||
    snapshot.steps.some((s,i)=>s.complete&&first!==-1&&i>first)||
    snapshot.steps.some((s,i)=>s.accessible!==(editable&&(first===-1||i<=first)))||
    snapshot.canFinish!==(editable&&first===-1))throw Error('Registration progress is inconsistent. Refresh.');
 const choice=selected==='review'&&first===-1?selected:
   ids.includes(selected)&&snapshot.steps[ids.indexOf(selected)].accessible?selected:current;
 const idx=ids.indexOf(choice);
 return {step:choice,steps:snapshot.steps.map(s=>({...s})),
  canBack:editable&&(choice==='review'||idx>0),
  canNext:editable&&idx>=0&&snapshot.steps[idx].complete&&
    (idx===ids.length-1?snapshot.canFinish:snapshot.steps[idx+1].accessible),
  canFinish:editable&&choice==='review'&&snapshot.canFinish===true,
  status:snapshot.status,revision:snapshot.revision};
}
export function registrationComplete(receipt){
 if(receipt?.submitted!==true||!['pending_review','approved'].includes(receipt.status)||!Object.hasOwn(providers,receipt.provider))
  throw Error('Registration has not been confirmed. Refresh before continuing.');
 const expected='teyza://open/business-registration/login?provider='+receipt.provider;
 if(receipt.loginUrl!==expected||receipt.downloads?.ios!==ios||receipt.downloads?.android!==android)
  throw Error('Unexpected App return link.');
 return {title:receipt.status==='pending_review'?'Waiting for approval':'Business approved',
  message:'Open Teyza and log in using the same '+providers[receipt.provider]+' account.',
  loginUrl:expected,ios,android};
}

// Call only after the authenticated submit API returns its confirmed receipt.
// The actual form must invoke this inside its submission flow. Store fallback
// links remain visible if the OS blocks automatic custom-scheme navigation.
export function returnToApp(receipt,navigate){
 const result=registrationComplete(receipt);
 if(typeof navigate!=='function')throw Error('App navigation unavailable.');
 navigate(result.loginUrl);
 return result;
}
