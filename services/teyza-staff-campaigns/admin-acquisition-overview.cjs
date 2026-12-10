'use strict';
// Merge the three already-authorized directory categories without altering the provider.
const {createHash}=require('node:crypto');
const categories=['spaza','variety','wholesale'],size=25;
const fail=(status,message)=>Object.assign(Error(message),{status});
const hash=v=>createHash('sha256').update(v).digest('hex');
const bad=()=>fail(400,'Invalid all-business search cursor. Start a new search.');
function parseCursor(d,token){
 const key=hash(JSON.stringify([token,d.province,d.area,d.q]));
 if(!d.cursor)return {key,streams:categories.map(()=>({cursor:'',skip:0,done:false}))};
 try{
  if(typeof d.cursor!=='string'||d.cursor.length>2048||!/^[A-Za-z0-9_-]+$/.test(d.cursor))throw Error();
  const parsed=JSON.parse(Buffer.from(d.cursor,'base64url').toString('utf8'));
  if(parsed.key!==key||!Array.isArray(parsed.streams)||parsed.streams.length!==3)throw Error();
  for(const x of parsed.streams)if(!x||typeof x.cursor!=='string'||x.cursor.length>256||!Number.isSafeInteger(x.skip)||x.skip<0||x.skip>25||typeof x.done!=='boolean')throw Error();
  return {key,streams:parsed.streams.map(({cursor,skip,done})=>({cursor,skip,done}))};
 }catch{throw bad();}
}
const compare=(a,b)=>(a.distanceKm??Infinity)-(b.distanceKm??Infinity)||String(a.placeId).localeCompare(String(b.placeId),'en');
async function search(directory,id,token,d){
 if(d?.category!=='all')return directory.search(id,d);
 if(Object.keys(d).sort().join(',')!=='area,category,cursor,province,q'||typeof d.cursor!=='string'||typeof d.q!=='string'||d.q.length>100||typeof d.area!=='string'||typeof d.province!=='string')throw bad();
 const {key,streams}=parseCursor(d,token);
 // Each original query enforces staff scope, exact locality, radius, and province.
 const pages=await Promise.all(streams.map((s,i)=>s.done?null:directory.search(id,{...d,category:categories[i],cursor:s.cursor})));
 const result=pages.find(Boolean);
 if(!result)return {entries:[],hasMore:false,nextCursor:null,province:d.province,locality:d.area};
 for(let i=0;i<pages.length;i++){
  const p=pages[i],s=streams[i];if(!p)continue;
  if(!Array.isArray(p.entries)||p.entries.length>size||typeof p.hasMore!=='boolean'||(p.hasMore&&(typeof p.nextCursor!=='string'||!p.nextCursor||p.nextCursor===s.cursor||p.nextCursor.length>256))||s.skip>p.entries.length)throw fail(409,'Directory page changed. Start a new search.');
 }
 // Only compare the next unconsumed entry of each category. The upstream
 // order is authoritative, including ties, missing distances and adapter
 // rounding. Reordering an entire page invalidates its continuation offset.
 const seen=new Set(),entries=[];
 while(entries.length<size){
  let head=null;
  for(let i=0;i<pages.length;i++){
   const p=pages[i],s=streams[i];if(!p||s.skip>=p.entries.length)continue;
   const entry=p.entries[s.skip];
   if(!head||compare(entry,head.entry)<0)head={entry,i};
  }
  if(!head)break;
  const {entry,i}=head,p=pages[i],s=streams[i];
  if(seen.has(entry.placeId))throw fail(503,'Duplicate directory category result.');
  seen.add(entry.placeId);entries.push(entry);s.skip++;
  // If this stream has another page, yield the combined page here.
  // Its next entry may precede the other streams' remaining heads.
  if(s.skip===p.entries.length&&p.hasMore)break;
 }
 for(let i=0;i<pages.length;i++){
  const p=pages[i],s=streams[i];if(!p||s.skip<p.entries.length)continue;
  if(p.hasMore){s.cursor=p.nextCursor;s.skip=0;}else{s.done=true;s.skip=0;s.cursor='';}
 }
 const hasMore=streams.some(s=>!s.done);
 const nextCursor=hasMore?Buffer.from(JSON.stringify({key,streams})).toString('base64url'):null;
 return {...result,category:'all',entries,hasMore,nextCursor};
}
async function overview(db,token){
 const r=(await db.query('SELECT teyza.acquisition_overview_v1($1) AS r',[createHash('sha256').update(token).digest()])).rows[0]?.r;
 if(!r||!['emailsSent','whatsappSent','areasAdded','respondingBusinesses'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0))throw fail(503,'Acquisition overview unavailable.');
 return r;
}
module.exports={search,overview};
