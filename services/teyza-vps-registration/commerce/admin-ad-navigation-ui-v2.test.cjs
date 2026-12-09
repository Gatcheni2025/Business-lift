'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'admin-ad-navigation-ui-v2.js'),'utf8');
const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(150),Buffer.from('ffd9','hex')]).toString('base64');
function fixture({reject=false,ctx=true,alive=()=>true}={}){
 const calls={decode:0,draw:0,close:0,append:0};let canvas;
 const context={atob,Blob,Uint8Array,document:{createElement(tag){assert.equal(tag,'canvas');canvas={style:{},setAttribute(){},getContext(kind){assert.equal(kind,'2d');return ctx?{drawImage(){calls.draw++}}:null}};return canvas}},createImageBitmap:async(blob)=>{calls.decode++;assert.equal(blob.type,'image/jpeg');if(reject)throw Error('decode');return {width:800,height:500,close(){calls.close++}}}};
 const render=vm.runInNewContext(source+'\nrenderGrowthAdCreative',context);
 const parent={append(node){assert.equal(node,canvas);assert.equal(node.width,800);assert.equal(node.height,500);assert.equal(node.src,undefined);calls.append++}};
 return {run:async(value=jpeg)=>render(parent,value,alive),calls};
}
test('authenticated JPEG renders without an image URL or CSP allowance',async()=>{
 const f=fixture();assert.equal(await f.run(),true);assert.deepEqual(f.calls,{decode:1,draw:1,close:1,append:1});
});
test('invalid image, decode failure or missing canvas holds publication',async()=>{
 const invalid=fixture();assert.equal(await invalid.run('invalid!'),false);assert.equal(invalid.calls.decode,0);
 for(const f of [fixture({reject:true}),fixture({ctx:false})]){assert.equal(await f.run(),false);assert.equal(f.calls.append,0);}
});
test('session change during image decoding never attaches private image',async()=>{
 let reads=0;const f=fixture({alive:()=>++reads===1});assert.equal(await f.run(),false);assert.equal(f.calls.append,0);assert.equal(f.calls.close,1);
});
test('paid review awaits the image before creating publication controls',()=>{
 const start=source.indexOf('if(x.creativeRequired===true){');
 const check=source.indexOf('if(!shown)',start),publish=source.indexOf("actions(card,['I independently reviewed the advertisement image",start);
 assert.ok(start>=0&&check>start&&publish>check);
 assert.match(source.slice(start,publish),/if\(!shown\).*continue;/s);
 assert.doesNotMatch(source,/data:image\/jpeg|createObjectURL\(/);
});

test('the new studio is independent of Business Verification and starts the creator before the paid review',()=>{
 assert.match(source,/const root=\$\('advertising-studio'\)/);
 assert.doesNotMatch(source,/\$\('business-verification'\)|\$\('real-business-review'\)/);
 const creator=source.indexOf('await renderAdminAdStudio(studio,current)');
 const queue=source.indexOf("await api('registrations/real/growth-list'");
 assert.ok(creator>=0&&queue>creator);
 assert.match(source,/Paid seller review unavailable; use Create and manage ads or refresh/);
});

test('creator uses uncropped image, exact home card and clear validation guidance',()=>{assert.match(source,/Math\.min\(640\/bitmap\.width,400\/bitmap\.height\)/);assert.match(source,/LIVE APP PREVIEW · HOME CAROUSEL/);assert.match(source,/Complete: /);assert.match(source,/Publish Teyza Verified map marker/);assert.match(source,/including the creator/);});

test('saved campaign and paid approval use the same compact preview layout',()=>{assert.match(source,/growthAdReviewPreview\(card,x,false\)/);assert.match(source,/growthAdReviewPreview\(c,x,isStaff\)/);assert.match(source,/maxHeight:'155px',objectFit:'contain'/);});
