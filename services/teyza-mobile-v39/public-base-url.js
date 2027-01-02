'use strict';
// Public HTTPS origin for Paystack callbacks and webhooks.
// Set TEYZA_PUBLIC_BASE_URL on the VPS. The checked-in example uses the
// current admin host until the owner confirms a dedicated API name.
function publicBaseUrl(env=process.env){
  const raw=String(env.TEYZA_PUBLIC_BASE_URL||'https://admin.teyza.co.za').trim().replace(/\/$/,'');
  let url;
  try{url=new URL(raw);}catch(_){throw new Error('TEYZA_PUBLIC_BASE_URL must be an https origin.');}
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)
    throw new Error('TEYZA_PUBLIC_BASE_URL must be an https origin.');
  return url.origin;
}
function publicUrl(path,env=process.env){
  return publicBaseUrl(env)+path;
}
module.exports={publicBaseUrl,publicUrl};
