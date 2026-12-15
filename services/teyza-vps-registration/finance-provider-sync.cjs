'use strict';
// All provider operations are GET against the fixed Paystack API origin.
// Only allowlisted subscription fields and aggregate receipts enter PostgreSQL.
const fs=require('node:fs'),path=require('node:path');
const money=v=>Number.isSafeInteger(v)&&v>=0;
const email=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const code=v=>typeof v==='string'&&/^SUB_[A-Za-z0-9_-]{4,128}$/.test(v);
class FinanceReadError extends Error{
 constructor(stage,reason){super('Paystack reporting contract not accepted');this.stage=stage;this.reason=reason;}
}
const fail=(stage='report',reason='contract')=>new FinanceReadError(stage,reason);
async function getReport({secret,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(typeof secret!=='string'||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw fail();
 async function pageList(route,params,project){
  let total=null,count=0,out=[],seen=new Set(),cursors=new Set(),next=null,mode=null;
  for(let page=1;page<=200;page++){
   const url=new URL('/'+route,'https://api.paystack.co');
   // Subscription uses offset pagination. Transactions explicitly request
   // cursor mode, while accepting a consistent offset response if returned.
   const paging=route==='transaction'&&mode!=='offset'?{use_cursor:true,...(next?{next}:{})}:{page};
   for(const [k,v] of Object.entries({...params,perPage:50,...paging}))url.searchParams.set(k,String(v));
   let r;try{r=await fetchImpl(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+secret,Accept:'application/json'}});}
   catch{throw fail(route,'network');}
   if(!r.ok)throw fail(route,'http_'+(Number.isInteger(r.status)&&r.status>=100&&r.status<=599?r.status:'unknown'));
   const reader=r.body?.getReader();if(!reader)throw fail(route,'body');let n=0;const chunks=[];
   let x;try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>4000000){await reader.cancel();throw fail(route,'body_limit');}chunks.push(Buffer.from(value));}x=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
   catch(e){if(e instanceof FinanceReadError)throw e;throw fail(route,'body_read');}
   finally{reader.releaseLock();for(const c of chunks)c.fill(0);}
   const m=x?.meta;
   if(x?.status!==true||!Array.isArray(x.data)||x.data.length>50||!m||typeof m!=='object'||Array.isArray(m))throw fail(route,'response_shape');
   const offset=Object.hasOwn(m,'total')||Object.hasOwn(m,'pageCount')||Object.hasOwn(m,'page');
   const cursor=Object.hasOwn(m,'next')||Object.hasOwn(m,'previous');
   const chosen=offset&&!cursor?'offset':cursor&&!offset&&route==='transaction'?'cursor':null;
   if(!chosen||(mode!==null&&chosen!==mode))throw fail(route,'pagination_shape');mode=chosen;
   if(mode==='offset'){
    if(!money(m.total)||m.total>10000||Number(m.page)!==page||!money(m.pageCount)||m.pageCount>200||(total!==null&&m.total!==total))throw fail(route,'pagination_offset');
    total=m.total;
   }else{
    if(m.next!=null&&(typeof m.next!=='string'||m.next.length<1||m.next.length>4096||!/^[\x21-\x7e]+$/.test(m.next)||cursors.has(m.next)))throw fail(route,'pagination_cursor');
   }
   for(const raw of x.data){
    let p;try{p=project(raw);}catch{throw fail(route,'record_shape');}
    if(seen.has(p.key))throw fail(route,'duplicate_record');seen.add(p.key);count++;if(p.row)out.push(p.row);
    if(count>10000)throw fail(route,'record_limit');
   }
   if(mode==='offset'){
    if(count>total)throw fail(route,'pagination_count');
    if(page>=m.pageCount){if(count!==total)throw fail(route,'pagination_count');return out;}
   }else{
    if(m.next==null)return out;
    cursors.add(m.next);next=m.next;
   }
   if(x.data.length===0)throw fail(route,'pagination_empty');
  }throw fail(route,'page_limit');
 }
 const subscriptions=await pageList('subscription',{},s=>{
  if(s?.domain!=='live'||!code(s.subscription_code)||!email(s.customer?.email)||!money(s.amount)||typeof s.status!=='string'||typeof s.plan?.currency!=='string'||typeof s.plan?.interval!=='string'||typeof s.plan?.name!=='string')throw fail();
  return {key:s.subscription_code,row:{code:s.subscription_code,email:s.customer.email.toLowerCase(),status:s.status.slice(0,40),amount:s.amount,currency:s.plan.currency.slice(0,8),interval:s.plan.interval.slice(0,40),plan:s.plan.name.slice(0,120),planCode:typeof s.plan?.plan_code==='string'&&/^PLN_[A-Za-z0-9]+$/.test(s.plan.plan_code)?s.plan.plan_code:null,nextPaymentAt:date(s.next_payment_date)?s.next_payment_date:null}};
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
 let db,key,stage='credential';
 try{
  const folder=process.env.CREDENTIALS_DIRECTORY;
  if(!folder||!path.isAbsolute(folder))throw fail();
  key=fs.readFileSync(path.join(folder,'paystack-secret'));
  stage='database_connect';
  const {Pool}=require('pg');
  db=new Pool({connectionString:'postgresql://teyza_finance_sync@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:1,connectionTimeoutMillis:4000,statement_timeout:15000});
  const role=(await db.query('SELECT current_user AS role')).rows[0]?.role;if(role!=='teyza_finance_sync')throw fail();
  stage='provider_read';
  const p=await getReport({secret:key.toString('utf8').trim()});
  stage='snapshot_store';
  if((await db.query('SELECT teyza_registration.finance_snapshot_store($1::jsonb) AS ok',[JSON.stringify(p)])).rows[0]?.ok!==true)throw fail();
  console.log('PAYSTACK READ-ONLY FINANCE SYNC: COMPLETE; SUBSCRIPTIONS='+p.subscriptions.length+'; SUCCESSFUL NON-VERIFICATION ZAR PAYMENTS='+p.receipts.successfulCount);
 }catch(e){
  // Never emit provider messages, raw records, query parameters, stack traces
  // or credentials. Only internal stage/reason codes are allowed.
  const where=e instanceof FinanceReadError?e.stage:stage;
  const why=e instanceof FinanceReadError?e.reason:(typeof e?.code==='string'&&/^[A-Z0-9_]{2,32}$/.test(e.code)?e.code:'unavailable');
  console.error('PAYSTACK_FINANCE_SYNC_FAILED stage='+where+' reason='+why+'; previous verified snapshot retained');process.exitCode=1;
 }
 finally{key?.fill(0);if(db)await db.end();}
}
if(require.main===module)void main();
module.exports={getReport};
