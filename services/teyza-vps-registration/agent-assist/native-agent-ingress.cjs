'use strict';
const {timingSafeEqual}=require('node:crypto');
const {isIP}=require('node:net');
const {createNativeHttp}=require('./native-http.cjs');
const PREFIX='/api/registration/v1/agent-native/';
const allowed=new Set(['readiness','agent_setup','agent_login','agent_me','agent_logout']);
const unavailable=()=>({status:404,result:{schema:1,message:'Route unavailable.'}});
function createAgentIngress({handle,ingressSecret}={}){
 if(typeof handle!=='function'||typeof ingressSecret!=='string'||!(/^[a-f0-9]{64}$/.test(ingressSecret)))throw Error('Dedicated ingress secret required.');
 const expected=Buffer.from(ingressSecret,'hex');
 const requestSource=async req=>{
  // No forwarded header is trusted unless an independent local nginx
  // secret verifies. nginx must overwrite both headers, never pass them through.
  if(req.socket?.remoteAddress!=='127.0.0.1'||!req.url?.startsWith(PREFIX)||!allowed.has(req.url.slice(PREFIX.length)))return null;
  const key=req.headers['x-teyza-agent-ingress'],source=req.headers['x-teyza-agent-source'];
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!timingSafeEqual(Buffer.from(key,'hex'),expected))return null;
  if(typeof source!=='string'||!isIP(source))return null;
  return 'public-agent:'+source;
 };
 const dispatch=async request=>{
  if(!allowed.has(request?.action))return unavailable();
  const reply=await handle(request);
  // Public agent sign-in cannot imply assisted owner registration is ready,
  // even if an isolated private owner pilot is subsequently enabled.
  if(request.action==='readiness'&&reply?.status===200&&reply.result?.schema===1)return {
   status:200,result:{schema:1,native:true,agentLoginEnabled:reply.result.agentLoginEnabled===true,enabled:false,ownerLoginEnabled:false}
  };
  return reply;
 };
 return {requestSource,handle:dispatch,server:createNativeHttp({handle:dispatch,requestSource})};
}
module.exports={createAgentIngress};
