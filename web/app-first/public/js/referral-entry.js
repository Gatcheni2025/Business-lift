'use strict';
(() => {
 const params=new URLSearchParams(location.search), codes=params.getAll('code');
 if(codes.length!==1||!(/^[a-f0-9]{32}$/).test(codes[0])||[...params.keys()].length!==1){document.getElementById('message').textContent='Invitation link not recognised. You can still download Teyza.';return;}
 const code=codes[0],out=document.getElementById('invite-code'),copy=document.getElementById('copy-code'),open=document.getElementById('open-app');
 out.textContent=code;out.hidden=false;copy.hidden=false;open.href='teyza://open/referral?code='+code;open.hidden=false;
 copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(code);document.getElementById('message').textContent='Invitation code copied. Paste it in Teyza after signing in.';}catch{document.getElementById('message').textContent='Select and copy the invitation code above.';}});
})();