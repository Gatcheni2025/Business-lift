'use strict';
// Merchant-only queue. No provider credentials or supplier/payment API calls.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{createHmac,timingSafeEqual}=require('node:crypto'),{createRequire}=require('node:module');
const ROLE='teyza_supplier_queue_http',ROUTE='/admin/supplier-orders',PORT=18800,ORIGIN='https://admin.teyza.co.za';
const legacyRequire=createRequire('/opt/teyza-approved-location/approved-location-entry.cjs');
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const safe=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const money=n=>Number.isSafeInteger(n)?'R'+(n/100).toFixed(2):'Unavailable';
function makeQueueHandler({db,secret,clock=Date.now}){
 if(!db||typeof db.query!=='function'||typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret))throw Error('Queue dependencies invalid');
 const csrf=(u,id,e)=>createHmac('sha256',secret).update(u+'\0'+id+'\0'+e).digest('hex');
 const html=(rows,operator,requests)=>{
  const pending=requests.map(r=>{
   const a=r.delivery, expires=clock()+900000;
   const basket=r.items.map(i=>escape(i.title)+' · '+escape(i.sku)+' × '+escape(i.quantity)).join('<br>');
   return '<article><h2>Delivery quote needed</h2><p>'+basket+'</p><p>'+
    [a.line1,a.line2,a.suburb,a.city,a.province,a.postalCode,a.addressType].filter(Boolean).map(escape).join(', ')+
    '</p><form method="post" action="'+ROUTE+'"><input type="hidden" name="action" value="delivery">'+
    '<input type="hidden" name="id" value="'+escape(r.id)+'"><input type="hidden" name="expires" value="'+expires+'">'+
    '<input type="hidden" name="csrf" value="'+csrf(operator,r.id,expires)+'">'+
    '<label>Actual delivery total in rand, including VAT <input name="value" inputmode="decimal" required></label>'+
    '<button type="submit">Confirm delivery price</button></form></article>';
  }).join('');

  const cards=rows.map(r=>{
   const a=r.deliveryAddress??{},lines=r.items??[],expires=clock()+900000;
   const actions=r.state==='awaiting_supplier'?[['supplier_ordered','Record GadgetGyz order ID'],['refund_review','Flag refund review']]:r.state==='supplier_ordered'?[['shipped','Record shipment tracking'],['refund_review','Flag refund review']]:r.state==='shipped'?[['delivered','Confirm delivery'],['refund_review','Flag refund review']]:['review_required','delivered'].includes(r.state)?[['refund_review','Flag refund review']]:[];
   return '<article><h2>'+'GadgetGyz order'+'</h2><p><strong>'+escape(r.state)+'</strong> · '+money(Number(r.amountCents))+' · payment '+escape(r.paymentState)+'</p><p>Order: '+escape(r.orderId)+'<br>Paystack: '+escape(r.reference)+'<br>'+lines.map(i=>escape(i.title)+' · SKU '+escape(i.sku)+' × '+escape(i.quantity)+' · '+money(i.unitCents)+' each').join('<br>')+'<br>Delivery: '+money(r.shippingCents)+' · '+escape(lines[0]?.deliverySource)+'<br>Estimated arrival: '+escape(r.estimatedArrivalFrom)+' to '+escape(r.estimatedArrivalTo)+'</p><p><strong>Delivery</strong><br>'+escape(a.recipient)+'<br>'+escape(a.line1)+' '+escape(a.line2)+'<br>'+escape(a.suburb)+' · '+escape(a.addressType)+'<br>'+escape(a.city)+', '+escape(a.province)+' '+escape(a.postalCode)+'<br>'+escape(a.phone)+'<br>'+escape(r.payerEmail)+'</p><p>GadgetGyz order: '+escape(r.supplierOrderId||'Not placed')+' · Tracking: '+escape(r.trackingNumber||'Not shipped')+'</p>'+
   (actions.length?'<form method="post" action="'+ROUTE+'"><input type="hidden" name="id" value="'+escape(r.orderId)+'"><input type="hidden" name="expires" value="'+expires+'"><input type="hidden" name="csrf" value="'+csrf(operator,r.orderId,expires)+'"><label>Update <select name="action">'+actions.map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join('')+'</select></label> <label>Reference / tracking <input name="value" maxlength="100" autocomplete="off"></label> <button type="submit">Save update</button></form>':'')+'</article>';
  }).join('');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Teyza supplier orders</title><style>body{font:15px system-ui;background:#f8f5ed;color:#113d30;max-width:1020px;margin:2rem auto;padding:0 1rem}article{background:white;padding:1rem 1.5rem;border:1px solid #e4decf;border-radius:14px;margin:1rem 0;overflow-wrap:anywhere}button{background:#0b5d4a;color:white;border:0;padding:.65rem;border-radius:8px}input,select{padding:.4rem;border:1px solid #bbb;margin:.25rem}h1{font-size:2rem}</style><body><h1>Supplier order desk</h1><p><strong>Manual fulfilment.</strong> Only fulfil verified paid orders. Recheck actual stock, freight and full address in GadgetGyz, place the exact order manually, and update tracking here. Teyza handles returns and refunds. No automatic supplier debit occurs.</p><p><a href="https://gadgetgyz.com/my-account/" rel="noreferrer">Open GadgetGyz orders</a> · <a href="https://dashboard.paystack.com/" rel="noreferrer">Open Paystack for refund review</a> · <a href="'+ROUTE+'">Refresh queue</a></p><p>Refund review does not issue a refund; complete and reconcile it in Paystack before informing the customer. Send order and tracking updates to the customer directly until in-app order history is released.</p><h2>Delivery requests</h2><p>Get the exact GadgetGyz basket rate for the displayed address without placing an order. A delivery quote is valid for 30 minutes. Payment is still required.</p>'+pending+'<h2>Verified payments</h2><p>'+rows.length+' orders</p>'+(cards||'<article>No verified paid supplier orders.</article>')+'</body></html>';
 };
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"};
 const send=(res,status,data,extra={})=>{res.writeHead(status,{...headers,'Content-Type':'text/plain; charset=utf-8',...extra});res.end(data);};
 return async(req,res)=>{
  try{
   if(req.method==='GET'&&req.url==='/health'){await db.query('SELECT 1');return send(res,200,JSON.stringify({manualQueueReady:true}),{'Content-Type':'application/json'});}
   const operator=req.headers['x-teyza-queue-operator'];
   if(req.url!==ROUTE||!safe(req.headers['x-teyza-queue-key'],secret)||typeof operator!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(operator))return send(res,403,'Supplier order desk unavailable.');
   if(req.method==='GET'){
    const rows=(await db.query('SELECT teyza_supplier_commerce.manual_queue() AS rows')).rows[0]?.rows;
    if(!Array.isArray(rows))throw Error('Invalid queue');
    const requests=(await db.query('SELECT teyza_supplier_commerce.delivery_desk() AS requests')).rows[0]?.requests;
    if(!Array.isArray(requests))throw Error('Invalid delivery desk');
    return send(res,200,html(rows,operator,requests),{'Content-Type':'text/html; charset=utf-8'});
   }
   if(req.method!=='POST'||req.headers.origin!==ORIGIN||!/^application\/x-www-form-urlencoded(?:;.*)?$/i.test(req.headers['content-type']??''))return send(res,403,'Supplier order update refused.');
   let n=0;const b=[];for await(const c of req){n+=c.length;if(n>8192)return send(res,400,'Invalid update.');b.push(Buffer.from(c));}
   const p=new URLSearchParams(Buffer.concat(b).toString('utf8')),keys=['id','action','value','expires','csrf'];
   if([...p.keys()].length!==5||!keys.every(k=>p.getAll(k).length===1))return send(res,400,'Invalid update.');
   const id=p.get('id'),action=p.get('action'),value=p.get('value'),expires=Number(p.get('expires'));
   if(!uuid(id)||!['delivery','supplier_ordered','shipped','delivered','refund_review'].includes(action)||value.length>100||!Number.isSafeInteger(expires)||expires<clock()||expires>clock()+900000||!safe(p.get('csrf'),csrf(operator,id,expires)))return send(res,403,'Update expired or invalid. Refresh first.');
   if(action==='delivery'){
    if(!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(value))return send(res,400,'Enter an exact rand amount.');
    const [whole,frac='']=value.split('.'), cents=Number(whole)*100+Number(frac.padEnd(2,'0'));
    if(!Number.isSafeInteger(cents))return send(res,400,'Invalid price.');
    const ok=(await db.query('SELECT teyza_supplier_commerce.delivery_price($1,$2) AS ok',[id,cents])).rows[0]?.ok;
    return ok===true?send(res,303,'',{'Location':ROUTE}):send(res,409,'Quote expired or already entered.');
   }
   const result=(await db.query('SELECT teyza_supplier_commerce.manual_update($1,$2,$3) AS ok',[id,action,value])).rows[0]?.ok;
   if(result!==true)return send(res,409,'Update was not accepted. Refresh the order queue.');
   return send(res,303,'',{'Location':ROUTE});
  }catch{return send(res,503,'Supplier order desk temporarily unavailable.');}
 };
}
async function main(){
 let db;
 try{
  if(process.getuid()===0||process.env.CREDENTIALS_DIRECTORY!=='/run/credentials/teyza-supplier-queue-161.service')throw Error('Queue isolated credentials missing');
  const key=fs.readFileSync(path.join(process.env.CREDENTIALS_DIRECTORY,'queue-key'),'utf8').trim();
  const {Pool}=legacyRequire('pg');db=new Pool({user:ROLE,host:'/var/run/postgresql',database:'teyza_staff',max:3,connectionTimeoutMillis:4000,statement_timeout:8000});
  db.on('error',()=>console.error('Queue database unavailable'));
  const r=(await db.query("SELECT current_user=$1 AS login,pg_has_role(current_user,'teyza_supplier_manual_admin','USAGE') AS allowed,NOT has_schema_privilege(current_user,'teyza_registration','USAGE') AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid WHERE c.relkind IN ('r','p') AND n.nspname IN ('teyza_registration','teyza_supplier_commerce') AND has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS isolated,has_function_privilege(current_user,'teyza_supplier_commerce.manual_queue()','EXECUTE') AND has_function_privilege(current_user,'teyza_supplier_commerce.manual_update(uuid,text,text)','EXECUTE') AS queue_access",[ROLE])).rows[0];
  if(!r||!Object.values(r).every(x=>x===true))throw Error('Queue role not isolated');
  const server=http.createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:5000},makeQueueHandler({db,secret:key}));server.maxConnections=8;
  server.on('error',()=>db.end().finally(()=>process.exit(1)));
  server.listen(PORT,'127.0.0.1',()=>console.log('Manual supplier order desk ready'));
  const stop=()=>server.close(()=>db.end().finally(()=>process.exit(0)));
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch(e){if(db)await db.end().catch(()=>{});console.error('Manual queue startup rejected: '+(typeof e.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(e.code)?e.code:'isolation_or_configuration'));process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={makeQueueHandler};
