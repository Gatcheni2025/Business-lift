'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {dispatch}=require('./voucher-dispatch.cjs');
const email='owner@example.org',data={placeId:'ovt_'+'a'.repeat(64),recipient:email,subject:'Voucher offer',body:'Reviewed text',evidence:'Recorded reply',attested:true};
const config=()=>({region:'com',clientId:'fixture',clientSecret:'fixture',refreshToken:'fixture',workflowKey:'workflow',listKey:'list',topicId:'topic',triggerKey:'trigger'});
function fixture({allow=true,match=true}={}){
 const states=[],urls=[];let reserved=false;
 const db={async query(sql,args){
  if(sql.includes('_reserve')){const first=!reserved;reserved=true;return {rows:[{r:first?{status:200,id:'job'}:{status:409}}]};}
  if(sql.includes('_allowed'))return {rows:[{ok:allow}]};
  states.push(args[2]);return {rows:[{ok:true}]};
 }};
 const fetcher=async(url,options)=>{
  urls.push(url);
  const fields=options.body;
  let result;
  if(url.endsWith('/oauth/v2/token'))result={access_token:'fixture-access'};
  else if(url.endsWith('/listsubscribe')){
   assert.deepEqual(JSON.parse(fields.get('contactinfo')),{'Contact Email':email,'Teyza Voucher Subject':data.subject,'Teyza Voucher Message':data.body});
   result={code:'0',status:'success'};
  }else{
   assert.deepEqual(JSON.parse(fields.get('details')),{lead_email:email,triggerkey:'trigger',listkey:'list'});
   result={code:'200',status:'success',list_key:'list',triggered_leads:match?[email]:[],ignored_leads:match?[]:[email]};
  }
  return {ok:true,json:async()=>result};
 };
 return {db,states,urls,send:(d=data)=>dispatch(db,'fixture-session',d,email,{config,fetcher})};
}
test('reviewed single-recipient trigger, acceptance and duplicate protection',async()=>{
 const f=fixture();assert.equal((await f.send()).state,'accepted');
 await assert.rejects(f.send());assert.equal(f.urls.length,3);assert.deepEqual(f.states,['accepted']);
});
test('recipient substitution and missing attestation make no provider request',async()=>{
 for(const d of [{...data,recipient:'else@example.org'},{...data,attested:false}]){
  const f=fixture();await assert.rejects(f.send(d));assert.equal(f.urls.length,0);
 }
});
test('opt-out before trigger and ignored provider contact do not record acceptance',async()=>{
 const opted=fixture({allow:false});await assert.rejects(opted.send());assert.equal(opted.urls.length,2);assert.deepEqual(opted.states,['blocked']);
 const ignored=fixture({match:false});await assert.rejects(ignored.send());assert.deepEqual(ignored.states,['unconfirmed']);
});
