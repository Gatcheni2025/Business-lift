'use strict';
const {randomUUID,createHmac}=require('node:crypto');
const S='teyza_agent_assist.';
const err=(status,message)=>Object.assign(Error(message),{status});
function createPgRepository(pool,secret){
 if(!pool?.connect||typeof secret!=='string'||secret.length<32)throw Error('Private pool and rate-limit secret required.');
 async function tx(fn){
  const c=await pool.connect();
  try{await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='5s'");await c.query("SET LOCAL lock_timeout='2s'");const v=await fn(c);await c.query('COMMIT');return v;}
  catch(e){try{await c.query('ROLLBACK');}catch{}throw e;}finally{c.release();}
 }
 const query=(q,p)=>tx(c=>c.query(q,p));
 const locked=(c,key)=>c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
 return {
  async createAgent(a){
   await query('INSERT INTO '+S+'agent_profiles(id,name,email,phone_hash,last4,province,area,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[a.id,a.name,a.email,a.phoneHash,a.last4,a.province,a.area,a.createdBy]);
  },
  async listAgents(){
   return (await query('SELECT id,name,email,last4,province,area,state,created_at FROM '+S+'agent_profiles ORDER BY created_at DESC LIMIT 500')).rows;
  },
  async listAgent(uid){
   return (await query("SELECT id,last4,details->>'name' AS name,CASE WHEN owner_uid IS NOT NULL THEN 'owner_verified' WHEN expires_at<=clock_timestamp() THEN 'expired' WHEN challenge_id IS NOT NULL THEN 'invited' ELSE 'delivery_unconfirmed' END AS state,created_at FROM "+S+'cases WHERE agent_uid=$1 ORDER BY created_at DESC LIMIT 100',[uid])).rows;
  },
  async create(a){
   await tx(async c=>{
    // A single short lock serializes admission across agent/phone/global budgets.
    // Pending and undelivered invitations count toward quotas too.
    await locked(c,'teyza-agent-invite-v1');
    const agent=(await c.query('SELECT state,phone_hash FROM '+S+'agent_profiles WHERE auth_uid=$1 FOR UPDATE',[a.agentUid])).rows[0];
    if(agent?.state!=='approved'||agent.phone_hash===a.phoneHash)throw err(403,'Agent not authorised.');
    const {rows:[n]}=await c.query("SELECT count(*) FILTER(WHERE agent_uid=$1) AS agent,count(*) FILTER(WHERE phone_hash=$2) AS phone,count(*) AS total FROM "+S+"cases WHERE created_at>clock_timestamp()-interval '1 hour'",[a.agentUid,a.phoneHash]);
    if(Number(n.agent)>=20||Number(n.phone)>=3||Number(n.total)>=300)throw err(429,'Invitation limit reached. Try again later.');
    await c.query('INSERT INTO '+S+'cases(id,agent_uid,phone_hash,last4,token_hash,details,expires_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,to_timestamp($7/1000.0))',[a.id,a.agentUid,a.phoneHash,a.last4,a.tokenHash,JSON.stringify(a.details),a.expiresAt]);
   });
  },
  async recordOtpSent({id,challengeId}){
   if(typeof challengeId!=='string'||challengeId.length>128)throw Error('Invalid challenge reference.');
   const r=await query('UPDATE '+S+'cases SET challenge_id=$2 WHERE id=$1 AND challenge_id IS NULL AND owner_uid IS NULL AND expires_at>clock_timestamp()',[id,challengeId]);
   if(r.rowCount!==1)throw Error('Invitation no longer available.');
  },
  async reserveOtpAttempt({tokenHash}){
   const r=await query("UPDATE "+S+"cases SET attempts=attempts+1,claim_id=$2,claimed_at=clock_timestamp() WHERE token_hash=$1 AND owner_uid IS NULL AND expires_at>clock_timestamp() AND challenge_id IS NOT NULL AND attempts<5 AND (claimed_at IS NULL OR claimed_at<clock_timestamp()-interval '45 seconds') RETURNING id,agent_uid AS \"agentUid\",phone_hash AS \"phoneHash\",challenge_id AS \"challengeId\",claim_id AS \"claimId\",details",[tokenHash,randomUUID()]);
   return r.rows[0]??null;
  },
  async releaseOtpAttempt({caseId,claimId}){
   await query('UPDATE '+S+'cases SET claim_id=NULL,claimed_at=NULL WHERE id=$1 AND claim_id=$2 AND owner_uid IS NULL',[caseId,claimId]);
  },
  async finishOtpClaim({caseId,claimId,ownerUid}){
   const r=await query('UPDATE '+S+'cases SET owner_uid=$3 WHERE id=$1 AND claim_id=$2 AND owner_uid IS NULL AND expires_at>clock_timestamp() AND agent_uid<>$3',[caseId,claimId,ownerUid]);
   return r.rowCount===1;
  },
  async insertInitial({uid,otpProofId,phoneHash,stored}){
   return tx(async c=>{
    const r=await c.query("SELECT b.uid FROM "+S+"owner_bindings b JOIN "+S+"owner_otp_proofs p ON p.uid=b.uid WHERE p.id=$1 AND b.uid=$2 AND b.phone_hash=$3 AND b.state='verified_phone' AND p.purpose='initial_password' AND p.consumed_at IS NULL AND p.expires_at>clock_timestamp() FOR UPDATE OF b,p",[otpProofId,uid,phoneHash]);
    if(r.rowCount!==1)return false;
    const added=await c.query('INSERT INTO '+S+'owner_credentials(uid,phone_hash,algorithm,salt,hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[uid,phoneHash,stored.algorithm,stored.salt,stored.hash]);
    if(added.rowCount!==1)return false;
    await c.query('UPDATE '+S+'owner_otp_proofs SET consumed_at=clock_timestamp() WHERE id=$1',[otpProofId]);return true;
   });
  },
  async reserveLoginAttempt({phoneHash,requestKey}){
   if(typeof requestKey!=='string'||!requestKey||requestKey.length>512)return false;
   const source=createHmac('sha256',secret).update(requestKey).digest('hex');
   return tx(async c=>{
    await locked(c,'teyza-agent-login-v1');
    const {rows:[n]}=await c.query("SELECT count(*) FILTER(WHERE phone_hash=$1) AS phone,count(*) FILTER(WHERE source_hash=$2) AS source,count(*) AS total FROM "+S+"login_attempts WHERE created_at>clock_timestamp()-interval '10 minutes'",[phoneHash,source]);
    if(Number(n.phone)>=5||Number(n.source)>=20||Number(n.total)>=300)return false;
    await c.query('INSERT INTO '+S+'login_attempts(phone_hash,source_hash) VALUES($1,$2)',[phoneHash,source]);return true;
   });
  },
  async findByPhoneHash(hash){
   const r=await query("SELECT c.uid,c.version,jsonb_build_object('algorithm',c.algorithm,'salt',c.salt,'hash',c.hash) AS stored FROM "+S+"owner_credentials c JOIN "+S+"owner_bindings b USING(uid) WHERE c.phone_hash=$1 AND b.state='verified_phone'",[hash]);return r.rows[0]??null;
  }
 };
}
module.exports={createPgRepository};
