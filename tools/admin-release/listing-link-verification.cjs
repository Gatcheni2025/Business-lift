'use strict';
// Public read-only verification. No login, real voucher, PII, Firebase writes,
// Paystack calls or SMS/WhatsApp sends. Text assets use exact Git bytes.
// The separately released master PNG is pinned by its approved manifest hash.
const crypto=require('node:crypto'),path=require('node:path'),{execFileSync}=require('node:child_process');
const manifest=require('../app-first-release/listing-offer-assets.json');
const root=path.resolve(__dirname,'../..'),sourceCommit='6304202cd91a667452b2df2067b38d9627ae17c0';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const ANDROID='https://play.google.com/store/apps/details?id=com.asiyedriver.asiye';
const IOS='https://apps.apple.com/za/app/teyza/id6827037733';
function expectedAsset(a,readGit=(source)=>execFileSync('git',['show',sourceCommit+':'+source],{cwd:root,maxBuffer:8*1024*1024})){
 if(a.destination.endsWith('.png')){
  if(typeof a.sha256!=='string'||!/^[a-f0-9]{64}$/.test(a.sha256))throw Error('Approved artwork SHA-256 missing or invalid: '+a.destination);
  return {expectedHash:a.sha256,expectedSource:'approved_manifest_sha256'};
 }
 const expected=readGit(a.source);
 if(!Buffer.isBuffer(expected))throw Error('Expected original Git bytes: '+a.destination);
 const expectedHash=hash(expected);
 if(a.sha256!==undefined&&a.sha256!==expectedHash)throw Error('Approved source checksum mismatch: '+a.destination);
 return {expectedHash,expectedSource:'signed_source_git_blob'};
}
function compareAsset(a,actual,status,type,readGit){
 const {expectedHash,expectedSource}=expectedAsset(a,readGit);
 const actualHash=hash(actual),ok=status>=200&&status<300;
  const text=actual.toString('utf8');
  let semantic=null;
  if(a.destination==='/claim.html')semantic=text.includes('id="claim-code"')&&text.includes('id="copy-claim"')&&text.includes('/js/listing-claim.mjs')&&text.includes(ANDROID)&&/id6827037733/.test(text);
  if(a.destination==='/js/listing-claim.mjs')semantic=text.includes('location.hash')&&text.includes('navigator.clipboard')&&text.includes('22');
  if(a.destination==='/a.html')semantic=text.includes(ANDROID)&&text.includes('http-equiv="refresh"');
  if(a.destination==='/i.html')semantic=text.includes(IOS)&&text.includes('http-equiv="refresh"');
  if(a.destination.endsWith('.png'))semantic=actual.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
 return {path:a.destination,http:status,contentType:type,expectedSource,expectedSha256:expectedHash,actualSha256:actualHash,exact:ok&&actualHash===expectedHash,semantic:ok&&semantic===true};
}
async function run(){
 const rows=[];
 for(const a of manifest.files){
  const res=await fetch('https://teyza.co.za'+a.destination,{cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(30000)});
  const actual=Buffer.from(await res.arrayBuffer()),type=res.headers.get('content-type')||'';
  rows.push(compareAsset(a,actual,res.status,type));
 }
 const ready=rows.length===5&&rows.every(r=>r.exact&&r.semantic);
 console.log(JSON.stringify({sourceCommit,assets:rows,staticLinksVerified:ready,liveInvitationRedeemed:false,compatiblePublicClientVerified:false,productionWrites:0,messagesSent:0,paymentsInitiated:0,note:'Static link verification is not proof that an issued invitation can be redeemed. Test a genuinely eligible invitation in an isolated environment before opening commercial gates.'},null,2));
 if(!ready)process.exitCode=2;
}
module.exports={expectedAsset,compareAsset};
if(require.main===module)run().catch(e=>{console.error('Listing link check stopped: '+e.message);process.exitCode=1;});
