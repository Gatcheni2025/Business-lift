'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'admin-contact-reopen.js'),'utf8');
const stale=()=>Object.assign(Error('Search again and select a listing on the current page.'),{status:403});
function fixture({failure=stale(),secondFailure=null,missing=false,completed=false,optOut=false,close=false,changed=false,other=false}={}){
 const entry={placeId:'business-1',province:'Gauteng',name:'Fixture',channelStatus:{emailSent:false,whatsappSent:true,optOut:false}},q={province:'Gauteng',area:'Alexandra',category:'variety',q:'',cursor:'current-page'};
 const calls=[],nodes={province:{value:q.province},locality:{value:q.area},category:{value:q.category},query:{value:q.q},search:{disabled:false},next:{disabled:false},results:{querySelectorAll:()=>rows},'contact-status':{},'search-status':{}};
 let rows=[{dataset:{teyzaPlaceId:entry.placeId}}],n=0;
 const ctx=vm.createContext({token:'session',generation:1,contactGeneration:2,contactDialog:{open:true},lastQuery:q,nextCursor:null,$:id=>nodes[id],renderDirectoryRows(es){rows=es.map(e=>({dataset:{teyzaPlaceId:e.placeId}}));},api:async(route,d)=>{
  calls.push([route,JSON.parse(JSON.stringify(d))]);
  if(route==='directory/search'){
   if(close)ctx.contactDialog.open=false;
   if(changed)nodes.query.value='different';
   const e={...entry,channelStatus:{...entry.channelStatus,emailSent:completed,optOut}};
   return {entries:missing?[]:[e],nextCursor:'next-page',hasMore:true};
  }
  if(++n===1&&failure)throw failure;
  if(secondFailure)throw secondFailure;
  return {outreach:{channelStatus:entry.channelStatus,trackedByOther:other}};
 }});
 vm.runInContext(source+';globalThis.load=teyzaLoadContact;',ctx);
 return {ctx,calls,nodes,q,entry,open:(saved=false)=>ctx.load(entry,saved,2,1)};
}
test('first normal lookup stays a single request',async()=>{const f=fixture({failure:null});await f.open();assert.deepEqual(f.calls.map(c=>c[0]),['directory/contact']);});
test('partial send can reopen after page authorization expires, using same cursor and exact ID',async()=>{
 const f=fixture();const result=await f.open();
 assert.deepEqual(f.calls.map(c=>c[0]),['directory/contact','directory/search','directory/contact']);
 assert.deepEqual(f.calls[1][1],f.q);assert.deepEqual(f.calls[0][1],f.calls[2][1]);
 assert.equal(result.outreach.channelStatus.whatsappSent,true);assert.equal(result.outreach.channelStatus.emailSent,false);
 assert.equal(f.nodes.search.disabled,false);
});
test('never retry on expired session, other 403, saved contact route, or a second rejection',async()=>{
 for(const f of [fixture({failure:Object.assign(Error('Session expired'),{status:401})}),fixture({failure:Object.assign(Error('Assigned province only.'),{status:403})})]){await assert.rejects(f.open());assert.equal(f.calls.length,1);}
 const f=fixture();await assert.rejects(f.open(true));assert.deepEqual(f.calls.map(c=>c[0]),['operations/contact']);
 const b=fixture({secondFailure:stale()});await assert.rejects(b.open());assert.equal(b.calls.length,3);
});
test('never reopen absent, complete, opted-out, changed-filter or closed-modal results',async()=>{
 for(const options of [{missing:true},{completed:true},{optOut:true},{close:true},{changed:true}]){
  const f=fixture(options);await assert.rejects(f.open());assert.equal(f.calls.length,2);assert.equal(f.nodes.search.disabled,false);
 }
});
test('existing server ownership response stays authoritative',async()=>{const f=fixture({other:true});assert.equal((await f.open()).outreach.trackedByOther,true);});
