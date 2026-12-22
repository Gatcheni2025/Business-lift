'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {timingSafeEqual,randomBytes}=require('node:crypto');
const M=require('./manager.cjs');
process.umask(0o077);
const dir=process.env.TEYZA_MANAGER_DATA;
const stage=process.env.TEYZA_SUPPLIER_STAGE_DIR;
const port=Number(process.env.TEYZA_MANAGER_PORT??18443);
if(!dir||!stage||!path.isAbsolute(dir)||!path.isAbsolute(stage)||!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('Configure private manager directories and port');
for(const d of [dir,stage]){const s=fs.lstatSync(d);if(!s.isDirectory()||(s.mode&0o077)!==0||fs.realpathSync(d)!==d)throw Error('Private directory required');}
const secretPath=path.join(dir,'dashboard.key');
const st=fs.lstatSync(secretPath);
if(!st.isFile()||(st.mode&0o077)!==0)throw Error('Private dashboard credential required');
const secret=fs.readFileSync(secretPath,'utf8').trim();
if(!/^[0-9a-f]{64}$/.test(secret))throw Error('Invalid dashboard credential');
const db=M.open(path.join(dir,'catalogue.sqlite'));
const csrf=randomBytes(32).toString('hex');
const host='127.0.0.1:'+port;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=(c,currency)=>currency+' '+(c/100).toFixed(2);
const secureEq=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const css=`*{box-sizing:border-box}body{margin:0;background:#f5f7f5;color:#163a30;font:15px system-ui,sans-serif}header{background:#0a4d3c;color:white;padding:24px 5vw}header h1{margin:0;font-size:26px}header p{margin:8px 0 0;color:#d9e8dd}main{max-width:1450px;margin:auto;padding:24px}h2{font-size:21px;margin:24px 0 12px}a{color:#0b5d4a}button{background:#0b5d4a;color:white;border:0;border-radius:8px;padding:10px 14px;font-weight:650;cursor:pointer}input,select{padding:8px;border:1px solid #c8d7d1;border-radius:6px;max-width:100%;background:white}label{display:block;font-size:12px;font-weight:650}article,.panel{background:white;border:1px solid #e2e9e5;border-radius:16px;padding:18px;margin-bottom:12px;box-shadow:0 3px 12px #0a4d3c08}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.metric{font-size:26px;font-weight:700}.muted{color:#537269;font-size:13px}.badge{background:#e7f2e9;border-radius:20px;padding:5px 10px;font-size:12px;display:inline-block}.warn{background:#fff1d9;padding:12px;border-radius:8px}.actions{display:flex;gap:8px;flex-wrap:wrap;align-items:end}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px}.fields input{width:100%}summary{cursor:pointer;font-weight:600}form{margin-top:12px}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:9px;border-bottom:1px solid #e1eae5}small{display:block}.row{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}.danger{background:#79524b}footer{padding:16px;color:#537269} @media(max-width:600px){main{padding:12px}header{padding:20px}}`;
const page=(body)=>'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Teyza Supplier Catalogue Manager</title><style>'+css+'</style><header><h1>TEYZA · Supplier Catalogue Manager</h1><p>Private operations · Product approval and pricing review</p></header><main>'+body+'</main><footer>Private review only. Publication and checkout are disabled.</footer></html>';
const hidden=(k,v)=>'<input type="hidden" name="'+k+'" value="'+esc(v)+'">';
function dashboard(url){
 const q=(url.searchParams.get('q')??'').slice(0,100);
 const provider=url.searchParams.get('provider')??'';
 const mode=url.searchParams.get('mode')??'';
 const review=url.searchParams.get('review')??'';
 const offset=Math.max(0,Math.min(1000000,Number.parseInt(url.searchParams.get('offset')??'0',10)||0));
 const s=M.summary(db),counts=s.counts;
 const total=counts.reduce((n,r)=>n+r.count,0),live=counts.filter(r=>r.mode!=='sandbox').reduce((n,r)=>n+r.count,0),prepared=M.exportPrepared(db).entries.length;
 const conditions=[],args=[];
 if(provider){conditions.push('provider=?');args.push(provider);}
 if(mode){conditions.push('mode=?');args.push(mode);}
 if(review){conditions.push('review=?');args.push(review);}
 if(q){conditions.push("instr(lower(data),lower(?))>0");args.push(q);}
 const where=conditions.length?' WHERE '+conditions.join(' AND '):'';
 const matches=db.prepare('SELECT count(*) AS n FROM products'+where).get(...args).n;
 const rows=db.prepare('SELECT * FROM products'+where+' ORDER BY observed DESC,key LIMIT 30 OFFSET ?').all(...args,offset);
 const options=(list,current)=>list.map(([v,l])=>'<option value="'+esc(v)+'"'+(v===current?' selected':'')+'>'+esc(l)+'</option>').join('');
 const cards=M.suppliers.map(([name,id,status])=>{const c=counts.filter(r=>r.provider===id),l=c.filter(r=>r.mode!=='sandbox').reduce((n,r)=>n+r.count,0),t=c.filter(r=>r.mode==='sandbox').reduce((n,r)=>n+r.count,0);return '<article><strong>'+esc(name)+'</strong><p class="muted">'+esc(status)+'</p><span class="badge">'+l+' real candidates</span> '+(t?'<span class="badge">'+t+' sandbox</span>':'')+'</article>';}).join('');
 const items=rows.map(r=>{
  const p=JSON.parse(r.data),price=r.price?JSON.parse(r.price):null,shipping=p.shipping;
  const fresh=M.isFresh(p.observedAt)&&shipping&&M.isFresh(shipping.quotedAt);
  const priority=fresh&&p.stockQuantity>=10&&shipping.maximumDays!==null&&shipping.maximumDays<=21;
  let b='<article><div class="row"><strong>'+esc(p.title)+'</strong><span class="badge">'+esc(r.review)+'</span></div><p class="muted">'+esc(p.provider)+' · '+esc(p.mode)+' · '+esc(p.sku)+' · '+esc(p.category)+'</p><div class="row"><span>Cost: <b>'+money(p.unitCostCents,p.currency)+'</b></span><span>Stock: <b>'+esc(p.stockQuantity)+(p.stockCapped?'+':'')+'</b></span><span>'+esc(shipping?money(shipping.costCents,p.currency)+' shipping · '+shipping.estimatedDays+' days · '+shipping.postalCode:'Shipping unconfirmed')+'</span></div><p class="muted">'+esc(p.observedAt)+' · '+(priority?'Priority candidate':fresh?'Standard review':'Stale or unquoted')+'</p>';
  if(price)b+='<p>Proposed retail: <b>'+money(price.retailCents,'ZAR')+'</b> · Landed: '+money(price.landedCents,'ZAR')+'</p>';
  b+='<details><summary>Review candidate</summary><form method="post" action="/review">'+hidden('csrf',csrf)+hidden('key',r.key)+hidden('fingerprint',r.fingerprint)+'<div class="fields">'+[
 ['fxCents','ZAR cents per '+p.currency,p.currency==='ZAR'?'100':''],['extraCents','Import/tax/other cost (ZAR cents)',''],['markupBps','Markup (basis points)',''],['paymentFeeBps','Payment fee (basis points)',''],['fixedFeeCents','Fixed payment fee (ZAR cents)','']
 ].map(([k,l,v])=>'<label>'+esc(l)+'<input type="number" min="0" name="'+k+'" value="'+v+'"></label>').join('')+'</div><p class="muted">100 basis points = 1%. Enter confirmed costs including any applicable duties, VAT and fees; zero only if confirmed.</p><label><input type="checkbox" name="confirmed" value="yes"> I have confirmed landed cost, quote and pricing assumptions.</label><p class="actions">'+(p.mode!=='sandbox'&&fresh&&shipping.maximumDays!==null?'<button name="decision" value="prepared">Prepare for review</button>':'')+'<button name="decision" value="hold">Hold</button><button class="danger" name="decision" value="rejected">Reject</button></p></form></details></article>';
  return b;
 }).join('');
 const pagination=delta=>{const u=new URL(url);u.searchParams.set('offset',String(offset+delta));return esc(u.pathname+u.search);};
 return page('<p class="warn">Private staging only — no product is live or purchasable. Shipping estimates apply to the quoted postcode.</p><div class="grid">'+[['All candidates',total],['Real-source candidates',live],['Fresh prepared',prepared],['Stale observations',s.stale]].map(([l,n])=>'<article><div class="muted">'+l+'</div><div class="metric">'+n+'</div></article>').join('')+'</div><h2>Supplier connections</h2><div class="grid">'+cards+'</div><h2>Snapshot import status</h2><div class="panel"><table><tr><th>Snapshot</th><th>Status</th><th>Last check</th></tr>'+s.sources.map(x=>'<tr><td>'+esc(x.filename)+'</td><td>'+esc(x.state)+' · '+esc(x.detail)+'</td><td>'+esc(x.checked_at)+'</td></tr>').join('')+'</table><form method="post" action="/scan">'+hidden('csrf',csrf)+'<button>Import current private snapshots</button> <a href="/export">Download private prepared JSON</a></form></div><h2>Product review</h2><form class="actions panel" method="get"><input name="q" placeholder="Search products" value="'+esc(q)+'"><select name="provider">'+options([['','All suppliers'],...M.suppliers.map(([n,id])=>[id,n])],provider)+'</select><select name="mode">'+options([['','All source modes'],['live','Live'],['approved_feed','Approved feed'],['sandbox','Sandbox']],mode)+'</select><select name="review">'+options([['','All decisions'],['pending','Pending'],['prepared','Prepared'],['hold','Hold'],['rejected','Rejected']],review)+'</select><button>Filter</button></form><p class="muted">'+matches+' matching candidates</p>'+items+(!items?'<article>No matching products. Import an approved source snapshot to begin.</article>':'')+'<div class="row">'+(offset>0?'<a href="'+pagination(-30)+'">Previous</a>':'')+(offset+30<matches?'<a href="'+pagination(30)+'">Next</a>':'')+'</div>');
}
function scan(){return M.scan(db,stage);}
function doScan(){try{const result=scan();console.log(JSON.stringify({snapshotChecks:result}));}catch{console.error('Private snapshot directory scan failed; review permissions.');}}
doScan();const timer=setInterval(doScan,300000);timer.unref();
const server=http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
 const send=(status,body,type='text/html; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type});res.end(body);};
 if(req.headers.host!==host)return send(400,'Invalid host','text/plain');
 const expected='Basic '+Buffer.from('teyza:'+secret).toString('base64');
 if(!secureEq(req.headers.authorization??'',expected)){res.setHeader('WWW-Authenticate','Basic realm="Teyza private catalogue"');return send(401,'Authentication required','text/plain');}
 try{
  const url=new URL(req.url,'http://'+host);
  if(req.method==='GET'&&url.pathname==='/')return send(200,dashboard(url));
  if(req.method==='GET'&&url.pathname==='/export'){res.setHeader('Content-Disposition','attachment; filename="teyza-private-prepared.json"');return send(200,JSON.stringify(M.exportPrepared(db),null,2),'application/json');}
  if(req.method==='GET'&&url.pathname==='/status')return send(200,JSON.stringify(M.summary(db),null,2),'application/json');
  if(req.method!=='POST'||!['/review','/scan'].includes(url.pathname))return send(404,'Not found','text/plain');
  if(req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/x-www-form-urlencoded')return send(403,'Invalid request','text/plain');
  let body='';for await(const chunk of req){body+=chunk;if(body.length>8192){return send(413,'Too large','text/plain');}}
  const p=new URLSearchParams(body);
  if(!secureEq(p.get('csrf')??'',csrf))return send(403,'Invalid request','text/plain');
  if(url.pathname==='/scan')scan();
  else{
   const get=k=>/^\d{1,12}$/.test(p.get(k)??'')?Number(p.get(k)):NaN;
   M.review(db,p.get('key'),p.get('fingerprint'),p.get('decision'),{fxCents:get('fxCents'),extraCents:get('extraCents'),markupBps:get('markupBps'),paymentFeeBps:get('paymentFeeBps'),fixedFeeCents:get('fixedFeeCents'),confirmed:p.get('confirmed')==='yes'});
  }
  res.writeHead(303,{Location:'/'});res.end();
 }catch{return send(400,page('<p class="warn">Request could not be completed. Check current candidate, freshness and confirmed pricing inputs.</p><a href="/">Back to catalogue</a>'));}
});
server.requestTimeout=15000;server.headersTimeout=10000;server.listen(port,'127.0.0.1',()=>console.log('Private catalogue manager listening on loopback '+port));
