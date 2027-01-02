'use strict';
// Paid booking invoices. Created only after Paystack verification.
// PDF is a small self-contained document so the mobile service needs no extra library.
const crypto=require('node:crypto');

const zar=cents=>'R'+((Number(cents)||0)/100).toFixed(2);
const clean=value=>String(value??'').replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim();
function invoiceNumber(orderId,reference,issuedAt){
 const day=new Date(issuedAt).toISOString().slice(0,10).replaceAll('-','');
 const suffix=crypto.createHash('sha256').update(orderId+'|'+reference).digest('hex').slice(0,8).toUpperCase();
 return 'TZ-INV-'+day+'-'+suffix;
}
function escapeHtml(value){
 return clean(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function teyzaCompanyRegNo(env=process.env){
 return clean(env.TEYZA_COMPANY_REG_NO);
}
function invoiceLines(invoice){
 return [
  'TEYZA SA (PTY) LTD',
  'Invoice '+invoice.invoiceNumber,
  'Date: '+invoice.issuedOn,
  'Status: '+invoice.paidStatus,
  '',
  'Lender / business: '+invoice.lenderName,
  invoice.lenderRegistrationNumber?'Lender company registration: '+invoice.lenderRegistrationNumber:'',
  invoice.lenderEmail?'Lender email: '+invoice.lenderEmail:'',
  'Borrower: '+invoice.borrowerName,
  invoice.borrowerPhone?'Borrower phone: '+invoice.borrowerPhone:'',
  invoice.borrowerEmail?'Borrower email: '+invoice.borrowerEmail:'',
  '',
  'Item: '+invoice.itemSummary,
  'Rental period: '+invoice.rentalPeriod,
  'Fulfilment: '+invoice.fulfilment,
  invoice.fulfilment==='Delivery'?'Delivery address: '+invoice.deliveryAddress:'',
  'Delivery fee: '+zar(invoice.deliveryFeeCents),
  'Subtotal: '+zar(invoice.subtotalCents),
  'Total: '+zar(invoice.totalCents)+' ZAR',
  'Paystack reference: '+invoice.paystackReference,
  invoice.testPayment?'Paystack test payment. No real funds were collected.':'',
  '',
  'TEYZA SA (PTY) LTD',
  invoice.teyzaCompanyRegNo?'Teyza company registration: '+invoice.teyzaCompanyRegNo:'',
  'support@teyza.co.za · 031 566 1165'
 ].filter(line=>line!=='');
}
function invoiceText(invoice){return invoiceLines(invoice).join('\n');}
function invoiceHtml(invoice){
 const rows=invoiceLines(invoice).slice(4).map(line=>'<p style="margin:4px 0">'+escapeHtml(line)+'</p>').join('');
 return '<!doctype html><html><body style="font-family:Arial,sans-serif;color:#10333A;background:#F7F8F5">'+
  '<div style="max-width:640px;margin:auto;background:white;padding:28px;border-radius:16px">'+
  '<div style="background:#003A46;color:white;padding:18px 22px;border-radius:12px"><b style="font-size:26px;letter-spacing:1px">TEYZA</b>'+
  '<div style="margin-top:6px">Invoice '+escapeHtml(invoice.invoiceNumber)+'</div></div>'+
  '<p>Date: '+escapeHtml(invoice.issuedOn)+'<br>Status: <b>'+escapeHtml(invoice.paidStatus)+'</b></p>'+
  rows+
  '</div></body></html>';
}
function pdfEscape(value){return clean(value).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');}
function invoicePdf(invoice){
 const lines=['TEYZA','Invoice '+invoice.invoiceNumber,'Date '+invoice.issuedOn,'Status '+invoice.paidStatus,'',...invoiceLines(invoice).slice(4)];
 const content=['BT','/F1 16 Tf','50 780 Td','(TEYZA) Tj','/F1 11 Tf','0 -22 Td'];
 for(const line of lines.slice(1))content.push('('+pdfEscape(line).slice(0,110)+') Tj','0 -16 Td');
 content.push('ET');
 const stream=content.join('\n');
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  '<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'\nendstream',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
 ];
 let pdf='%PDF-1.4\n',offsets=[0];
 objects.forEach((body,index)=>{offsets.push(Buffer.byteLength(pdf));pdf+=(index+1)+' 0 obj\n'+body+'\nendobj\n';});
 const xref=Buffer.byteLength(pdf);
 pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
 pdf+='trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return Buffer.from(pdf);
}
function buildInvoice({orderId,order,lender,issuedAt,companyRegNo=teyzaCompanyRegNo()}){
 const reference=clean(order.paymentReference);
 const items=Array.isArray(order.items)?order.items:[];
 const invoice={
  orderId,ownerUid:order.ownerUid,shopperUid:order.shopperUid,
  invoiceNumber:invoiceNumber(orderId,reference,issuedAt),
  issuedAt,issuedOn:new Date(issuedAt).toISOString().slice(0,10),
  lenderName:clean(order.shopName||lender?.shopName||'Teyza business'),
  lenderRegistrationNumber:clean(lender?.registrationNumber),
  lenderEmail:clean(lender?.ownerEmail||lender?.email),
  teyzaCompanyRegNo:clean(companyRegNo),
  borrowerName:clean(order.shopperName||'Borrower'),
  borrowerPhone:clean(order.shopperPhone||order.phone),
  borrowerEmail:clean(order.shopperEmail),
  itemSummary:items.map(item=>clean(item.name)+' x'+item.quantity).join(', ')||'See booking',
  rentalPeriod:clean(order.neededOn||order.period||'Not specified'),
  fulfilment:order.mode==='delivery'?'Delivery':'Collection',
  deliveryAddress:order.mode==='delivery'?clean(order.address):'',
  deliveryFeeCents:order.mode==='delivery'?Number(order.deliveryFeeCents)||0:0,
  subtotalCents:Number(order.subtotalCents)||0,
  totalCents:Number(order.totalCents)||0,
  currency:'ZAR',
  paystackReference:reference,
  paymentStatus:order.paymentStatus,
  paidStatus:order.paymentStatus==='test_paid'?'Paid (Paystack test)':'Paid',
  testPayment:order.paymentStatus==='test_paid'
 };
 invoice.text=invoiceText(invoice);
 invoice.html=invoiceHtml(invoice);
 invoice.pdfBase64=invoicePdf(invoice).toString('base64');
 return invoice;
}
async function ensureInvoice({db,orderId,order,clock=Date.now}){
 if(!order||!['paid','test_paid'].includes(order.paymentStatus)||!order.paymentReference)return null;
 const existingId=order.invoiceId;
 if(existingId){
  const saved=await db.doc('teyzaBookingInvoices/'+existingId).get();
  if(saved.exists)return saved.data();
 }
 const lenderSnap=await db.doc('teyzaSellerAccounts/'+order.ownerUid).get();
 const invoice=buildInvoice({orderId,order,lender:lenderSnap.exists?lenderSnap.data():null,issuedAt:clock(),companyRegNo:teyzaCompanyRegNo()});
 const invoiceId=crypto.createHash('sha256').update('invoice:'+orderId+':'+order.paymentReference).digest('hex');
 const ref=db.doc('teyzaBookingInvoices/'+invoiceId);
 const prior=await ref.get();
 if(prior.exists){
  await db.doc('teyzaMobileOrders/'+orderId).set({invoiceId,invoiceNumber:prior.data().invoiceNumber},{merge:true});
  return prior.data();
 }
 const stored={...invoice,invoiceId};
 await ref.set(stored);
 await db.doc('teyzaMobileOrders/'+orderId).set({invoiceId,invoiceNumber:invoice.invoiceNumber},{merge:true});
 return stored;
}
function publicInvoice(invoice){
 if(!invoice)return null;
 const {pdfBase64,html,text,...rest}=invoice;
 return {...rest,html,text,pdfBase64,filename:invoice.invoiceNumber+'.pdf'};
}
module.exports={ensureInvoice,buildInvoice,invoiceText,invoiceHtml,invoicePdf,publicInvoice,invoiceNumber,teyzaCompanyRegNo};
