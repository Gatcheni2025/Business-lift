const $=id=>document.getElementById(id),msg=s=>$('status').textContent=s;
const {product,price}=document.querySelector('.checkout').dataset;
const form=$('delivery'), key='teyza-web174',rand=n=>'R'+(n/100).toFixed(2);
let user=null,quote=null,pending=null,busy=false,requestId=null,until;
function reset(){
 clearTimeout(until);quote=null;requestId=null;$('bill').hidden=true;$('agree').checked=false;$('pay').disabled=true;
}
function lock(flag){
 busy=flag;for(const id of ['fields','logout','verify','retry','google','apple'])$(id).disabled=flag;
 $('pay').disabled=flag||!quote||!$('agree').checked;
}
async function run(fn){
 if(busy)return;lock(true);
 try{await fn()}catch(e){msg(e instanceof Error&&e.name==='ShopError'?e.message:'Unable to confirm the result. Check your connection and payment status before trying again.')}finally{lock(false)}
}
function fail(message){throw Object.assign(new Error(message),{name:'ShopError'})}
async function call(action,data){
 const uid=user.uid,token=await user.getIdToken();
 const response=await fetch('/api/commerce/v1/supplier-checkout',{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(40000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,data})});
 if(user?.uid!==uid)fail('Sign in again.');
 if(!response.ok)fail(({400:'Check your address and mobile number.',401:'Sign in again to continue.',409:'Stock, prices or delivery changed. Calculate delivery again.',423:'A previous payment needs confirmation. Do not pay again. Contact support.',429:'Please wait before checking again.'})[response.status]||'Checkout is temporarily unavailable. Check any previous payment before retrying.');
 const j=await response.json();if(j.ok!==true)fail('Could not confirm checkout.');return j;
}
form.oninput=()=>{reset();msg('Calculate delivery to review your total.')};
form.onsubmit=event=>{
 event.preventDefault();if(!user||pending||!product||!$('consent').checked)return;const inputs=new FormData(form);
 run(async()=>{
 reset();let address=Object.fromEntries([...inputs].map(([k,v])=>[k,v.trim()]));
 const quantity=Number(address.quantity);delete address.quantity;address.country='ZA';
 address.phone=address.phone.replace(/[ ()-]/g,'').replace(/^0/,'+27').replace(/^27/,'+27');
 if(!/^\+27[1-9]\d{8}$/.test(address.phone))fail('Enter a valid South African mobile number.');
 msg('Checking stock and calculating delivery…');
 const {quote:q}=await call('quote',{items:[{productId:product,quantity}],address,supplierDataConsent:true});
 const line=q?.items?.[0],remaining=Date.parse(q?.expiresAt)-Date.now()-12000;
 if(q?.quoteSchema!==173||q.currency!=='ZAR'||q.payable!==true||q.items?.length!==1||line.productId!==product||line.quantity!==quantity||!Number.isSafeInteger(q.shippingCents)||q.shippingCents<0||line.approvedUnitCents!==Number(price)||q.subtotalCents!==Number(price)*quantity||q.totalCents!==q.subtotalCents+q.shippingCents||!(remaining>0))fail('Please refresh the product page and check the latest price and delivery.');
 quote={quoteId:q.quoteId,address,amount:q.totalCents};requestId=crypto.randomUUID();
 $('ship').textContent=quantity+' × '+rand(Number(price))+' · '+q.deliveryService+' '+rand(q.shippingCents)+' · Estimated arrival '+q.estimatedArrivalFrom+' to '+q.estimatedArrivalTo;
 $('total').textContent='Total '+rand(q.totalCents);$('bill').hidden=false;msg('Review the total before paying.');$('bill').scrollIntoView({block:'center'});
 until=setTimeout(()=>{if(!busy&&!pending){reset();msg('Quote expired. Calculate delivery again.')}},remaining);
 });
};
$('agree').onchange=()=>lock(busy);
function remember(p){sessionStorage.setItem(key,JSON.stringify(p));pending=p;form.hidden=true;reset();$('verify').hidden=false}
$('pay').onclick=()=>run(async()=>{
 if(!user||!quote||pending||!$('agree').checked||!$('consent').checked)return;
 msg('Checking your order before opening Paystack…');
 const {quoteId,address,amount}=quote;
 sessionStorage.setItem('teyza-check','1');sessionStorage.removeItem('teyza-check');
 const {payment:p}=await call('checkout173',{quoteId,address,requestId});
 if(!/^teyza-supplier-[0-9a-f-]{36}$/.test(p?.reference)||p.currency!=='ZAR'||p.amountCents!==amount)fail('Payment could not be confirmed. Contact support before retrying.');
 remember({reference:p.reference,uid:user.uid,amount,product});
 if(p.state!=='checkout_open'||!/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]+$/.test(p.checkoutUrl))return verify(false);
 location.assign(p.checkoutUrl);
});
async function verify(retry){
 if(!pending||pending.uid!==user?.uid)return;
 $('retry').hidden=true;msg('Confirming payment with Paystack…');
 const {payment:p}=await call('verify',{reference:pending.reference});
 if(p.reference!==pending.reference||p.currency!=='ZAR'||p.amountCents!==pending.amount)fail('Payment details do not match. Contact support.');
 if(['paid','paid_review','refunded'].includes(p.state)){
  msg((p.state==='refunded'?'Payment refunded.':p.state==='paid_review'?'Payment received. Your order needs review.':'Payment received. Teyza will arrange fulfilment.')+' Order '+p.orderId);
  sessionStorage.removeItem(key);$('verify').hidden=true;return;
 }
 if(['abandoned','failed'].includes(p.state)){
  msg('Payment was not completed. Review delivery and the total before trying again.');
  if(retry){const id=pending.product;sessionStorage.removeItem(key);pending=null;location.replace('/products/order/'+id+'/');return}
  $('retry').hidden=false;return;
 }
 msg('Payment is awaiting confirmation. Do not pay again. Check status shortly.');
}
$('verify').onclick=()=>run(()=>verify(false));$('retry').onclick=()=>run(()=>verify(true));
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
async function init(){
 const [app,sdk]=await Promise.all([import('https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js'),import('https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js')]);
 const auth=sdk.initializeAuth(app.initializeApp(/*PUBLIC_CONFIG*/{},"teyza-store"),{persistence:sdk.browserSessionPersistence,popupRedirectResolver:sdk.browserPopupRedirectResolver});
 for(let id of ['google','apple'])$(id).onclick=()=>run(async()=>{try{await sdk.signInWithPopup(auth,id==='google'?new sdk.GoogleAuthProvider():new sdk.OAuthProvider('apple.com'))}catch{fail('Sign-in did not finish. Allow pop-ups and try again.')}});
 $('logout').onclick=async()=>{await sdk.signOut(auth);location.reload()};
 sdk.onAuthStateChanged(auth,async u=>{
  user=u;reset();form.hidden=true;$('login').hidden=!!u;$('logout').hidden=!u;lock(false);
  if(!u){msg('Use your Teyza sign-in to continue on this website.');return}
  $('identity').textContent=u.email||'Signed in';
  const saved=JSON.parse(sessionStorage.getItem(key)||'null');
  if(saved&&saved.uid===u.uid&&(!product||saved.product===product)&&/^[0-9a-f]{64}$/.test(saved.product)&&/^teyza-supplier-[a-f0-9-]{36}$/.test(saved.reference)){
   remember(saved);await run(()=>verify(false));return
  }
  if(!product){msg('No payment found in this tab. If you paid, contact support before trying again.');return}
  if(!u.emailVerified){msg('Please sign in with a verified email address.');return}
  form.hidden=false;form.elements.recipient.value=u.displayName||'';msg('Enter your delivery address.');
 });
}
init().catch(()=>msg('Sign-in unavailable. Reload this page or contact Teyza support.'));
