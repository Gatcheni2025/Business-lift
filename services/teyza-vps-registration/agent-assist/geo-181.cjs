'use strict';
// Reuse Teyza's existing VPS directory protocol and conservative name comparison.
const categories=Object.freeze(['spaza','variety','wholesale']);
const radius=1000;
const id=v=>typeof v==='string'&&/^ovt_[a-f0-9]{64}$/.test(v);
const bounded=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const coord=(a,b)=>typeof a==='number'&&typeof b==='number'&&Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a)<=85&&Math.abs(b)<=180&&!(a===0&&b===0);
const fail=(m,status=409)=>Object.assign(new Error(m),{status});
function normal(s){
 return s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/&/g,' and ')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\bpty\s+ltd\b|\blimited\b|\bltd\b/g,'').trim().replace(/\s+/g,' ');
}
function matchName(a,b){
 const x=normal(a),y=normal(b);if(!x||!y)return false;if(x===y)return true;
 const left=new Set(x.split(' ')),right=new Set(y.split(' '));
 const overlap=[...left].filter(w=>right.has(w)).length;
 return overlap>=2&&overlap/Math.max(left.size,right.size)>=.67;
}
function distanceM(a,b,c,d){
 const p=Math.PI/180,x=(c-a)*p,y=(d-b)*p;
 const h=Math.sin(x/2)**2+Math.cos(a*p)*Math.cos(c*p)*Math.sin(y/2)**2;
 return 12742000*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
}

async function readDirectory(fetchImpl,category,location){
 const url=new URL('https://api.teyza.co.za/v1/directory-search');
 url.search=new URLSearchParams({category,lat:String(location.latitude),lon:String(location.longitude),radius:String(radius)});
 const response=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
 if(!response.ok)throw fail('Directory search is unavailable. Retry before continuing.',503);
 if(Number(response.headers?.get('content-length')||0)>4000000)throw fail('Directory response exceeds limit.',503);
 const reader=response.body?.getReader();
 if(!reader)throw fail('Directory response is unavailable.',503);
 const chunks=[];let bytes=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   bytes+=value.byteLength;if(bytes>4000000){await reader.cancel();throw fail('Directory response exceeds limit.',503);}
   chunks.push(Buffer.from(value));}
 }finally{reader.releaseLock();}
 const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(data?.ok!==true||data.provider!=='overture_maps'||!Array.isArray(data.entries))
  throw fail('Directory search could not be verified.',503);
 return data.entries;
}

function validGps(g,t){
 return g&&Object.keys(g).length===5&&g.onSite===true&&coord(g.latitude,g.longitude)&&
 g.latitude>=-35&&g.latitude<=-22&&g.longitude>=16&&g.longitude<=34&&
 Number.isFinite(g.accuracyM)&&g.accuracyM>0&&g.accuracyM<=50&&
 Number.isSafeInteger(g.capturedAt)&&g.capturedAt>=t-120000&&g.capturedAt<=t+15000;
}
async function checkLocation(p,body,lookup,fetchImpl=fetch,now=Date.now()){
 const g=body.premises,name=p.details.name;
 if(!validGps(g,now)||!bounded(name,120)||body.ownerAuthority!==true||body.publicationConsent!==true)return null;
 const matches=new Map();
 for(const entries of await Promise.all(categories.map(c=>readDirectory(fetchImpl,c,g)))){
  for(const row of entries){
   if(row?.origin!=='overture_maps'||!id(row.id)||!bounded(row.name,250)||!coord(row.latitude,row.longitude))return null;
   const m=distanceM(g.latitude,g.longitude,row.latitude,row.longitude);
   if(m<=1000&&(matchName(name,row.name)||m<=15))matches.set(row.id,{m,same:matchName(name,row.name)});
  }
 }
 const local=await lookup(p,g);
 if(!Array.isArray(local)||local.some(x=>!bounded(x?.name,250)||!Number.isFinite(x.metres)))return null;
 const nearby=local.filter(x=>matchName(name,x.name)||x.metres<=15);
 if(nearby.length>1||matches.size>1)return null;
 const [place,found]=[...matches][0]??[];
 if(found&&(!found.same||found.m>50))return null;
 const existing=nearby[0];
 if(existing&&(!matchName(name,existing.name)||existing.metres>50||existing.ownerMatch!==true||existing.pending===true))return null;
 if(found&&(!existing||existing.placeId!==place))return null;
 return {contextHash:p.contextHash,evidenceRevision:p.evidenceRevision,validUntil:now+120000,
   phoneVerified:true,ownerAuthority:true,proximityChecked:true,directoryChecked:true,
   duplicateClear:true,kind:existing?'existing':'new'};
}
module.exports={validGps,checkLocation};
