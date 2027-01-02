'use strict';
// systemd timer entry. Sends queued Zoho mail and queues pickup, return and overdue reminders.
const {createLenderStore}=require('./lender-vps-store');
const {createLenderMailWorker}=require('./lender-mail-worker');
let marketModule=null;
try{marketModule=require('./lender-market');}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
const {zohoSender}=require('./business-communication-providers');
async function runJobs({db,sendMail,clock=Date.now}){
  const mail=createLenderMailWorker({db,send:sendMail,clock});
  const queued=await db.collection('teyzaLenderOutboundEmail').where('status','==','queued').limit(40).get();
  for(const snap of queued.docs)await mail.process(snap.id);
  let reminders=0;
  if(marketModule){
    const market=marketModule.createLenderMarket({db,clock,getSecret:()=>''});
    reminders=(await market.execute({uid:'vps-lender-job',vpsJob:true},'lender_reminders_run',{})).queued;
  }
  return {mailed:queued.docs.length,reminders};
}
async function main(){
  const {Pool}=require('pg');
  const pool=new Pool({connectionString:process.env.TEYZA_LENDER_DATABASE_URL||'postgresql://teyza_lender_api@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:2});
  const config=JSON.parse(process.env.TEYZA_BUSINESS_MAIL_ZOHO||'{}');
  const result=await runJobs({db:createLenderStore(pool),sendMail:zohoSender(config)});
  process.stdout.write(JSON.stringify(result)+'\n');
  await pool.end();
}
if(require.main===module)main().catch(()=>{process.stderr.write('Lender VPS jobs failed.\n');process.exitCode=1;});
module.exports={runJobs};
