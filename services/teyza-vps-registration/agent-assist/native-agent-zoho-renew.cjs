'use strict';
const fs=require('node:fs');
const allowedHosts=new Set(['accounts.zoho.com','accounts.zoho.eu','accounts.zoho.in','accounts.zoho.com.au','accounts.zoho.jp','accounts.zoho.ca','accounts.zoho.sa','accounts.zoho.com.cn','accounts.zoho.uk']);
const known=new Set(['invalid_code','invalid_client','invalid_client_secret','invalid_grant','invalid_scope','invalid_request','access_denied','rate_limit_exceeded','too_many_requests','temporarily_unavailable','server_error','invalid_token']);
function fail(code){throw Object.assign(Error('Zoho authorization failed'),{safeCode:code});}
async function renewZohoAuthorization({provider,config,code,fetcher=fetch}){
 if(typeof provider!=='function'||!config||typeof code!=='string'||code.length<8||code.length>4096||/\s/.test(code))fail('INVALID_INPUT');
 let refresh='',host=null;
 const checkedFetch=async(url,opts,exchange)=>{
  const u=new URL(url);
  if(u.protocol!=='https:'||!allowedHosts.has(u.hostname)||u.port||u.username||u.password||u.search||u.hash||u.pathname!=='/oauth/v2/token'||opts?.method!=='POST')fail('UNEXPECTED_ENDPOINT');
  if(host&&host!==u.hostname)fail('REGION_CHANGED');
  host=u.hostname;
  const body=new URLSearchParams(opts.body);
  if(body.get('grant_type')!=='refresh_token'||body.get('client_id')!==config.clientId||body.get('client_secret')!==config.clientSecret)fail('UNEXPECTED_PROVIDER_CONTRACT');
  if(exchange){body.delete('refresh_token');body.set('grant_type','authorization_code');body.set('code',code);}
  let response;try{response=await fetcher(u.href,{...opts,redirect:'error',body});}catch{fail('TRANSPORT_FAILED');}
  const raw=await response.clone().text();if(raw.length>65536)fail('INVALID_RESPONSE');
  let json;try{json=JSON.parse(raw);}catch{fail('INVALID_RESPONSE');}
  if(!response.ok||typeof json.access_token!=='string'||!json.access_token){
   fail(known.has(json.error)?json.error:'PROVIDER_REJECTED');
  }
  if(exchange){
   if(typeof json.refresh_token!=='string'||json.refresh_token.length<8||json.refresh_token.length>4096||json.refresh_token===config.refreshToken)fail('NEW_REFRESH_TOKEN_MISSING');
   refresh=json.refresh_token;
  }
  return response;
 };
 try{await provider(config,null,(u,o)=>checkedFetch(u,o,true)).check();}catch(e){fail(e.safeCode||'EXCHANGE_FAILED');}
 if(!refresh)fail('NEW_REFRESH_TOKEN_MISSING');
 const next={...config,refreshToken:refresh};
 try{await provider(next,null,(u,o)=>checkedFetch(u,o,false)).check();}catch(e){fail(e.safeCode||'REFRESH_VERIFICATION_FAILED');}
 return next;
}
module.exports={renewZohoAuthorization};
if(require.main===module)(async()=>{
 try{
  const {config,code}=JSON.parse(fs.readFileSync(0,'utf8'));
  const p=require(process.argv[2]);p.validate(config);
  const next=await renewZohoAuthorization({provider:p.provider,config,code});
  p.validate(next);
  // stdout is a private pipe consumed by the root installer, never a terminal.
  process.stdout.write(JSON.stringify(next));
 }catch(e){
  const safe=String(e.safeCode||'AUTHORIZATION_FAILED');
  process.stderr.write(/^[A-Za-z0-9_]{1,64}$/.test(safe)?safe:'AUTHORIZATION_FAILED');process.exitCode=1;
 }
})();
