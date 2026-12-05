'use strict';
// No Google API, upstream HTTP requests, or credentials in this provider.
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ADMIN_SCOPE='admin-local-v1',PROVIDER='overture_maps';
const CREDIT=[{name:'Overture Maps Foundation and data contributors',url:'https://docs.overturemaps.org/attribution/'}];
const ID=/^ovt_[a-f0-9]{64}$/;
const KINDS=new Set(['spaza','variety','wholesale']);
const ORIGINS=new Set(['https://teyza.co.za','https://www.teyza.co.za','https://business-lift-3c19c.web.app','https://discover.teyza.co.za']);
const DEFAULT_DB=path.join(__dirname,'data','open-directory.sqlite');
const rad=Math.PI/180;
function error(status,message){const e=Error(message);e.status=status;return e;}
function num(v,low,high){if(typeof v!=='string'||!v.trim())return null;const n=Number(v);return Number.isFinite(n)&&n>=low&&n<=high?n:null;}
function distance(lat,lon,a,b){
 const x=Math.sin((a-lat)*rad/2)**2+Math.cos(lat*rad)*Math.cos(a*rad)*Math.sin((b-lon)*rad/2)**2;
 return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,x))));
}
function withinBox(lat,lon,b){return lon>=b[0]&&lat>=b[1]&&lon<=b[2]&&lat<=b[3];}
function website(s){try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password&&(!u.port||['443','80'].includes(u.port))?u.href:'';}catch{return '';}}
function openDirectory(file=DEFAULT_DB,{requireNational=false}={}){
 if(!fs.existsSync(file))throw error(503,'Open directory has not been imported. No paid provider fallback.');
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON');
  const m=Object.fromEntries(db.prepare('SELECT key,value FROM metadata').all().map(r=>[r.key,r.value]));
  const bounds=JSON.parse(m.bounds||'null'),rows=Number(m.rows),actual=db.prepare('SELECT count(*) AS count FROM places').get().count;
  if(m.schema_version!=='2'||m.provider!==PROVIDER||m.country!=='ZA'||!['pilot','national'].includes(m.scope)||
     !Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||bounds[0]<16||bounds[1]<-35||bounds[2]>34||bounds[3]>-22||bounds[0]>=bounds[2]||bounds[1]>=bounds[3]||
     !Number.isSafeInteger(rows)||rows<=0||rows!==actual||!m.release)throw Error('Directory metadata invalid.');
  if(requireNational&&(m.scope!=='national'||m.release!=='2026-11-18.0'))throw error(503,'A reviewed national snapshot is required; pilot data is not deployable.');
  const locality=db.prepare("SELECT area,province,avg(latitude) AS lat,avg(longitude) AS lng,count(*) AS n FROM places WHERE area<>'' AND province<>'' AND (?='All provinces' OR province=?) AND instr(lower(area),lower(?))=1 GROUP BY area,province ORDER BY n DESC,area,province LIMIT 8");
  function suggest(query,province){
   const term=String(query||'').split(',')[0].trim();
   if(term.length<2||term.length>100||!province||province.length>50)throw error(400,'Enter a town or township.');
   return {ok:true,provider:PROVIDER,suggestions:locality.all(province,province,term).map(r=>({label:r.area+', '+r.province,area:{area:r.area,province:r.province,label:r.area+', '+r.province,lat:r.lat,lng:r.lng,radius:5000,source:'Overture business locality approximation',approximate:true}}))};
  }
  // Scan only spatial keys, not names, contacts, or large provenance JSON.
  const keys='p.rowid AS rowid,p.id,p.latitude,p.longitude';
  const select=db.prepare('SELECT '+keys+' FROM place_bounds b CROSS JOIN places p ON p.rowid=b.rowid WHERE b.max_lat>=? AND b.min_lat<=? AND b.max_lon>=? AND b.min_lon<=? AND p.category=?');
  const textSelect=db.prepare('SELECT '+keys+' FROM place_text JOIN places p ON p.rowid=place_text.rowid JOIN place_bounds b ON b.rowid=p.rowid WHERE place_text MATCH ? AND b.max_lat>=? AND b.min_lat<=? AND b.max_lon>=? AND b.min_lon<=? AND p.category=?');
  const detail=db.prepare('SELECT id,name,address,area,province,latitude,longitude,category,types,phone,website FROM places WHERE rowid=?');
  const snapshot=digest([m.release,m.generated_at||'',m.rows,m.bounds,m.scope]);
  const compare=(a,b)=>a.rank-b.rank||(a.id<b.id?-1:a.id>b.id?1:0);
  function cursorAfter(token,filter){
   if(!token)return null;
   try{
    if(typeof token!=='string'||token.length>256||!/^[A-Za-z0-9_-]+$/.test(token))throw Error();
    const a=JSON.parse(Buffer.from(token,'base64url').toString('utf8'));
    if(!Array.isArray(a)||a.length!==3||a[0]!==filter||!Number.isSafeInteger(a[1])||a[1]<0||a[1]>5000||!ID.test(a[2]))throw Error();
    return {rank:a[1],id:a[2]};
   }catch{throw error(400,'Page cursor does not match this search or directory snapshot. Start a new search.');}
  }
  const contact=db.prepare('SELECT id,phone,email,website FROM places WHERE id=?');
  const listing=db.prepare('SELECT id,name,address FROM places WHERE id=?');
  function discover({lat,lon,radius,kind,scope,q='',pageCursor='',limit=100}){
   if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(radius)||lat< -35||lat> -22||lon<16||lon>34||radius<500||radius>50000||!KINDS.has(kind))throw error(400,'Confirm a valid South African locality and category.');
   if(!withinBox(lat,lon,bounds))throw error(422,'This locality is outside the imported directory coverage.');
   const km=radius/1000,dy=km/110,dx=km/(110*Math.cos(Math.min(89,Math.abs(lat)+dy)*rad));
   let inspected=0,outside=0,matched=0;
   const selected=[];
   if(!Number.isSafeInteger(limit)||limit<1||limit>100||((pageCursor||limit!==100)&&scope!==ADMIN_SCOPE))throw error(400,'Pagination is available only for bounded Admin searches.');
   if(typeof q!=='string'||q.length>100)throw error(400,'Search text is too long.');
   const words=q.normalize('NFKC').match(/[\p{L}\p{N}]+/gu)||[];
   if(q.trim()&&(!words.length||words.length>10))throw error(400,'Enter a business name or search terms.');
   // Only quoted literal tokens and prefix matching: no raw FTS operators.
   const query=words.map(w=>'"'+w+'"*').join(' AND ');
   const filter=digest([snapshot,lat,lon,radius,kind,scope||'',query,limit]);
   const after=cursorAfter(pageCursor,filter);
   const args=[lat-dy,lat+dy,lon-dx,lon+dx,kind];
   const cursor=query?textSelect.iterate(query,...args):select.iterate(...args);
   let remaining=0;
   for(const r of cursor){
    inspected++;
    const d=distance(lat,lon,r.latitude,r.longitude);
    if(d>km){outside++;continue;}
    matched++;
    const key={rowid:r.rowid,id:r.id,rank:Math.round(d*100)};
    if(after&&compare(key,after)<=0)continue;
    remaining++;
    selected.push(key);
    if(selected.length>2*limit){selected.sort(compare);selected.length=limit;}
   }
   selected.sort(compare);selected.length=Math.min(limit,selected.length);
   const hasMore=scope===ADMIN_SCOPE&&remaining>selected.length;
   const last=selected.at(-1);
   const nextCursor=hasMore?Buffer.from(JSON.stringify([filter,last.rank,last.id])).toString('base64url'):null;
   const entries=selected.map(key=>{
    const r=detail.get(key.rowid);
    let types;try{types=JSON.parse(r.types);}catch{types=[];}
    return {id:r.id,placeId:r.id,name:r.name,address:r.address,area:r.area,province:r.province,
     latitude:r.latitude,longitude:r.longitude,distanceKm:key.rank/100,
     origin:PROVIDER,shopCategory:r.category,categorizationVerified:false,primaryType:types[0]||'',types,
     phone:r.phone,websiteUrl:website(r.website),rating:null,ratingCount:null,openNow:null,
     sourceUrl:'https://explore.overturemaps.org/',claimUrl:'https://teyza.co.za/?auth=register',
     photoRef:null,photoUrl:null,photoAttributions:[],attributions:CREDIT,isTeyzaMerchant:false};
   });
   const partial=lat-dy<bounds[1]||lat+dy>bounds[3]||lon-dx<bounds[0]||lon+dx>bounds[2];
   return {ok:true,version:'4.0-open-preview',provider:PROVIDER,release:m.release,directoryScope:m.scope,category:kind,entries,returned:entries.length,count:entries.length,matched,shopCategory:kind,photoCount:0,searchRadiusKm:km,areaSearchKm:km,
    ...(scope===ADMIN_SCOPE?{searchScope:ADMIN_SCOPE,hasMore,nextCursor,diagnostics:{queriesAttempted:1,queriesFailed:0,providerRows:inspected,outsideRadius:outside,categoryExcluded:0,missingLocationOrClosed:0}}:{}),
    attributions:CREDIT,warning:partial?'Search overlaps the edge of the imported directory.':null,
    coverageNotice:'Open source listings are incomplete and not verified merchants. Contacts, current hours and stock are not guaranteed.'};
  }
  return {health:()=>({ok:true,service:'teyza-places',version:'4.0-open-preview',provider:PROVIDER,release:m.release,directoryScope:m.scope,rows,dataReady:true,wholesaleDiscovery:true,expandedBusinessDiscovery:true,adminLocalDiscovery:ADMIN_SCOPE,attributions:CREDIT}),
   discover,suggest,
   listing(id){if(!ID.test(id))throw error(400,'Independent directory reference required.');const p=listing.get(id);if(!p)throw error(404,'Listing not in current directory.');return {ok:true,provider:PROVIDER,listing:p};},
   contact(id){if(!ID.test(id))throw error(410,'Legacy provider contact lookup is disabled; refresh the directory listing.');
    const r=contact.get(id);if(!r)throw error(404,'Listing not in the current directory.');
    return {ok:true,provider:PROVIDER,phone:r.phone,email:r.email,websiteUrl:website(r.website),whatsappVerified:false,permissionToMarket:false};},
   close(){db.close();}};
 }catch(e){db.close();throw e.status?e:error(503,'Open directory could not be loaded.');}
}
function createHandler({file=DEFAULT_DB,origins=ORIGINS,requireNational=false}={}){
 let directory=null;
 const get=()=>directory||(directory=openDirectory(file,{requireNational}));
 const handle=(req,res)=>{
  const origin=req.headers.origin;
  if(origins.has(origin)){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  const send=(status,body)=>{res.statusCode=status;res.end(JSON.stringify(body));};
  if(req.method==='OPTIONS'){res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.statusCode=204;return res.end();}
  if(req.method!=='GET')return send(405,{ok:false,error:'GET required'});
  try{
   const u=new URL(req.url,'https://teyza.co.za'),p=u.pathname.replace(/^\/teyzaPlaces(?=\/|$)/,'')||'/';
   if(p==='/'||p==='/health')return send(200,get().health());
   if(p==='/attribution'){
    const notice=fs.readFileSync(path.join(path.dirname(file),'ATTRIBUTION.txt'),'utf8');
    res.setHeader('Content-Type','text/plain; charset=utf-8');res.statusCode=200;return res.end(notice);
   }
   if(p==='/locality-suggest'){if(u.searchParams.getAll('q').length!==1||u.searchParams.getAll('province').length!==1)return send(400,{ok:false,error:'One locality and province required.'});return send(200,get().suggest(u.searchParams.get('q'),u.searchParams.get('province')));}
   if(['/shopper-place-photo','/shopper-place-photo.php'].includes(p))return send(410,{ok:false,error:'Independent directory does not supply Google photos.'});
   if(p==='/listing'){if(u.searchParams.getAll('placeId').length!==1)return send(400,{ok:false,error:'One place reference required.'});return send(200,get().listing(u.searchParams.get('placeId')));}
   if(p==='/directory-contact'||p==='/shopper-place-contact.php'){
    if(u.searchParams.getAll('placeId').length!==1)return send(400,{ok:false,error:'One place reference required.'});
    return send(200,get().contact(u.searchParams.get('placeId')));
   }
   if(['/directory-search','/shopper-discover','/shopper-discover.php'].includes(p)){
    if(['lat','lon','radius','category','scope','q','cursor','limit'].some(k=>u.searchParams.getAll(k).length>1))return send(400,{ok:false,error:'Duplicate search parameter'});
    const lat=num(u.searchParams.get('lat'),-35,-22),lon=num(u.searchParams.get('lon'),16,34),
     raw=u.searchParams.get('category')||'spaza',kind=raw==='wholesaler'?'wholesale':raw==='retail'||raw==='other'?'variety':raw,
     requested=u.searchParams.get('radius'),radius=requested===null?(kind==='spaza'?22000:40000):num(requested,500,50000),
     scope=u.searchParams.get('scope');
    if(lat===null||lon===null||radius===null||!KINDS.has(kind)||(scope&&scope!==ADMIN_SCOPE))return send(400,{ok:false,error:'Confirm latitude, longitude, radius and category.'});
    const limitValue=u.searchParams.get('limit'),limit=limitValue===null?100:/^[1-9][0-9]{0,2}$/.test(limitValue)?Number(limitValue):NaN;
    const pageCursor=u.searchParams.get('cursor')||'';
    if((u.searchParams.has('cursor')||u.searchParams.has('limit'))&&scope!==ADMIN_SCOPE)return send(400,{ok:false,error:'Admin search scope required for pagination.'});
    return send(200,get().discover({lat,lon,radius,kind,scope,q:u.searchParams.get('q')||'',pageCursor,limit}));
   }
   return send(404,{ok:false,error:'Unknown directory route'});
  }catch(e){return send(e.status||503,{ok:false,error:e.status?e.message:'Directory temporarily unavailable.'});}
 };
 handle.close=()=>{if(directory){directory.close();directory=null;}};return handle;
}
module.exports={openDirectory,createHandler,DEFAULT_DB,ADMIN_SCOPE,PROVIDER,ID,distance};
