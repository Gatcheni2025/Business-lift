'use strict';
function invitationRoutes(search,agent){
 const params=new URLSearchParams(search),codes=params.getAll('code');
 if(codes.length!==1||!(/^[a-f0-9]{32}$/).test(codes[0])||[...params.keys()].length!==1)return null;
 const code=codes[0];
 const play=new URL('https://play.google.com/store/apps/details');
 play.searchParams.set('id','com.asiyedriver.asiye');
 play.searchParams.set('referrer','teyza_invite='+code);
 const app='teyza://open/referral?code='+code;
 if(/Android/i.test(agent))return {code,open:'intent://open/referral?code='+code+
  '#Intent;scheme=teyza;package=com.asiyedriver.asiye;S.browser_fallback_url='+encodeURIComponent(play.href)+';end',download:play.href};
 if(/iPhone|iPad|iPod/i.test(agent))return {code,open:app,download:'https://apps.apple.com/za/app/id6827037733'};
 return {code,open:app,download:'/download.html'};
}
if(typeof module!=='undefined')module.exports={invitationRoutes};
if(typeof document!=='undefined')(()=>{
 const msg=document.getElementById('message'),routes=invitationRoutes(location.search,navigator.userAgent);
 if(!routes){msg.textContent='Invitation link not recognised. You can still download Teyza.';return;}
 const out=document.getElementById('invite-code'),copy=document.getElementById('copy-code'),open=document.getElementById('open-app');
 out.textContent=routes.code;out.hidden=false;copy.hidden=false;
 open.href=routes.open;open.hidden=false;
 document.getElementById('download-app').href=routes.download;
 // An explicit tap is reliable in browsers that block automatic external-app redirects.
 // Android intent fallback goes to the existing Play listing with the invitation attached.
 copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(routes.code);msg.textContent='Invitation code copied. Paste it in Teyza after signing in.';}catch{msg.textContent='Select and copy the invitation code above.';}});
 if(/Android/i.test(navigator.userAgent)&&navigator.userActivation?.isActive)location.replace(routes.open);
})();
