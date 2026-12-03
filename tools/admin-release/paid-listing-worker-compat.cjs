'use strict';
// Preserve the old worker's complete package, entrypoint, dependencies and
// behaviour. Only its public listing projection receives the validated
// complimentary/paid entitlement reader. No payment dispatch code is added.
const crypto=require('node:crypto');
const must=(ok,m)=>{if(!ok)throw Error(m);};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
// Windows checkout and deployed ZIP archives can use different newline
// encodings. Normalize only the source being inspected, not other files.
const lf=b=>b.toString('utf8').replace(/\r\n/g,'\n');
function one(s,a,b){
 must(s.split(a).length===2,'Unreviewed publication source structure.');
 return s.replace(a,()=>b);
}
function pureReader(billing){
 const source=lf(billing),start=source.indexOf('function paidState(uid,a,now){'),end=source.indexOf('\nfunction publicEntitlement(',start);
 must(start>=0&&end>start&&source.indexOf('function paidState(uid,a,now){',start+1)<0,'Reviewed paid reader not found.');
 const declarations=['const sha=','const identity=','const reference=','const stamp='].map(prefix=>{
  const lines=source.split('\n').filter(l=>l.startsWith(prefix));must(lines.length===1&&lines[0].endsWith(';'),'Reviewed pure identity helper not found.');return lines[0];
 });
 const code=["'use strict';","const crypto=require('node:crypto'),C=require('./listing-credit'),L={PLAN:C.PLAN,MONTHLY:C.MONTHLY};",...declarations,source.slice(start,end),'module.exports={paidState};',''].join('\n');
 new Function(code);must(!/\bfetch\s*\(|\bprovider\s*\(|\bgetSecret\b|charge_authorization/.test(code),'Payment dispatch code in projection.');return Buffer.from(code);
}
function compatibleArchive(original,credit,billing){
 const files=new Map(original),p='publication.js',old=files.get(p);
 must(Buffer.isBuffer(old)&&files.has('package.json')&&files.has('package-lock.json'),'Incomplete reviewed worker archive.');
 const packageJson=JSON.parse(files.get('package.json').toString('utf8'));
 must(packageJson.engines?.node==='22'&&typeof packageJson.main==='string'&&files.has(packageJson.main),'Worker entrypoint or runtime differs.');
 const reader=pureReader(billing),oldCredit=files.get('listing-credit.js');
 must(!oldCredit||lf(oldCredit)===lf(credit),'Existing credit module differs from reviewed version.');
 must(!files.has('enhanced-listing-projection.js'),'Worker projection already modified.');
 const originalText=old.toString('utf8'),crlf=/\r\n/.test(originalText);
 // Preserve a uniform original line-ending convention in the one patched
 // member. Mixed/unsupported encodings are not silently rewritten.
 must(!/\r(?!\n)/.test(originalText)&&(!crlf||!/(^|[^\r])\n/.test(originalText)),'Unsupported mixed worker source line endings.');
 let s=lf(old);
 const priorCredit=" const credit=Credit.state(uid,account,now);\n delete next.enhancedListingUntil;delete next.businessListingIntroduction;\n if(result.live&&credit?.active){next.enhancedListingUntil=credit.endsAt;next.businessListingIntroduction=typeof account.businessListingIntroduction==='string'?account.businessListingIntroduction.slice(0,300):'';}\n";
 if(s.includes(priorCredit))s=one(s,priorCredit,'');
 must(!/enhancedListingUntil|businessListingIntroduction|enhancedListingPaidEntitlement/.test(s.replace(/function publicRow[\s\S]*/,'')),'Unknown existing enhanced projection; no update.');
 const anchor=" Object.assign(next,offers.exposed(offers.effective(settings,shop)));";
 const patch=" const credit=require('./listing-credit').state(uid,account,now),paid=require('./enhanced-listing-projection').paidState(uid,account,now),enhanced=credit?.active?credit:paid;\n delete next.enhancedListingUntil;delete next.businessListingIntroduction;\n if(result.live&&enhanced?.active){next.enhancedListingUntil=enhanced.endsAt;next.businessListingIntroduction=typeof account.businessListingIntroduction==='string'?account.businessListingIntroduction.slice(0,300):'';}\n";
 must(s.includes("const result=state(uid,account,setup,verification,shop,billing,now);")&&s.includes("const next={...(shop||{}),sellerUid:uid,name:account.shopName"),'Legacy publication structure not reviewed.');
 s=one(s,anchor,patch+anchor);
 new Function(s);files.set(p,Buffer.from(crlf?s.replace(/\n/g,'\r\n'):s));files.set('listing-credit.js',oldCredit||credit);files.set('enhanced-listing-projection.js',reader);
 for(const [n,v] of original)if(n!==p)must(files.get(n).equals(v),'Unrelated worker member changed: '+n);
 return {files,report:{entrypoint:packageJson.main,priorPublication:sha(old),publication:sha(files.get(p)),credit:sha(files.get('listing-credit.js')),reader:sha(reader),changed:[p],added:[...files.keys()].filter(n=>!original.has(n))}};
}
module.exports={compatibleArchive,pureReader};
