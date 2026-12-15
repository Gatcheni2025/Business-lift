const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright-core');
const root=path.resolve('web/app-first/public');
(async()=>{
 const executablePath=['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(fs.existsSync);
 assert(executablePath,'Chrome missing');
 const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox']});
 fs.mkdirSync('premium-website-previews',{recursive:true});
 try{
  for(const [label,width,height] of [['desktop',1440,1000],['mobile',390,844]]){
   const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
   await page.route('https://teyza-preview.invalid/**',async route=>{
    const u=new URL(route.request().url());
    const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
    // Mock only initial provider availability; do not call any real authentication.
    if(name==='js/registration-public-identity.mjs'){
     await route.fulfill({contentType:'application/javascript',body:"document.getElementById('pilot-gate').hidden=true;document.getElementById('pilot-signin').hidden=false;document.getElementById('pilot-notice').textContent='Choose your original sign-in provider to continue.';document.getElementById('page-title').textContent='Secure sign-in';"});return;
    }
    const f=path.resolve(root,name);
    if(!f.startsWith(root+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){await route.fulfill({status:404,body:''});return;}
    const types={'.html':'text/html','.css':'text/css','.js':'application/javascript','.mjs':'application/javascript','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg'};
    await route.fulfill({contentType:types[path.extname(f)]||'application/octet-stream',body:fs.readFileSync(f)});
   });
   await page.goto('https://teyza-preview.invalid/business-registration-public.html');
   await page.locator('[data-provider=google]').waitFor({state:'visible'});
   for(const provider of ['google','apple','facebook'])assert(await page.locator('[data-provider='+provider+'] svg').isVisible());
   assert(await page.locator('.registration-photo img').evaluate(i=>i.complete&&i.naturalWidth>0));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   if(label==='mobile')assert((await page.locator('.panel').boundingBox()).y<(await page.locator('.rail').boundingBox()).y);
   await page.screenshot({path:'premium-website-previews/registration-'+label+'.png',fullPage:true});
   await page.goto('https://teyza-preview.invalid/');
   assert(await page.locator('.p-photo-mosaic img').count()===3);
   const newPhotos=page.locator('img[src*="teyza-diverse-"]');
   assert.equal(await newPhotos.count(),8);
   for(const img of await newPhotos.all()){
     await img.scrollIntoViewIfNeeded();await img.evaluate(i=>i.decode());assert(await img.evaluate(i=>i.naturalWidth>0));
   }
   await page.evaluate(()=>scrollTo(0,0));
   await page.locator('.p-photo-mosaic img').first().waitFor({state:'visible'});
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await page.screenshot({path:'premium-website-previews/home-'+label+'.png',fullPage:true});
   await page.locator('[data-demo-step="1"]').click();
   assert(await page.locator('.preview-profile-copy').isVisible());
   await page.locator('[data-demo-panel="1"] [data-demo-next="2"]').click();
   await page.locator('[data-demo-add="milk"]').click();
   await page.locator('[data-demo-basket]').click();
   await page.locator('[data-demo-request]').click();
   assert(await page.getByText('Example complete',{exact:true}).isVisible());
   await page.close();
  }
 }finally{await browser.close();}
 console.log('Desktop and mobile website layout, sign-in provider controls and interactive app preview passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
