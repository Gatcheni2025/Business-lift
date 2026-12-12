'use strict';
// Private operator tool. Run only from the isolated reviewer account with
// a secure key file and approved peer DB role. No payout or voucher API.
const fs=require('node:fs');
const {unseal}=require('./referral-gateway.cjs');
const {Pool}=require('pg');
const DB='postgresql://teyza_referral_reviewer@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
async function main(){
 const db=new Pool({connectionString:DB,max:1,connectionTimeoutMillis:4000,statement_timeout:10000});
 let key,plain;
 try{
  const [rawCmd,...args]=process.argv.slice(2);
  if(rawCmd==='continuing-list'&&!args.length){console.log(JSON.stringify((await db.query('SELECT * FROM teyza_referrals.continuing_review_queue()')).rows,null,2));return;}
  if(rawCmd==='continuing-review'&&args.length===4){const [id,decision,reference,note]=args;const r=(await db.query('SELECT teyza_referrals.continuing_review($1::uuid,$2,$3,$4) AS accepted',[id,decision,reference==='-'?null:reference,note])).rows[0];if(r?.accepted!==true)throw Error('Review not accepted');console.log('Review recorded. No payment was initiated.');return;}
  const challenge=rawCmd?.startsWith('challenge-')===true;
  const cmd=challenge?rawCmd.slice(10):rawCmd;
  const prefix=challenge?'challenge_':'';
  if(cmd==='list'&&!args.length){const r=await db.query('SELECT * FROM teyza_referrals.'+prefix+'review_queue()');console.log(JSON.stringify(r.rows,null,2));return;}
  if(cmd==='evidence'&&args.length===2){
   const [id,out]=args,dir=process.env.CREDENTIALS_DIRECTORY;
   if(!dir||!out.endsWith('.jpg'))throw Error('Private output file required');
   key=fs.readFileSync(require('node:path').join(dir,'referral-key'));if(key.length!==32)throw Error('Invalid key');
   const r=(await db.query('SELECT * FROM teyza_referrals.'+prefix+'review_image($1::uuid)',[id])).rows[0];if(!r)throw Error('Evidence unavailable');
   plain=unseal(key,challenge?r.owner_uid:r.invitee_uid,r.evidence_hash,r.sealed_image);fs.writeFileSync(out,plain,{flag:'wx',mode:0o600});
   console.log('Private evidence exported. Remove securely after review.');return;
  }
  if(cmd==='review'&&args.length===7){
   const [id,decision,listing,transaction,kind,reference,note]=args;
   const r=(await db.query('SELECT teyza_referrals.'+prefix+'review($1::uuid,$2,$3,$4,$5,$6,$7) AS accepted',[id,decision,listing==='-'?null:listing,transaction==='-'?null:transaction,kind==='-'?null:kind,reference==='-'?null:reference,note])).rows[0];
   if(r?.accepted!==true)throw Error('Review not accepted');console.log('Review recorded. No payment was initiated.');return;
  }
  if(cmd==='purge'&&!args.length){console.log((await db.query('SELECT teyza_referrals.'+prefix+'purge_reviewed_images() AS purged')).rows[0]);return;}
  throw Error('Invalid command');
 }finally{key?.fill(0);plain?.fill(0);await db.end();}
}
main().catch(()=>{process.stderr.write('Referral review command rejected.\n');process.exitCode=1;});
