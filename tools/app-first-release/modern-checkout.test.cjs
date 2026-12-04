'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {render,FILES}=require('./modern-checkout.cjs');
const root=path.resolve(__dirname,'../..'),publicDir=path.join(root,'web/app-first/public');
const source=p=>fs.readFileSync(path.join(publicDir,p.slice(1)),'utf8').replace(/\r\n/g,'\n');
const ids=s=>[...s.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
test('Modern checkout pages preserve every original control, routes, consent and private metadata',()=>{
 const pages=render(root);assert.deepEqual([...pages.keys()],FILES);
 assert.equal(pages.get('/pay.html'),pages.get('/pay/index.html'));
 for(const p of FILES.filter(p=>p.endsWith('.html'))){
  const h=pages.get(p),original=source(p);
  assert.equal((h.match(/<h1>/g)||[]).length,1);
  assert.equal(ids(h).length,new Set(ids(h)).size);
  for(const id of ids(original))assert(ids(h).includes(id),p+' missing '+id);
  for(const text of ['noindex,nofollow','mc-steps','mc-benefits','Payment summary','Paystack hosted payment','mc-secure','mc-trust','id="'])assert(h.includes(text),p+' missing '+text);
  assert(!/Bank Transfer|Payoneer|PayPal|Apple Pay/.test(h),'Do not advertise unsupported payment methods');
  assert(/id="(?:webCheckout|checkout)"[^>]*disabled/.test(h),'Checkout remains disabled before identity verification');
  assert.equal((h.match(/<script\b/g)||[]).length,(original.match(/<script\b/g)||[]).length);
 }
 assert(pages.get('/pay.html').includes('id="webPrice"'));
 assert(pages.get('/pay.html').includes('R99 on the first of each month'));
 assert(pages.get('/ads/index.html').includes('R29 covers up to 10 km; each extra kilometre adds R2'));
 assert(pages.get('/ads/index.html').includes('id="mcAdTotal"'));
 assert(pages.get('/business-listing-pay.html').includes('R10 refundable card verification'));
 assert(pages.get('/business-listing-pay.html').includes('No charge for a valid complimentary voucher'));
 assert(pages.get('/business-listing-pay.html').includes('id="mcListingConfirm"'));
});
test('Modern checkout only adds presentation state to the original payment scripts',()=>{
 const files=render(root),ad=files.get('/js/ads-web-billing.mjs'),listing=files.get('/js/enhanced-listing-web.mjs');
 // Parse ESM including top-level await without evaluating any requests.
 for(const s of [ad,listing])assert.doesNotThrow(()=>new vm.SourceTextModule(s));
 for(const marker of ["api('ads_checkout'","api('ads_confirm'","if(result.paid===true)","validAdPrice(r.amountCents,ad.radiusKm)","confirmedSellerUid:uid","sessionStorage.setItem(receiptKey(uid)","getIdToken(true)"])assert(ad.includes(marker));
 assert(ad.includes("mcEligible?money(selected.amountCents):'—'"));
 assert(ad.includes("if(result.paid===true){\n    mcConfirmed=true;"));
 assert(ad.includes("generation++;ads=[];health=null;selectedId=null;busy=false;mcConfirmed=false;"));
 for(const marker of ["request('enhanced_listing_checkout'","state.checkoutAvailable!==true","consent","checkedCheckout(r.checkoutUrl)","getIdToken(true)","matched=!!user&&state?.sellerUid===user.uid","if(result.sellerUid!==auth.currentUser?.uid)throw Error('Account mismatch.')","verificationCents===1000","monthlyCents===9900","state.activePaidListing?.active===true","state.credit?.active===true"])assert(listing.includes(marker),marker);
 assert(listing.includes("el('mcListingSummary').hidden=!(valid&&state.checkoutAvailable===true)"));
 assert(!files.has('/js/seller-web-billing.mjs'),'Seller billing logic is unchanged byte-for-byte');
});
