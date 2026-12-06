import test from 'node:test';
import assert from 'node:assert/strict';
import {stepControls,registrationComplete,returnToApp} from './registration-wizard.mjs';
const ids=['account','phone','whatsapp','business','selfie','frontage','documents','location','services','membership','verification'];
function progress(first,status='draft'){
 const editable=['draft','needs_correction'].includes(status);
 return {schema:1,revision:4,status,currentStep:first===ids.length?'review':ids[first],
  canFinish:editable&&first===ids.length,steps:ids.map((id,i)=>({id,title:id,complete:i<first,accessible:editable&&i<=first}))};
}
test('Next and Finish depend on server-confirmed steps, not selected screen',()=>{
 for(let i=0;i<ids.length;i++){
  const state=progress(i),controls=stepControls(state,'review');
  assert.equal(controls.step,ids[i]);assert.equal(controls.canNext,false);assert.equal(controls.canFinish,false);
  if(i>0)assert.equal(stepControls(state,ids[i-1]).canNext,true);
  if(i+1<ids.length)assert.equal(stepControls(state,ids[i+1]).step,ids[i]);
 }
 assert.equal(stepControls(progress(ids.length),'review').canFinish,true);
 assert.equal(stepControls(progress(ids.length,'pending_review'),'review').canFinish,false);
 const invalid=progress(1);invalid.canFinish=true;assert.throws(()=>stepControls(invalid,'review'));
});
test('Only server-confirmed submitted registrations have the same-provider return',()=>{
 for(const provider of ['google','apple','facebook']){
  const receipt={submitted:true,status:'pending_review',provider,
    loginUrl:'teyza://open/business-registration/login?provider='+provider,
    downloads:{ios:'https://teyza.co.za/i.html',android:'https://teyza.co.za/a.html'}};
  assert.equal(registrationComplete(receipt).title,'Waiting for approval');
  assert.equal(registrationComplete(receipt).loginUrl,receipt.loginUrl);
  assert.throws(()=>registrationComplete({...receipt,submitted:false}));
  assert.throws(()=>registrationComplete({...receipt,loginUrl:'https://other.example'}));
 }
});

test('App navigation occurs only after a confirmed submitted receipt',()=>{
 const receipt={submitted:true,status:'pending_review',provider:'google',
  loginUrl:'teyza://open/business-registration/login?provider=google',
  downloads:{ios:'https://teyza.co.za/i.html',android:'https://teyza.co.za/a.html'}};
 let opened=[];
 assert.throws(()=>returnToApp({...receipt,submitted:false},url=>opened.push(url)));
 assert.deepEqual(opened,[]);
 assert.equal(returnToApp(receipt,url=>opened.push(url)).title,'Waiting for approval');
 assert.deepEqual(opened,[receipt.loginUrl]);
});
