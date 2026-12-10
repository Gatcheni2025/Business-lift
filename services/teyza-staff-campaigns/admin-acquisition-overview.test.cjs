'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {search,overview}=require('./admin-acquisition-overview.cjs');
const req={category:'all',province:'Gauteng',area:'Alexandra',q:'',cursor:''};
const cats=['spaza','variety','wholesale'];
const pages=Object.fromEntries(cats.map((cat,i)=>[cat,Array.from({length:37},(_,n)=>({placeId:'ovt_'+(i*100+n).toString(16).padStart(64,'0'),province:'Gauteng',category:cat,distanceKm:(n*3+i)/100}))]));
function fixture(){
 const calls=[];const directory={async search(id,d){
  calls.push([id,d]);if(id.role==='nbc'&&d.province!==id.province)throw Object.assign(Error('Assigned province only'),{status:403});
  const offset=Number(d.cursor||0),entries=pages[d.category].slice(offset,offset+25);
  const more=offset+25<pages[d.category].length;
  return {entries,hasMore:more,nextCursor:more?String(offset+25):null,provider:'overture_maps',province:d.province,locality:d.area};
 }};
 return {directory,calls};
}
test('combined page includes all three categories, continues with no omitted or duplicate entries and reopens same page',async()=>{
 const f=fixture(),id={role:'admin',scope:'full'},token='staff';
 let cursor='',all=[],first;
 for(let n=0;n<20;n++){
  const result=await search(f.directory,id,token,{...req,cursor});if(n===0){first=result;assert.equal(new Set(result.entries.map(e=>e.category)).size,3);}
  assert.ok(result.entries.length<=25);all.push(...result.entries);if(!result.hasMore)break;cursor=result.nextCursor;assert.ok(cursor&&cursor.length<=2048);
 }
 assert.equal(all.length,111);assert.equal(new Set(all.map(e=>e.placeId)).size,111);
 assert.deepEqual(all.map(e=>e.distanceKm),all.map(e=>e.distanceKm).sort((a,b)=>a-b));
 assert.deepEqual(await search(f.directory,id,token,req),first);
 assert.ok(f.calls.every(([,d])=>cats.includes(d.category)&&d.province===req.province&&d.area===req.area));
});
test('scope and cursors retain original category checks and never allow cross-province NBC search',async()=>{
 const f=fixture(),id={role:'nbc',province:'Gauteng'};
 const first=await search(f.directory,id,'staff',req);
 for(const d of [{...req,area:'Other',cursor:first.nextCursor},{...req,q:'x',cursor:first.nextCursor},{...req,province:'KwaZulu-Natal'},{...req,extra:true},{...req,cursor:'malformed'}])await assert.rejects(search(f.directory,id,'staff',d));
 await assert.rejects(search(f.directory,id,'other-session',{...req,cursor:first.nextCursor}));
 const old=await search(f.directory,id,'staff',{...req,category:'spaza'});assert.ok(old.entries.every(e=>e.category==='spaza'));
});
test('aggregate endpoint calls restricted database function with digest only',async()=>{
 const data={emailsSent:2,whatsappSent:1,areasAdded:2,respondingBusinesses:1,provinceLeading:{name:'Gauteng',count:3,ties:1}};
 const r=await overview({async query(q,args){assert.match(q,/acquisition_overview_v1/);assert.equal(args.length,1);assert.equal(args[0].length,32);return {rows:[{r:data}]};}},'staff');
 assert.deepEqual(r,data);
 await assert.rejects(overview({query:async()=>({rows:[{r:{}}]})},'staff'));
});

test('upstream ties in non-ID order and rounded or missing distances never reject a valid page',async()=>{
 const id={role:'admin',scope:'full'},token='staff';
 const make=(n,category,distanceKm)=>({placeId:'ovt_'+n.toString(16).padStart(64,'0'),province:'Gauteng',category,distanceKm});
 const data={
  spaza:[make(70,'spaza',0.14),make(10,'spaza',0.14),make(20,'spaza',null),make(30,'spaza',0.15)],
  variety:[make(80,'variety',0.07),make(60,'variety',0.14),make(40,'variety',0.13)],
  wholesale:[make(50,'wholesale',0.14),make(90,'wholesale',0.14)]
 };
 const directory={async search(id,d){return {entries:data[d.category],hasMore:false,nextCursor:null};}};
 const first=await search(directory,id,token,req);
 assert.equal(first.entries.length,9);assert.equal(first.hasMore,false);
 for(const cat of cats)assert.deepEqual(first.entries.filter(e=>e.category===cat),data[cat]);
 assert.deepEqual(await search(directory,id,token,req),first);
});
test('page boundaries preserve upstream order, avoid skipped businesses, and advance empty filtered pages',async()=>{
 const id={role:'admin',scope:'full'},token='staff';
 const make=(n,category,distanceKm)=>({placeId:'ovt_'+n.toString(16).padStart(64,'0'),province:'Gauteng',category,distanceKm});
 const data={
  spaza:[[],[make(19,'spaza',0.14),make(11,'spaza',0.14)],[make(20,'spaza',0.15)]],
  variety:[[make(29,'variety',0.13),make(21,'variety',0.13)],[make(22,'variety',0.16)]],
  wholesale:[[make(39,'wholesale',0.14),make(31,'wholesale',0.12)],[make(32,'wholesale',null)]]
 };
 const directory={async search(id,d){const ix=Number(d.cursor||0),pages=data[d.category],hasMore=ix+1<pages.length;return {entries:pages[ix],hasMore,nextCursor:hasMore?String(ix+1):null};}};
 let cursor='',all=[],finished=false;
 for(let n=0;n<20;n++){
  const result=await search(directory,id,token,{...req,cursor});
  assert.deepEqual(await search(directory,id,token,{...req,cursor}),result);
  all.push(...result.entries);
  if(!result.hasMore){finished=true;break;}
  assert.notEqual(result.nextCursor,cursor);cursor=result.nextCursor;
 }
 assert.ok(finished);assert.equal(all.length,9);assert.equal(new Set(all.map(e=>e.placeId)).size,9);
 for(const cat of cats)assert.deepEqual(all.filter(e=>e.category===cat),data[cat].flat());
});
