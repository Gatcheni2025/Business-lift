'use strict';
// All provider operations are GET against the fixed Paystack API origin.
// Only allowlisted subscription fields and aggregate receipts enter PostgreSQL.
const fs=require('node:fs'),path=require('node:path');
const money=v=>Number.isSafeInteger(v)&&v>=0;
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const code=v=>typeof v==='string'&&/^SUB_[A-Za-z0-9_-]{4,128}$/.test(v);
const fail=()=>Error('Paystack reporting contract not accepted');
async function getReport({secret,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(typeof secret!=='string'||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw fail();
 async function pageList(route,params,project){
  let total=null,count=0,out=[],seen=new Set();
  for(let page=1;page<=200;page++){
   const url=new URL('/'+route,'https://api.paystack.co');
   for(const [k,v] of Object.entries({...params,perPage:50,page}))url.searchParams.set(k,String(v));
   const r=await fetchImpl(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+secret,Accept:'application/json'}});
   if(!r.ok)throw fail();
   const reader=r.body?.getReader();if(!reader)throw fail();let n=0;const chunks=[];
   let x;try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>4000000){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}x=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
   finally{reader.releaseLock();for(const c of chunks)c.fill(0);}
   const m=x?.meta;
   if(x?.status!==true||!Array.isArray(x.data)||x.data.length>50||!money(m?.total)||m.total>10000||Number(m.page)!==page||!money(m.pageCount)||m.pageCount>200||(total!==null&&m.total!==total))throw fail();
   total=m.total;
   for(const raw of x.data){
    const p=project(raw);if(seen.has(p.key))throw fail();seen.add(p.key);count++;if(p.row)out.push(p.row);
   }
   if(page>=m.pageCount){if(count!==total)throw fail();return out;}
   if(x.data.length===0)throw fail();
  }throw fail();
 }
 const subscriptions=await pageList('subscription',{},s=>{
  if(s?.domain!=='live'||!code(s.subscription_code)||!email(s.customer?.email)||!money(s.amount)||typeof s.status!=='string'||typeof s.plan?.currency!=='string'||typeof s.plan?.interval!=='string'||typeof s.plan?.name!=='string')throw fail();
  return {key:s.subscription_code,row:{code:s.subscription_code,email:s.customer.email.toLowerCase(),status:s.status.slice(0,40),amount:s.amount,currency:s.plan.currency.slice(0,8),interval:s.plan.interval.slice(0,40),plan:s.plan.name.slice(0,120),nextPaymentAt:date(s.next_payment_date)?s.next_payment_date:null}};
 });
 if(subscriptions.length>5000)throw fail();
 // Freeze query upper bound; do not count failed, reversed or pending rows
 // or R10 verification amounts. These are gross currently successful
 // receipts, NOT net profit, net settlement or a complete refund ledger.
 const end=new Date(clock()).toISOString();
 const tx=await pageList('transaction',{status:'success',to:end},t=>{
  if(t?.domain!=='live'||typeof t.reference!=='string'||!t.reference||t.status!=='success'||!money(t.amount)||typeof t.currency!=='string'||!date(t.paid_at))throw fail();
  if(t.currency!=='ZAR')return {key:t.reference};
  return {key:t.reference,row:{amount:t.amount,paidAt:t.paid_at,fees:money(t.fees)?t.fees:null,verification:t.amount===1000||t.reference.startsWith('TZV-')}};
 });
 const month=new Date(clock()+7200000).toISOString().slice(0,7);
 const receipts={allTimeGrossCents:0,monthGrossCents:0,r99GrossCents:0,monthR99GrossCents:0,knownFeesCents:0,unknownFeeCount:0,excludedVerificationCents:0,successfulCount:0,month};
 for(const t of tx){
  if(t.verification){receipts.excludedVerificationCents+=t.amount;continue;}
  const thisMonth=new Date(Date.parse(t.paidAt)+7200000).toISOString().slice(0,7)===month;
  receipts.successfulCount++;receipts.allTimeGrossCents+=t.amount;if(thisMonth)receipts.monthGrossCents+=t.amount;
  if(t.amount===9900){receipts.r99GrossCents+=t.amount;if(thisMonth)receipts.monthR99GrossCents+=t.amount;}
  if(t.fees===null)receipts.unknownFeeCount++;else receipts.knownFeesCents+=t.fees;
 }
 if(Object.entries(receipts).some(([k,v])=>k!=='month'&&!money(v)))throw fail();
 return {schema:1,currency:'ZAR',subscriptions,receipts};
}
async function main(){
 let db,key;
 try{
  const folder=process.env.CREDENTIALS_DIRECTORY;
  if(!folder||!path.isAbsolute(folder))throw fail();
  key=fs.readFileSync(path.join(folder,'paystack-secret'));
  const {Pool}=require('pg');
  db=new Pool({connectionString:'postgresql://teyza_finance_sync@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:1,connectionTimeoutMillis:4000,statement_timeout:15000});
  const role=(await db.query('SELECT current_user AS role')).rows[0]?.role;if(role!=='teyza_finance_sync')throw fail();
  const p=await getReport({secret:key.toString('utf8').trim()});
  if((await db.query('SELECT teyza_registration.finance_snapshot_store($1::jsonb) AS ok',[JSON.stringify(p)])).rows[0]?.ok!==true)throw fail();
  console.log('PAYSTACK READ-ONLY FINANCE SYNC: COMPLETE; SUBSCRIPTIONS='+p.subscriptions.length+'; SUCCESSFUL NON-VERIFICATION ZAR PAYMENTS='+p.receipts.successfulCount);
 }catch{console.error('Paystack finance sync stopped; previous verified snapshot retained');process.exitCode=1;}
 finally{key?.fill(0);if(db)await db.end();}
}
if(require.main===module)void main();
module.exports={getReport};
