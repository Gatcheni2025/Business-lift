'use strict';
const http=require('node:http');
const {spawn}=require('node:child_process');
const {execute,check,id,publicPage,active}=require('./actions.cjs');
const base='/local/';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
 'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const amount=n=>'R'+(n/100).toFixed(2);
function page({info:s,products,offers}){
 const lines=rows=>rows.map(x=>'<li><span>'+escape(x.title??x.name)+'</span><strong>'+amount(x.price)+'</strong></li>').join('');
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+escape(s.name)+' • Teyza</title><style>body{background:#f4f7ef;color:#103d3a;font:17px system-ui;margin:auto;padding:24px;max-width:640px}header{border-radius:24px;padding:28px;background:#0d5456;color:white}h1{letter-spacing:-1px;overflow-wrap:anywhere}b{color:#ecdf77}ul{padding:0}li{display:flex;justify-content:space-between;gap:16px;padding:16px;border-bottom:1px solid #d1dfd9;background:white}span,p{overflow-wrap:anywhere}a{display:inline-block;padding:12px 18px;margin:6px 0;background:#0d5456;border-radius:22px;color:white;text-decoration:none}small{display:block;margin:18px 0}</style></head><body><header><b>Teyza &nbsp; ✓ Verified business</b><h1>'+escape(s.name)+'</h1><p>'+escape(s.tagline||s.about)+'</p></header><p>'+escape(s.address||s.area)+'</p>'+
 (s.phone&&/^\+27\d{9}$/.test(s.phone)?'<a href="tel:'+s.phone+'">Call business</a> ':'')+
 (s.lat&&s.lon?'<a href="https://www.google.com/maps/dir/?api=1&amp;destination='+Number(s.lat)+','+Number(s.lon)+'">Directions</a>':'')+
 (offers.length?'<h2>Today’s offers</h2><ul>'+lines(offers)+'</ul>':'')+
 (products.length?'<h2>Products</h2><ul>'+lines(products)+'</ul>':'')+
 '<small>Search for '+escape(s.name)+' under Local in Teyza to follow this business and see current availability.</small><a href="/i/">Get Teyza</a></body></html>';
}
// Decode and re-encode approved formats. Never accept a path or return untrusted uploaded bytes.
function transcode(data){
 check(typeof data==='string'&&data.length<=11200000&&/^[A-Za-z0-9+/]+=*$/.test(data));
 const original=Buffer.from(data,'base64');
 check(original.length<=8388608,'Choose a file smaller than 8 MB.');
 const video=original.toString('ascii',4,8)==='ftyp';
 const image=original.subarray(0,3).equals(Buffer.from([255,216,255]))||original.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
 check(image||video,'Choose a JPEG, PNG or MP4.');
 const args=['-nostdin','-v','error','-max_alloc','67108864','-protocol_whitelist','pipe','-threads','2','-f',video?'mov':original[0]===255?'mjpeg':'png_pipe','-i','pipe:0','-map','0:v:0','-map_metadata','-1','-sn','-dn','-vf','scale=720:720:force_original_aspect_ratio=decrease:force_divisible_by=2','-threads','2'];
 if(video)args.push('-map','0:a:0?','-t','15','-r','24','-c:v','libx264','-crf','26','-pix_fmt','yuv420p','-preset','veryfast','-c:a','aac','-b:a','96k','-movflags','frag_keyframe+empty_moov','-f','mp4');
 else args.push('-frames:v','1','-q:v','3','-f','image2pipe','-c:v','mjpeg');
 return new Promise((resolve,reject)=>{
  const child=spawn('/usr/bin/ffmpeg',[...args,'pipe:1'],{timeout:25000,killSignal:'SIGKILL',stdio:['pipe','pipe','ignore'],env:{LANG:'C'}});
  const chunks=[];let size=0;
  const fail=()=>reject(Object.assign(Error('Could not process this file. Try a smaller photo or MP4.'),{status:422}));
  child.once('error',fail);
  child.stdin.on('error',()=>{});
  child.stdout.on('data',c=>{size+=c.length;if(size>8388608)child.kill('SIGKILL');else chunks.push(c);});
  child.once('close',code=>code===0&&size>128&&size<=8388608?resolve({bytes:Buffer.concat(chunks),mime:video?'video/mp4':'image/jpeg'}):fail());
  child.stdin.end(original);
 });
}
function createServer({pool,verify}){
 let since=0,count=0,converting=false;
 const limits=new Map();
 const server=http.createServer({maxHeaderSize:16384,requestTimeout:35000,headersTimeout:12000},async(req,res)=>{
  const reply=(n,data,mime='application/json; charset=utf-8',extra={})=>{
   const body=Buffer.isBuffer(data)||typeof data==='string'?data:JSON.stringify(data);
   res.writeHead(n,{...headers,'Content-Type':mime,'Content-Length':Buffer.byteLength(body),...extra});res.end(body);
  };
  let db;
  try{
   if(Date.now()-since>60000){since=Date.now();count=0;limits.clear();}
   check(++count<=1200,'Please wait and try again.',429);
   const url=req.url;
   if(req.method==='GET'&&url===base+'health'){
    await pool.query('SELECT id FROM tz_local.shops LIMIT 1');
    return reply(200,{ok:true,version:1,chargesEnabled:false});
   }
   const match=/^\/local\/(b|media)\/([a-f0-9-]{36})$/.exec(url);
   if(match&&req.method==='GET'){
    const key=id(match[2]);
    db=await pool.connect();
    await db.query("BEGIN READ ONLY; SET LOCAL search_path=tz_local,pg_catalog");
    if(match[1]==='b'){
     const data=await publicPage(db,key);
     await db.query('COMMIT');
     return reply(200,page(data),'text/html; charset=utf-8');
    }
    const {rows:[m]}=await db.query("SELECT p.media,p.mime FROM posts p JOIN shops s ON s.id=p.shop WHERE p.id=$1 AND p.media IS NOT NULL AND "+active,[key]);
    await db.query('COMMIT');
    if(!m)return reply(404,{ok:false});
    const size=m.media.length;
    if(req.headers.range){
     const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
     check(range,'Range unavailable.',416);
     const a=Number(range[1]),b=Math.min(size-1,Number(range[2]||size-1));
     check(a<=b&&a>=0,'Range unavailable.',416);
     return reply(206,m.media.subarray(a,b+1),m.mime,{'Content-Range':'bytes '+a+'-'+b+'/'+size,'Accept-Ranges':'bytes'});
    }
    return reply(200,m.media,m.mime,{'Accept-Ranges':'bytes'});
   }
   check(req.method==='POST'&&url===base+'v1','Page unavailable.',404);
   const h=req.headers;
   check(!h.origin||h.origin==='https://teyza.co.za','Origin unavailable.',403);
   check(!h['transfer-encoding']&&/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type']||''));
   const len=Number(h['content-length']);
   check(Number.isSafeInteger(len)&&len>0&&len<=11210000);
   const auth='Sign in to Teyza again.';
   check(/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization||''),auth,401);
   let v;
   try{v=await verify(h.authorization.slice(7));}catch{check(false,auth,401);}
   check(v?.emailVerified===true&&['google.com','apple.com','facebook.com'].includes(v.providerId)&&[v.providerSubject,v.firebaseUid,v.email].every(x=>typeof x==='string'&&x.length>0),auth,401);
   const requests=(limits.get(v.firebaseUid)||0)+(len>32000?15:1);limits.set(v.firebaseUid,requests);
   check(requests<=90,'Please wait before trying again.',429);
   const chunks=[];let sum=0;
   for await(const c of req){sum+=c.length;check(sum<=len);chunks.push(c);}
   check(sum===len);
   let payload;
   try{payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{check(false);}
   check(payload&&typeof payload.action==='string'&&payload.data&&typeof payload.data==='object');
   const {action,data}=payload;
   let media;
   if(data.media!=null){
    check(action==='post'&&data.kind==='status'&&len<=11210000);
    check(!converting,'Another video is processing. Try again shortly.',429);
    const owner=await pool.query('SELECT tz_local.owner_id($1,$2,$3,$4) shop',[v.firebaseUid,v.providerId,v.providerSubject,v.email]);
    check(owner.rows[0].shop===id(data.owner),'Business access required.',403);
    check(!converting,'Please wait and retry.',429);
    converting=true;
    try{media=await transcode(data.media);}finally{converting=false;}
   }else check(len<=16000);
   db=await pool.connect();
   await db.query("BEGIN; SET LOCAL search_path=tz_local,pg_catalog; SET LOCAL lock_timeout='3s'");
   const result=await execute(db,v,action,data,media);
   await db.query('COMMIT');
   return reply(200,{ok:true,result});
  }catch(e){
   if(db)await db.query('ROLLBACK').catch(()=>{});
   const status=Number.isInteger(e.status)&&e.status>=400&&e.status<=499?e.status:0;
   if(!status)process.stderr.write('Local request failed '+(String(e.code||'').match(/^[A-Z0-9]{5}$/)?.[0]||'service')+'\n');
   return reply(status||503,{ok:false,error:status?e.message:'Local services are temporarily unavailable.'});
  }finally{db?.release();}
 });
 server.maxConnections=32;
 return server;
}
if(require.main===module){
 const {Pool}=require('pg');
 const {createVerifier}=require('/opt/teyza-commerce/current/owner-auth-compat.cjs');
 const pool=new Pool({database:'teyza_staff',host:'/var/run/postgresql',user:'teyza_local_api',max:6,connectionTimeoutMillis:5000,statement_timeout:10000});
 pool.on('error',()=>process.stderr.write('Database temporarily unavailable.\n'));
 const server=createServer({pool,verify:createVerifier({apiKey:process.env.TEYZA_FIREBASE_WEB_API_KEY})});
 const clean=()=>pool.query('UPDATE tz_local.posts SET media=NULL,mime=NULL WHERE expires<=now() AND media IS NOT NULL; DELETE FROM tz_local.visits WHERE day<current_date-90; DELETE FROM tz_local.requests WHERE selected IS NULL AND expires<now()-interval \'30 days\' AND NOT EXISTS(SELECT FROM tz_local.quotes WHERE request=tz_local.requests.id)').catch(()=>process.stderr.write('Local expiry cleanup failed.\n'));
 server.listen(18813,'127.0.0.1',()=>{clean();setInterval(clean,3600000).unref();});
 process.once('SIGTERM',()=>server.close(()=>pool.end()));
}
module.exports={page,createServer,transcode};
