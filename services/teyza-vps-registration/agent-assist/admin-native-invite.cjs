'use strict';
const {createNativeAgentInvites,createPgNativeAgentRepository}=require('./native-agent-auth.cjs');
const fail=status=>Object.assign(Error('Agent invitation unavailable.'),{status});
// Existing gateway must resolve the active staff session and require an
// administrator before calling this adapter. SQL independently rechecks the
// session digest. Caller cannot supply a recipient, message or setup URL.
function createAdminNativeInvite({db,deliver,ready=()=>false}={}){
 if(!db||typeof db.query!=='function'||typeof deliver!=='function'||typeof ready!=='function')throw Error('Private staff mail binding required');
 const invite=createNativeAgentInvites({repository:createPgNativeAgentRepository(db),deliver,ready});
 return async (id,token,input)=>{
  if(id?.role!=='admin'||id?.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403);
  if(!input||Array.isArray(input)||Object.keys(input).length!==1||!Object.hasOwn(input,'id')||typeof input.id!=='string')throw fail(400);
  const r=await invite({staffToken:token,id:input.id});
  if(r.status===201&&r.result?.schema===1&&r.result.state==='invited')return r.result;
  throw fail([400,403,409,429].includes(r.status)?r.status:503);
 };
}
module.exports={createAdminNativeInvite};
