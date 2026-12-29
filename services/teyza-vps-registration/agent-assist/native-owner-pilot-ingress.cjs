'use strict';
const {timingSafeEqual}=require('node:crypto');
const {isIP}=require('node:net');
const {createNativeHttp}=require('./native-http.cjs');
const allowed=new Set(['readiness','agent_setup','agent_login','agent_me','agent_logout','agent_list','create','owner_otp','owner_password_setup','owner_password_ticket','owner_password_login','owner_login_otp_start','owner_login_otp_confirm','owner_status','owner_location','owner_logout','owner_trial_begin','owner_trial_cancel','owner_trial_submit','owner_review_context','owner_review_submit','owner_free_final_submit']);
const prefix='/api/registration/v1/agent-native/';
function createOwnerPilotIngress({handle,ingressSecret}={}){
 if(typeof handle!=='function'||typeof ingressSecret!=='string'||!/^[a-f0-9]{64}$/.test(ingressSecret))throw Error('Dedicated ingress secret required');
 const expected=Buffer.from(ingressSecret,'hex');
 return createNativeHttp({handle,requestSource:async req=>{
  if(req.socket?.remoteAddress!=='127.0.0.1'||!req.url?.startsWith(prefix)||!allowed.has(req.url.slice(prefix.length)))return null;
  const key=req.headers['x-teyza-agent-ingress'],source=req.headers['x-teyza-agent-source'];
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!timingSafeEqual(Buffer.from(key,'hex'),expected)||typeof source!=='string'||!isIP(source))return null;
  return 'public-pilot:'+source;
 }});
}
module.exports={createOwnerPilotIngress};
