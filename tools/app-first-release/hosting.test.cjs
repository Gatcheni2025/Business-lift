'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {patch,rollback,servingConfig,overlay,versionName}=require('./hosting-patch.cjs');
const root=path.resolve(__dirname,'../../web/app-first/public'),base='sites/business-lift-3c19c/versions/';
function setup(options={}){
 const source=base+'original',next=base+'patched',existing=new Map([['/index.html','home-hash'],['/assets/app/home.webp','old-image'],['/shops.html','shops-hash'],['/js/firebase-r2.js','existing-auth-hash'],['/admin-sellers.html','old-admin']]);
 const config={cleanUrls:true,trailingSlashBehavior:'REMOVE',rewrites:[{glob:'/api/**',function:'existingApi'},{glob:'**',path:'/404.html'}],
  headers:[{glob:'**',headers:{'X-Frame-Options':'DENY'}}],redirects:[{glob:'/old-shop',location:'/shops.html',statusCode:301}]};
 let live=source;const versions=new Map([[source,{config,files:existing}]]),calls=[],directory=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-admin-test-'));
 const client={hosting:async(method,uri,body,query)=>{
  calls.push({method,uri,body,query});
  if(uri.endsWith('/customDomains/teyza.co.za'))return {name:options.wrongDomain?'wrong':uri.slice(1)};
  if(uri.endsWith('/channels/live'))return {release:{version:{name:options.race&&versions.has(next)?base+'newer':live}}};
  if(uri.endsWith('/versions:clone')){versions.set(next,{config:structuredClone(config),files:new Map(existing)});return {name:'sites/business-lift-3c19c/operations/clone'};}
  if(uri.includes('/operations/'))return {done:true,response:{name:next}};
  if(uri.endsWith('/channels/live/releases')){live=query.versionName;return {name:'release/new'};}
  const name=uri.slice(1).replace(/\/files$|:populateFiles$/,'');const version=versions.get(name);assert(version,'Unknown fake route '+uri);
  if(uri.endsWith('/files')){
   assert.equal(query.status,'ACTIVE','Preservation checks must list uploaded files, not only remaining uploads');
   const files=[...version.files].map(([path,hash])=>({path,hash,status:'ACTIVE'}));
   if(options.dropFile&&name===next)return {files:files.filter(f=>f.path!=='/shops.html')};return {files};
  }
  if(uri.endsWith(':populateFiles')){for(const [p,h] of Object.entries(body.files))version.files.set(p,h);
   return {uploadRequiredHashes:[...new Set(Object.values(body.files))],uploadUrl:'https://upload-firebasehosting.googleapis.com/upload/'+next+'/files'};}
  if(method==='PATCH'){if(body.config)version.config=body.config;if(body.status)version.status=body.status;return {name,...version};}
  return {name,config:version.config};
 },upload:async()=>{if(options.failUpload)throw new Error('Upload failed');}};
 return {client,source,next,calls,config,existing,versions,backupPath:path.join(directory,'backup.json'),log:()=>{},wait:async()=>{},root,live:()=>live};
}
test('Hosting overlay preserves unrelated files, configuration and the exact rollback version before publication',async()=>{
 const f=setup(),result=await patch(f);assert.equal(f.live(),f.next);assert.equal(result.sourceVersion,f.source);
 for(const [p,h] of f.existing)if(!require('./paths.json').includes(p))assert.equal(f.versions.get(f.next).files.get(p),h);
 assert.equal(f.versions.get(f.next).files.get('/index.html'),overlay(root).get('/index.html').hash);
 assert(f.versions.get(f.next).config.redirects.some(r=>r.glob==='/old-shop'));assert(f.versions.get(f.next).config.redirects.some(r=>r.glob==='/register.html'&&r.location==='/download.html#sellers'));
 assert(f.versions.get(f.next).config.rewrites.some(r=>r.function==='existingApi'));
 const calls=f.calls;assert(calls.findIndex(c=>c.body?.status==='FINALIZED')<calls.findIndex(c=>c.uri.endsWith('/channels/live/releases')));
 assert.equal(JSON.parse(fs.readFileSync(f.backupPath)).patchedVersion,f.next);
 await rollback(f);assert.equal(f.live(),f.source);
});
test('Missing preserved files, upload failure, wrong domain and a concurrent deployment cannot publish',async()=>{
 for(const options of [{dropFile:true},{failUpload:true},{wrongDomain:true},{race:true}]){
  const f=setup(options);await assert.rejects(patch(f));assert(!f.calls.some(c=>c.uri.endsWith('/channels/live/releases')));
 }
});
test('Rollback refuses to overwrite a later website deployment or another project',async()=>{
 const f=setup();await patch(f);await rollback(f);await assert.rejects(rollback(f),/different website release/);
 fs.writeFileSync(f.backupPath,JSON.stringify({site:'another-site'}));await assert.rejects(rollback(f),/another site/);
 assert.throws(()=>versionName('sites/other/versions/123'));assert.throws(()=>versionName(base+'../123'));
});
test('Marketing assets are scoped and registration redirects precede legacy catch-all rewrites',()=>{
 const files=overlay(root);assert.equal(files.size,require('./paths.json').length);assert(![...files.keys()].some(p=>p.includes('admin')||p.startsWith('/api/')));
 const config=servingConfig({rewrites:[{glob:'**',path:'/404.html'}]});assert.equal(config.rewrites.at(-1).glob,'**');
 assert(config.redirects.some(r=>r.glob==='/register'&&r.statusCode===301));assert(config.rewrites.some(r=>r.glob==='/download'&&r.path==='/download.html'));
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');assert(!html.includes('data-open-register'));assert(!html.includes('landing-auth'));assert(!html.includes('auth=register'));
 assert(html.includes('Actual Teyza Android app screens'));
 assert(html.includes('Google Play'));assert(html.includes('App Store'));
 assert(html.includes('https://play.google.com/store/apps/details?id=com.asiyedriver.asiye'));assert(html.includes('https://apps.apple.com/za/app/id6827037733'));
 assert(!html.includes('iPhone release coming soon'));
 const download=fs.readFileSync(path.join(root,'download.html'),'utf8');
 assert(download.includes('https://play.google.com/store/apps/details?id=com.asiyedriver.asiye'));assert(download.includes('https://apps.apple.com/za/app/id6827037733'));
 assert(!download.includes('App Store release coming soon'));
 assert(html.includes('class="demo-stage"'));assert(html.includes('/assets/app-demo.js'));assert(html.includes('p-feature-grid'));assert(html.includes('p-store-row'));assert(!html.includes('href="/agents.html"'));assert(!html.includes('<h3>For field agents</h3>'));
});

test('Inherited noindex is removed from public pages while old private files and work pages stay excluded',()=>{
 const original={headers:[{glob:'**',headers:{'X-Robots-Tag':'noindex,nofollow','Strict-Transport-Security':'max-age=31536000'}},{glob:'/admin/**',headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex'}}]};
 const c=servingConfig(original,['/index.html','/legacy-account.html','/work.html']);
 assert.equal(original.headers[0].headers['X-Robots-Tag'],'noindex,nofollow');
 assert.equal(c.headers.find(h=>h.glob==='**').headers['Strict-Transport-Security'],'max-age=31536000');
 assert(!c.headers.find(h=>h.glob==='**').headers['X-Robots-Tag']);
 for(const page of ['/','/index.html','/how-it-works.html','/agents.html','/sitemap.xml'])assert(c.headers.some(h=>h.glob===page&&h.headers['X-Robots-Tag']?.startsWith('index')));
 for(const page of ['/work.html','/owner-confirm.html','/legacy-account.html'])assert(c.headers.some(h=>h.glob===page&&h.headers['X-Robots-Tag']==='noindex, nofollow'));
});

test('Business account staging preserves live routes; activation verifies portal files and replaces only seller redirects',async()=>{
 const {phaseOptions}=require('./business-account-rollout.cjs');
 const stage=setup(),staged=phaseOptions('stage');
 await patch({...stage,...staged,backupPath:stage.backupPath});
 assert.deepEqual(stage.config,stage.versions.get(stage.next).config);
 const account=staged.buildFiles(root);assert.equal(account.size,6);
 const activate=setup(),active=phaseOptions('activate');
 await assert.rejects(patch({...activate,...active,backupPath:activate.backupPath}),/Stage and verify/);
 assert(!activate.calls.some(c=>c.uri.endsWith('/versions:clone')));
 for(const [p,f] of account)activate.existing.set(p,f.hash);
 activate.config.redirects.unshift({glob:'/register.html',location:'/download.html#sellers',statusCode:301});
 await patch({...activate,...active,backupPath:activate.backupPath});
 const updated=activate.versions.get(activate.next).config;
 for(const route of require('./hosting-patch.cjs').registrationRoutes){
  assert.deepEqual(updated.redirects.filter(r=>r.glob===route),[{glob:route,location:'/business-register.html',statusCode:302}]);
 }
 assert.deepEqual(updated.headers,activate.config.headers);assert.deepEqual(updated.rewrites,activate.config.rewrites);
 assert(updated.redirects.some(r=>r.glob==='/old-shop'));
 assert(servingConfig(updated).redirects.some(r=>r.glob==='/register'&&r.location==='/business-register.html'));
});
