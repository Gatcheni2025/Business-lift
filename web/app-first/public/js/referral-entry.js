'use strict';
const APK='https://teyza.co.za/app/teyza.apk';
function invitationRoutes(search,agent){
 const params=new URLSearchParams(search),codes=params.getAll('code');
 if(codes.length!==1||!(/^[a-f0-9]{32}$/).test(codes[0])||[...params.keys()].length!==1)return null;
 const code=codes[0],app='teyza://open/referral?code='+code;
 if(/Android/i.test(agent))return {code,open:'intent://open/referral?code='+code+
  '#Intent;scheme=teyza;package=com.asiyedriver.asiye;S.browser_fallback_url='+encodeURIComponent(APK)+';end',download:APK,android:true};
 if(/iPhone|iPad|iPod/i.test(agent))return {code,open:app,download:'https://apps.apple.com/za/app/id6827037733',android:false};
 return {code,open:app,download:APK,android:false};
}
// Verified Android App Links open the installed app before this page runs.
// In a browser fallback, attempt the Android intent and provide the APK directly.
// Do not download a second file after an app successfully opens. A browser
// blocking external-app redirects still offers an explicit Continue button.
function activateAndroid(routes,{navigate,delay,cancel,listen,hidden}){
 let timer=null,finished=false;
 function stop(){finished=true;if(timer!==null){cancel(timer);timer=null;}}
 listen('pagehide',stop);
 listen('visibilitychange',()=>{if(hidden())stop();});
 timer=delay(()=>{if(!finished&&!hidden()){stop();navigate(routes.download);}},2200);
 try{navigate(routes.open.replace(/;S\.browser_fallback_url=[^;]+;end$/,';end'));}catch{/* The verified APK fallback remains available. */}
 return stop;
}
if(typeof module!=='undefined')module.exports={invitationRoutes,activateAndroid,APK};
if(typeof document!=='undefined')(()=>{
 const msg=document.getElementById('message'),routes=invitationRoutes(location.search,navigator.userAgent);
 if(!routes){msg.textContent='Invitation link not recognised. You can still download Teyza for your device.';return;}
 const out=document.getElementById('invite-code'),copy=document.getElementById('copy-code'),open=document.getElementById('open-app'),download=document.getElementById('download-app');
 out.textContent=routes.code;out.hidden=false;copy.hidden=false;
 open.href=routes.open;open.hidden=false;
 download.href=routes.download;download.textContent=routes.download===APK?'Download signed Android APK':'Open App Store';
 if(routes.android)msg.textContent='Opening Teyza or downloading the Android APK. After installing, reopen this invitation and sign in.';
 copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(routes.code);msg.textContent='Invitation code copied. Paste it in Teyza after signing in.';}catch{msg.textContent='Select and copy the invitation code above.';}});
 if(routes.android){
  let stop=()=>{};
  // One attempt per navigation. Explicit taps still work in restrictive browsers.
  // Keep the invitation in history so it can be reopened after sideloading.
  stop=activateAndroid(routes,{navigate:(url)=>location.assign(url),
   delay:(f,ms)=>setTimeout(f,ms),cancel:(id)=>clearTimeout(id),
   listen:(event,fn)=>(event==='visibilitychange'?document:window).addEventListener(event,fn,{once:event==='pagehide'}),
   hidden:()=>document.hidden});
  open.addEventListener('click',stop);
  download.addEventListener('click',stop);
 }
})();
