// The fragment never goes to the server. No analytics, redirect or storage.
const code=location.hash.slice(1);
const field=document.getElementById('claim-code'),button=document.getElementById('copy-claim'),status=document.getElementById('claim-status');
if(/^[A-Za-z0-9_-]{22}$/.test(code)&&code.length===22){
 document.getElementById('registerClaim').hash=code;
 field.hidden=false;field.value=code;button.disabled=false;
 status.textContent='Invitation reference received. Its eligibility will be checked during business registration.';
 button.addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(code);status.textContent='Reference copied. Paste it during business registration if needed.';}
  catch(_){field.focus();field.select();status.textContent='Copy the selected reference manually, then paste it in Teyza.';}
 });
}
