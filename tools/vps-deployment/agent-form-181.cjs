const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,});
try{
for(const script of ['agent-native-registration','agent-native-release-registration-v1']){
 const page=await browser.newPage({viewport:{width:390,height:844}});
 page.setDefaultTimeout(6500);
 let calls=0,payload,errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
 const u=new URL(route.request().url()),p=u.pathname;
 if(p.startsWith('/api/')){
 const action=p.split('/').pop();
 const response={readiness:{native:true,agentLoginEnabled:true,enabled:true,ownerLoginEnabled:true,approvalEnabled:true,paymentMode:'agent_free_listing_optional_selling'},agent_login:{sessionToken:'vps1.'+'a'.repeat(43)},agent_me:{state:'approved',registrationAllowed:true,name:'Test'},agent_list:{cases:[]},create:{otpChannel:'sms',invitationAccepted:true}};
 if(action==='create'){payload=route.request().postDataJSON();calls++}
 return route.fulfill({json:{schema:1,...response[action]}});
 }
 if(p.endsWith('.html')||p.endsWith('.mjs'))return route.fulfill({contentType:p.endsWith('.html')?'text/html':'application/javascript',body:fs.readFileSync('web/app-first/public'+p,'utf8').replace('/js/agent-native-registration.mjs','/js/'+script+'.mjs')});
 return route.fulfill({status:204});
 });
 await page.goto('https://example.invalid/agent-registration.html');
 await page.fill('#agentEmail','agent@example.invalid');await page.fill('#agentPassword','offline-password');await page.click('#agentLogin button');
 await page.check('label:has-text("Register remotely") input');
 assert.equal(await page.isVisible('#gps'),false);
 for(const [k,v] of Object.entries({name:'Test salon',category:'Salon',about:'Offline test salon',address:'1 Test Street',area:'Durban',city:'Durban',ownerPhone:'0710000001'}))await page.fill('[name='+k+']',v);
 await page.check('[name=consent]');await page.click('#submit');
 await page.locator('#notice').filter({hasText:'SMS invitation requested'}).waitFor();
 assert.equal(calls,1);assert.deepEqual(payload.location,{source:'remote'});assert.equal(payload.ownerPhone,'+27710000001');
 assert.equal(await page.isVisible('#handOff'),false);assert.equal(await page.isVisible('#gps'),true);
 assert.deepEqual(errors,[]);console.log(script,'OK');
}
}finally{await browser.close()}
})()
