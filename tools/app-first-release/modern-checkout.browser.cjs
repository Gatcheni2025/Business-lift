'use strict';
// Layout QA only. No real Firebase sign-in, Paystack call or live credentials.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('../admin-release/node_modules/playwright');
const {render}=require('./modern-checkout.cjs');
const root=path.resolve(__dirname,'../..'),publicDir=path.join(root,'web/app-first/public'),files=render(root);
const output=path.join(root,'premium-site-previews');
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.mjs':'application/javascript'};
const server=http.createServer((req,res)=>{
 try{
  const p=decodeURIComponent(new URL(req.url,'http://localhost').pathname),f=path.resolve(publicDir,'.'+p);
  if(!f.startsWith(publicDir+path.sep))throw Error('Invalid preview path.');
  // External authentication and payment logic is intentionally not evaluated
  // during these visual checks; existing security tests cover that code.
  if(p.endsWith('.mjs')){res.writeHead(200,{'Content-Type':'application/javascript'});res.end('export {};');return;}
  res.writeHead(200,{'Content-Type':types[path.extname(p)]||'application/octet-stream'});
  res.end(files.has(p)?files.get(p):fs.readFileSync(f));
 }catch{res.writeHead(404);res.end('Not found');}
});
async function main(){
 fs.mkdirSync(output,{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true});
 try{
  for(const [kind,url,account,login,checkout] of [['seller','/pay.html','#webAccount','#webLogin','#webCheckout'],['ads','/ads/index.html','#signedIn','#login','#checkout'],['listing','/business-listing-pay.html','#account',null,'#checkout']]){
   for(const width of [320,390,1365]){
    const page=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    const response=await page.goto(origin+url,{waitUntil:'load'});assert.equal(response.status(),200);
    const check=async()=>{
     const layout=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,headings:document.querySelectorAll('h1').length,progress:document.querySelectorAll('.mc-steps li').length}));
     assert.equal(layout.headings,1);assert.equal(layout.progress,3);assert(layout.scroll<=layout.width+2,kind+' horizontal overflow '+JSON.stringify(layout));
     assert(await page.locator('.mc-offer').isVisible());
     assert(await page.locator(checkout).isDisabled(),'Fixture must never enable checkout');
    };
    await check();
    await page.screenshot({path:path.join(output,'checkout-'+kind+'-details-'+width+'.png'),fullPage:true,animations:'disabled'});
    // Expose only an inert synthetic account for the responsive form preview.
    await page.evaluate(({account,login,kind})=>{
     document.querySelector(account).hidden=false;
     if(login)document.querySelector(login).hidden=true;
     document.body.dataset.mcStep='2';
     const values=kind==='seller'?{webShopName:'Example General Dealer',webShopType:'Spaza shop',webPrice:'R42.90',webShopUid:'synthetic-preview-only'}:kind==='ads'?{signedEmail:'preview@example.test',shopUid:'Synthetic account',mcAdName:'Fresh groceries near you',mcAdRadius:'10 km',mcAdTotal:'R29.00'}:{shop:'Example General Dealer',state:'Business approval: pending · Payment status: not enrolled'};
     for(const [id,text] of Object.entries(values)){const e=document.getElementById(id);if(e)e.textContent=text;}
    },{account,login,kind});
    await check();assert(await page.locator(checkout).isVisible());
    await page.screenshot({path:path.join(output,'checkout-'+kind+'-payment-'+width+'.png'),fullPage:true,animations:'disabled'});
    await page.close();
   }
  }
  console.log('All 18 modern checkout layout previews passed. No authentication or payment requests.');
 }finally{await browser.close();server.close();}
}
main().catch(e=>{server.close();console.error(e.message);process.exitCode=1;});
