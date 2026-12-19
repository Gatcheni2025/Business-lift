'use strict';
const {randomBytes,createHash}=require('node:crypto');
const tokenShape=/^vps1\.[A-Za-z0-9_-]{43}$/;
const uidShape=/^[A-Za-z0-9_.:-]{1,128}$/;
const uuidShape=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const versionOK=v=>Number.isInteger(v)&&v>0;
const digest=t=>createHash('sha256').update(t).digest('hex');
const deny=()=>Object.assign(Error('Sign-in unavailable.'),{status:401});
// Server-internal only. A caller must first verify an OTP or password.
// The store atomically checks the exact proof/version and current profile.
// Independent policies recheck canonical identity, suspension and deletion.
// No Google/Firebase token, credential, SDK or network call is used.
function createNativeSessions({store,ownerEligible,agentEligible}={}){
 if(!store||!['issue','find','revoke'].every(k=>typeof store[k]==='function')||
 typeof ownerEligible!=='function'||typeof agentEligible!=='function')throw Error('Native session dependencies required');
 const eligible=async(kind,uid)=>(kind==='owner'?ownerEligible:agentEligible)(uid);
 async function issue({kind,uid,proofId=null,credentialVersion=null}){
  if(!['owner','agent'].includes(kind)||typeof uid!=='string'||!uidShape.test(uid)||
   ((proofId!==null)===(credentialVersion!==null))||
   (proofId!==null&&(kind!=='owner'||typeof proofId!=='string'||!uuidShape.test(proofId)))||
   (credentialVersion!==null&&!versionOK(credentialVersion)))throw deny();
  if(await eligible(kind,uid)!==true)throw deny();
  const token='vps1.'+randomBytes(32).toString('base64url');
  if(await store.issue({kind,uid,proofId,credentialVersion,tokenHash:digest(token)})!==true)throw deny();
  return token;
 }
 async function verify(token,expectedKind){
  if(typeof token!=='string'||!tokenShape.test(token)||!['owner','agent'].includes(expectedKind))throw deny();
  const row=await store.find(digest(token));
  if(!row||row.kind!==expectedKind||typeof row.uid!=='string'||!uidShape.test(row.uid)||
    await eligible(row.kind,row.uid)!==true)throw deny();
  return Object.freeze({uid:row.uid,kind:row.kind,proofId:row.proofId??null,
    credentialVersion:row.credentialVersion??null,authTimeMs:Number(row.authTimeMs)});
 }
 async function revoke(token){
  if(typeof token!=='string'||!tokenShape.test(token))return false;
  return store.revoke(digest(token));
 }
 return {issue,verify,revoke};
}
// Uses only parameterised SQL. Never saves a raw bearer token. Proof IDs
// are unique in the sessions table: one OTP proof can mint only one session.
function createPgNativeSessionStore(pool){
 if(!pool||typeof pool.query!=='function')throw Error('Private PostgreSQL pool required');
 const S='teyza_agent_assist.';
 return {
  async issue({kind,uid,proofId,credentialVersion,tokenHash}){
   let result;
   if(kind==='owner'&&proofId!==null){
    result=await pool.query(`INSERT INTO ${S}native_sessions(token_hash,owner_uid,proof_id,expires_at)
     SELECT $1,b.uid,p.id,clock_timestamp()+interval '8 hours'
     FROM ${S}owner_bindings b JOIN ${S}owner_otp_proofs p USING(uid)
     WHERE b.uid=$2 AND b.state='verified_phone' AND b.intake_id IS NOT NULL
     AND p.id=$3::uuid AND p.purpose IN ('initial_password','login') AND p.consumed_at IS NULL AND p.expires_at>clock_timestamp()
     ON CONFLICT DO NOTHING RETURNING token_hash`,[tokenHash,uid,proofId]);
   }else if(kind==='owner'){
    result=await pool.query(`INSERT INTO ${S}native_sessions(token_hash,owner_uid,credential_version,expires_at)
     SELECT $1,b.uid,c.version,clock_timestamp()+interval '8 hours' FROM ${S}owner_bindings b
     JOIN ${S}owner_credentials c USING(uid) WHERE b.uid=$2 AND b.state='verified_phone'
     AND b.intake_id IS NOT NULL AND c.version=$3 AND c.phone_hash=b.phone_hash
     ON CONFLICT DO NOTHING RETURNING token_hash`,[tokenHash,uid,credentialVersion]);
   }else if(kind==='agent'){
    result=await pool.query(`INSERT INTO ${S}native_sessions(token_hash,agent_uid,credential_version,expires_at)
     SELECT $1,a.auth_uid,c.version,clock_timestamp()+interval '8 hours'
     FROM ${S}agent_profiles a JOIN ${S}native_agent_credentials c ON c.uid=a.auth_uid
     WHERE a.auth_uid=$2 AND a.state='approved' AND c.version=$3 AND c.disabled_at IS NULL
     ON CONFLICT DO NOTHING RETURNING token_hash`,[tokenHash,uid,credentialVersion]);
   }else return false;
   return result.rowCount===1;
  },
  async find(hash){
   const r=await pool.query(`SELECT CASE WHEN s.owner_uid IS NOT NULL THEN 'owner' ELSE 'agent' END AS kind,
    coalesce(s.owner_uid,s.agent_uid) AS uid,s.proof_id AS "proofId",
    s.credential_version AS "credentialVersion",extract(epoch FROM s.created_at)*1000 AS "authTimeMs"
    FROM ${S}native_sessions s
    LEFT JOIN ${S}owner_bindings b ON b.uid=s.owner_uid
    LEFT JOIN ${S}owner_credentials oc ON oc.uid=b.uid
    LEFT JOIN ${S}agent_profiles a ON a.auth_uid=s.agent_uid
    LEFT JOIN ${S}native_agent_credentials ac ON ac.uid=a.auth_uid
    WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
    AND ((s.owner_uid IS NOT NULL AND b.state='verified_phone' AND b.intake_id IS NOT NULL
       AND (s.proof_id IS NOT NULL OR (oc.version=s.credential_version AND oc.phone_hash=b.phone_hash)))
      OR (s.agent_uid IS NOT NULL AND a.state='approved' AND ac.disabled_at IS NULL AND ac.version=s.credential_version))`,[hash]);
   return r.rows[0]??null;
  },
  async revoke(hash){
   const r=await pool.query(`UPDATE ${S}native_sessions SET revoked_at=clock_timestamp()
    WHERE token_hash=$1 AND revoked_at IS NULL RETURNING token_hash`,[hash]);
   return r.rowCount===1;
  }
 };
}
module.exports={createNativeSessions,createPgNativeSessionStore};
