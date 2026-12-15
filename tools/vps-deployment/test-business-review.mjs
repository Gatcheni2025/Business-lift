import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
 const p=await browser.newPage();
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.setDefaultTimeout(4000);
 await p.route('**/*',r=>r.abort());
 const contents=name=>readFileSync(name,'utf8');
 const shell=contents('shell.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link[^>]*>/gi,'');
 await p.setContent(shell);
 await p.addStyleTag({content:contents('base.css')});
 await p.addStyleTag({content:contents('review.css')});
 await p.evaluate(()=>{
   window.$=id=>document.getElementById(id);
   window.generation=1;
   window.isVerificationAdmin=()=>true;
   window.decisions=[];
   window.api=async (endpoint,{businessInbox:q,profileReview:v})=>{
     if(v){
       if(v.op==='list')return {total:1,items:[{name:'Preview shop',revision:'fixture',area:'Durban',submitted:'2026-12-14T04:00:00Z'}]};
       if(v.op==='preview')return {image:document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]};
       window.decisions.push(v);return {state:v.op};
     }
     if(endpoint!=='crm/list')throw Error('Wrong route');
     return {pending:1,total:1,offset:q.offset,items:[{id:'one',name:'Kiosk <shop>',approval:'approved',address:'Durban',location:'pending',accuracy:12,submitted:'2026-12-14T04:00:00Z',request:'fixture'}]};
   };
   window.openVerification=id=>{$('verify-detail').hidden=false;$('verify-facts').textContent='Selected '+id;};
   window.clearVerificationDetail=()=>{$('verify-detail').hidden=true;};
 });
 const actual=contents('admin.js');
 const pos=actual.indexOf('function organizeRealReviewWorkspace()');
 const end=actual.indexOf('function resetRealReview()',pos);
 assert(pos>=0&&end>pos);
 await p.addScriptTag({content:actual.slice(pos,end)+'\n'+contents('ui.js')});
 await p.evaluate(()=>{
   for(const id of ['login','overview'])if($(id))$(id).hidden=true;
   for(let e=$('business-verification');e;e=e.parentElement)e.hidden=false;
   for(const id of ['real-business-review','owner-identity-review','teyza-finance-panel','completion-pilot'])$(id).hidden=false;
   organizeRealReviewWorkspace();teyzaBusinessDesk();
 });
 for(const width of [1536,390]){
    await p.setViewportSize({width,height:844});
    for(const [tab,id] of [['Applications','real-business-review'],['Locations (1)','business-locations'],['Photos (1)','business-photos'],['Owner checks','owner-identity-review'],['Finance','teyza-finance-panel'],['Test reviews','completion-pilot'],['Records','verify-filter']]){
      await p.getByRole('button',{name:tab,exact:true}).click();
      assert(await p.locator('#'+id).isVisible(),tab+' missing');
      assert.equal(await p.locator('#real-business-review').isVisible(),tab==='Applications');
      const dims=await p.locator('#business-verification').evaluate(e=>[e.scrollWidth,e.clientWidth,Math.round(e.getBoundingClientRect().right)]);
      console.log(width,tab,dims);
      assert(dims[0]<=dims[1]+2&&dims[2]<=width+1,'Review layout spills at '+width+' '+tab);
      if(tab==='Photos (1)'){
        await p.getByRole('button',{name:'Review photo'}).click();
        await p.locator('#business-photos canvas').waitFor();
        assert.equal(await p.locator('#business-photos canvas').count(),1);
        p.once('dialog',d=>d.accept());
        const operation=width===390?'Decline photo':'Publish photo';
        await p.getByRole('button',{name:operation}).click();
        await p.waitForFunction(()=>document.querySelector('#business-photos .br-status').innerText.includes('Photo '));
      }
      if(tab==='Locations (1)'){
        assert.equal(await p.locator('.br-row strong').innerText(),'Kiosk <shop>');
        await p.getByRole('button',{name:'View record'}).click();
        assert.equal(await p.locator('#verify-facts').innerText(),'Selected one');
      }
    }
 }
 assert.deepEqual(await p.evaluate(()=>window.decisions.map(d=>[d.op,d.confirmed])),[['approve',true],['decline',true]]);
 await p.evaluate(()=>document.getElementById('business-verification').hidden=true);
 await p.waitForFunction(()=>!document.querySelector('.br-row'));
 console.log('Admin tabs, location inbox, session cleanup and responsive layouts passed');
 const match='ovt_'+'a'.repeat(64),alt='ovt_'+'b'.repeat(64);
 const page=await browser.newPage();
 page.setDefaultTimeout(4000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.fulfill(r.request().url().endsWith('.mjs')?{body:contents('claim.mjs'),contentType:'text/javascript'}:{body:'<main></main>',contentType:'text/html'}));
 async function prepare(hasMatch){
   await page.goto('https://fixture.invalid/register?claim='+match);
   await page.evaluate(async({match,alt,hasMatch})=>{
     const {mountRealEvidence}=await import('/test.mjs');
     const draft={schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,legalType:'individual',province:'KwaZulu-Natal',assets:[{slot:'selfie',kind:'selfie'},{slot:'frontage',kind:'shop_front'},{slot:'legal',kind:'id'}],location:null};
     const row=(id,name)=>({placeId:id,name,address:'Durban',distanceM:24,suggested:true});
     window.saved=[];
     await mountRealEvidence(document.querySelector('main'),{
       geolocation:{getCurrentPosition:cb=>cb({timestamp:Date.now(),coords:{latitude:-29.85,longitude:31.02,accuracy:10}})},
       api:{manualLocation:true,readiness:async()=>true,status:async()=>draft,reviewStatus:async()=>({state:'draft',revision:1,businessApproved:false}),
         search:async()=>({schema:1,status:'directory_suggestions',searchId:'00000000-0000-4000-8000-000000000000',reviewRequired:true,locationReviewRequired:true,candidates:[row(alt,'Another shop'),...(hasMatch?[row(match,'Selected shop')]:[])]}),
         saveClaim:async(search,kind,placeId,confirmed)=>{window.saved.push([kind,placeId,confirmed]);return {...draft,location:{reviewRequired:true,kind,placeId}};}
       }});
   },{match,alt,hasMatch});
   for(const [index,value] of ['100 Business Road','Durban Central','Durban'].entries())await page.locator('input[type=text]').nth(index).fill(value);
   for(const e of (await page.locator('input[type=checkbox]').all()).slice(0,2))await e.check();
   await page.getByRole('button',{name:/Use my current business location/}).click();
 }
 await prepare(true);
 const claim=page.getByRole('button',{name:'Claim my business',exact:true});
 if(await claim.count()!==1)console.log((await page.locator('main').innerText()).slice(-750));
 assert.equal(await claim.count(),1);
 assert.equal(await page.getByText('Another shop').count(),0);
 await claim.click();
 assert.deepEqual(await page.evaluate(()=>window.saved),[]);
 await page.getByLabel(/authorized to represent/).check();
 await claim.click();
 assert.deepEqual(await page.evaluate(()=>window.saved),[['existing',match,true]]);
 await prepare(false);
 assert.equal(await claim.count(),0);
 assert.deepEqual(await page.evaluate(()=>window.saved),[]);
 assert.equal(await page.getByText(/selected listing could not be confirmed/).count(),1);
 assert.deepEqual(errors,[]);
 console.log('Existing claim, consent, exact selected listing and missing match passed');
}finally{await browser.close()}
