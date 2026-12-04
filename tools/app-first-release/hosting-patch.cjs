'use strict';
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),crypto=require('node:crypto');
const {PROJECT}=require('./firebase-client.cjs');
const SITE=PROJECT,BASE='sites/'+SITE;
const overlayPaths=new Set(require('./paths.json'));
const registrationRoutes=['/register','/register/','/register.html','/signup','/signup/','/signup.html','/seller-register','/seller-register.html'];
function overlay(root,paths=overlayPaths){
 const files=new Map();
 for(const publicPath of paths){
  const bytes=zlib.gzipSync(fs.readFileSync(path.join(root,publicPath.slice(1))),{level:9});
  files.set(publicPath,{hash:crypto.createHash('sha256').update(bytes).digest('hex'),bytes});
 }
 return files;
}
const publicPaths=['/','/index.html','/download','/download/','/download.html','/how-it-works','/how-it-works/','/how-it-works.html','/for-shop-owners','/for-shop-owners/','/for-shop-owners.html','/seller-getting-started.html','/agents','/agents/','/agents.html','/work-privacy','/work-privacy/','/work-privacy.html','/support','/support/','/support.html','/seller-subscriptions','/seller-subscriptions/','/seller-subscriptions.html','/privacy.html','/terms.html','/data-deletion.html','/robots.txt','/sitemap.xml'];
const privateRoutes=['/work','/work/','/work.html','/owner-confirm','/owner-confirm/','/owner-confirm.html'];
function servingConfig(original,existingPaths=[]){
 const config=structuredClone(original||{});
 const pages=[...publicPaths.filter(p=>!['/robots.txt','/sitemap.xml'].includes(p)),...privateRoutes];
 const managed=[...overlayPaths,...pages,...registrationRoutes];
 const businessRegistration=config.redirects?.some(r=>r.glob==='/register'&&r.location==='/business-register.html');
 config.redirects=[...registrationRoutes.map(glob=>({glob,location:businessRegistration?'/business-register.html':'/download.html#sellers',statusCode:businessRegistration?302:301})),
  ...(config.redirects||[]).filter(r=>!managed.includes(r.glob))];
 const pageRewrites=pages.map(glob=>({glob,path:glob==='/'||glob==='/index.html'?'/index.html':'/'+glob.split('/')[1].replace(/\.html$/,'')+'.html'}));
 config.rewrites=[...pageRewrites,...[...overlayPaths].filter(p=>!p.endsWith('.html')).map(glob=>({glob,path:glob})),
  ...(config.rewrites||[]).filter(r=>!managed.includes(r.glob))];
 // Keep unrelated serving rules, admin headers, API routing and security settings intact.
 // Remove inherited robot directives from old rules, including catch-all noindex.
 // Retain every other header. Reapply noindex to all non-public existing files
 // and private route prefixes so this does not expose old account/admin pages.
 const originalHeaders=(config.headers||[]).map(rule=>({...rule,headers:Object.fromEntries(Object.entries(rule.headers||{}).filter(([key])=>key.toLowerCase()!=='x-robots-tag'))})).filter(rule=>Object.keys(rule.headers).length);
 const privateFiles=existingPaths.filter(p=>!publicPaths.includes(p)&&!p.startsWith('/assets/app/')&&p!=='/assets/app-first.css'&&p.endsWith('.html'));
 config.headers=[...originalHeaders,
  ...['/','/index.html','/download{,/,.html}','/support{,/,.html}','/seller-subscriptions{,/,.html}','/robots.txt','/sitemap.xml','/assets/app-first.css'].map(glob=>({glob,headers:{'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}})),
  {glob:'/assets/app/**',headers:{'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'}},
  {glob:'/js/seller-web-billing.mjs',headers:{'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'}},
  ...publicPaths.map(glob=>({glob,headers:{'X-Robots-Tag':'index, follow, max-image-preview:large','Cache-Control':'no-cache'}})),
  ...[...new Set([...privateFiles,...privateRoutes,'/admin{,/**,.html,-*.html}','/dashboard{,/**,.html,-*.html}','/workspace{,/**,.html}','/js/work*','/js/owner-confirm*'])].map(glob=>({glob,headers:{'X-Robots-Tag':'noindex, nofollow','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}}))];
 return config;
}
async function allFiles(client,version){
 const rows=new Map();let token;
 do{const result=await client.hosting('GET','/'+version+'/files',undefined,{status:'ACTIVE',pageSize:1000,...(token?{pageToken:token}:{})});
  for(const f of result.files||[])rows.set(f.path,f.hash);token=result.nextPageToken;
 }while(token);return rows;
}
function preserved(before,after,files){
 for(const [p,hash] of before)if(!files.has(p)&&after.get(p)!==hash)throw new Error('Existing website file was not preserved: '+p);
 for(const [p,file] of files)if(after.get(p)!==file.hash)throw new Error('Website file was not verified: '+p);
 if(after.size!==new Set([...before.keys(),...files.keys()]).size)throw new Error('Unexpected Hosting file count.');
}
function versionName(name){
 const clean=String(name||'').replace(/^projects\/(?:-|business-lift-3c19c)\//,'');
 if(!/^sites\/business-lift-3c19c\/versions\/[A-Za-z0-9_-]+$/.test(clean))throw new Error('Unexpected Hosting version or project.');
 return clean;
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function clone(client,source,wait=pause){
 let result=await client.hosting('POST','/'+BASE+'/versions:clone',{sourceVersion:source,finalize:false});
 const operation=result.name;
 if(!operation)throw new Error('Hosting did not return a clone operation.');
 const started=Date.now();
 while(!result.done){if(Date.now()-started>300000)throw new Error('Hosting clone timed out; the live website was not changed.');
  await wait(1000);result=await client.hosting('GET','/'+operation.replace(/^\//,''));}
 if(result.error)throw new Error(result.error.message||'Hosting clone failed.');
 return versionName(result.response?.name);
}
async function current(client,channel='live'){
 const r=await client.hosting('GET','/'+BASE+'/channels/'+channel);
 return versionName(r.release?.version?.name);
}
async function patch({client,root,backupPath,wait=pause,log=console.log,buildFiles=root=>overlay(root),
 configure=servingConfig,releaseLabel='WHOLESALE-WEBSITE-20261102',message='Teyza verified wholesale sourcing, spaza site and local shopping update'}){
 const domain=await client.hosting('GET','/projects/'+PROJECT+'/sites/'+SITE+'/customDomains/teyza.co.za');
 if(!domain.name?.endsWith('/customDomains/teyza.co.za'))throw new Error('teyza.co.za is not attached to the expected Firebase Hosting site.');
 const source=await current(client),original=await client.hosting('GET','/'+source),before=await allFiles(client,source),files=buildFiles(root,before);
 if(!before.has('/index.html'))throw new Error('The live version has no index.html. Stopping before changing Hosting.');
 const config=configure(original.config,[...before.keys()]),version=await clone(client,source,wait);
 // A local rollback record contains version metadata only; never tokens or seller evidence.
 const backup={release:releaseLabel,site:SITE,sourceVersion:source,patchedVersion:version,createdAt:new Date().toISOString(),oldConfig:original.config};
 const checkpoint=backupPath.replace(/\.json$/, '-'+version.split('/').at(-1)+'.json');
 fs.writeFileSync(checkpoint,JSON.stringify(backup,null,2),{mode:0o600});
 log('Cloned the active website. Uploading '+files.size+' app website files.');
 await client.hosting('PATCH','/'+version,{config},{updateMask:'config'});
 const population=await client.hosting('POST','/'+version+':populateFiles',{files:Object.fromEntries([...files].map(([p,f])=>[p,f.hash]))});
 const byHash=new Map([...files.values()].map(f=>[f.hash,f]));
 for(const hash of population.uploadRequiredHashes||[]){
  if(!byHash.has(hash))throw new Error('Hosting requested an unexpected file.');
  await client.upload(population.uploadUrl+'/'+hash,byHash.get(hash).bytes);
 }
 preserved(before,await allFiles(client,version),files);
 const configured=await client.hosting('GET','/'+version);
 if(JSON.stringify(configured.config)!==JSON.stringify(config)){
  // Protobuf servers can omit empty arrays or reorder object keys.
  const canonical=v=>JSON.stringify(v,(k,val)=>val&&typeof val==='object'&&!Array.isArray(val)?Object.fromEntries(Object.entries(val).sort()):val);
  const normal=v=>{const c=structuredClone(v);for(const key of ['redirects','rewrites','headers'])if(!c[key]?.length)delete c[key];return c;};
  if(canonical(normal(configured.config))!==canonical(normal(config)))throw new Error('Hosting configuration did not match the reviewed website overlay.');
 }
 await client.hosting('PATCH','/'+version,{status:'FINALIZED'},{updateMask:'status'});
 // Refuse to overwrite a newer deployment published while this overlay was prepared.
 if(await current(client)!==source)throw new Error('The live website changed during preparation. Nothing was published. Run DEPLOY-WEBSITE again to use the new live version.');
 const release=await client.hosting('POST','/'+BASE+'/channels/live/releases',{message},{versionName:version});
 if(await current(client)!==version)throw new Error('Hosting did not confirm the new live version. Check Firebase Hosting before retrying.');
 backup.releaseName=release.name;backup.publishedAt=new Date().toISOString();fs.writeFileSync(backupPath,JSON.stringify(backup,null,2),{mode:0o600});
 log('Website published: https://teyza.co.za/ · '+(before.size-[...before.keys()].filter(p=>files.has(p)).length)+' existing files preserved.');
 return backup;
}
async function rollback({client,backupPath,log=console.log}){
 const b=JSON.parse(fs.readFileSync(backupPath,'utf8'));
 if(b.site!==SITE)throw new Error('Rollback belongs to another site.');
 const source=versionName(b.sourceVersion),patched=versionName(b.patchedVersion);
 if(await current(client)!==patched)throw new Error('A different website release is live. Stopping so that a newer deployment is not overwritten.');
 await client.hosting('POST','/'+BASE+'/channels/live/releases',{message:'Restore website before app-first website overlay'},{versionName:source});
 log('Restored the website version that preceded this admin update.');
}
module.exports={SITE,BASE,publicPaths,privateRoutes,registrationRoutes,overlayPaths,overlay,servingConfig,allFiles,preserved,versionName,patch,rollback};
