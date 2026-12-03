'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {expectedAsset,compareAsset}=require('./listing-link-verification.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
// Real 1x1 PNG fixture, including the complete eight-byte PNG signature.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const artwork={source:'untracked/approved.png',destination:'/assets/admin-benefits/approved.png',sha256:hash(png)};
const absent=()=>{throw Error('Not tracked in Git');};
test('Separately published approved PNG is verified against manifest without reading Git',()=>{
 const result=compareAsset(artwork,png,200,'image/png',absent);
 assert.equal(result.expectedSource,'approved_manifest_sha256');assert(result.exact&&result.semantic);
 assert(!compareAsset(artwork,Buffer.concat([png,Buffer.from('modified')]),200,'image/png',absent).exact);
 assert(!compareAsset(artwork,png,404,'image/png',absent).exact);
 const invalid=Buffer.from('89504e470d0a1a0000000000','hex');
 const malformed=compareAsset({...artwork,sha256:hash(invalid)},invalid,200,'image/png',absent);
 assert.equal(malformed.exact,true);assert.equal(malformed.semantic,false);
 assert.throws(()=>expectedAsset({...artwork,sha256:undefined},absent));
});
test('Text assets use exact signed Git bytes; Windows checkout CRLF cannot alter the expected digest',()=>{
 const a={source:'web/app-first/public/a.html',destination:'/a.html'};
 const bytes=Buffer.from('<meta http-equiv="refresh" content="0;url=https://play.google.com/store/apps/details?id=com.asiyedriver.asiye">\n');
 const git=source=>{assert.equal(source,a.source);return bytes;};
 const result=compareAsset(a,bytes,200,'text/html',git);
 assert.equal(result.expectedSource,'signed_source_git_blob');assert(result.exact&&result.semantic);
 assert(!compareAsset(a,Buffer.from(bytes.toString().replace(/\n/g,'\r\n')),200,'text/html',git).exact);
 assert.throws(()=>expectedAsset(a,absent));
});
test('Matching bytes alone cannot prove a working claim page',()=>{
 const a={source:'web/app-first/public/claim.html',destination:'/claim.html'},wrong=Buffer.from('<html>Not a claim page</html>');
 const result=compareAsset(a,wrong,200,'text/html',()=>wrong);
 assert.equal(result.exact,true);assert.equal(result.semantic,false);
});
