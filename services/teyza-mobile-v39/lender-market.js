'use strict';
// Airbnb-style item rentals.
// R15 (1500 cents) is charged once when the lender accepts the booking, deducted
// from the lender payout. The borrower pays the rental plus the existing 12%
// transaction fee. The fee is never applied to a refundable deposit.
// Deposits are charged with the booking and refunded through Paystack after return,
// unless a dispute decision withholds part of the deposit.
const ACCEPTANCE_FEE_CENTS=1500;
const TRANSACTION_FEE_BASIS_POINTS=1200;
function transactionFeeCents(amountCents){
  return Math.round((amountCents*TRANSACTION_FEE_BASIS_POINTS)/10000);
}
const D=require('./domain');
const availability=require('./lender-availability');
const {publicUrl}=require('./public-base-url');
const actions=new Set([
  'lender_bank_list','lender_bank_resolve','lender_bank_save','lender_listing_rules',
  'lender_quote','lender_checkout','lender_market_verify','lender_booking_accept','lender_cancel',
  'lender_calendar_block','lender_availability','lender_file_save','lender_handover','lender_return','lender_review_borrower',
  'lender_id_submit','lender_id_status','ops_lender_id_queue','ops_lender_id_decide',
  'lender_dispute_open','ops_lender_dispute_queue','ops_lender_dispute_resolve',
  'lender_reminders_run'
]);
const paid=status=>status==='paid'||status==='test_paid';
const day=value=>{
  const text=D.text(value,'date',10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text))D.fail(422,'Choose a valid date.');
  return text;
};
const overlaps=(a,b,c,d)=>a<=d&&c<=b;
function quoteFor(listing,startDate,endDate,delivery=false){
  const days=Math.round((Date.parse(endDate+'T00:00:00Z')-Date.parse(startDate+'T00:00:00Z'))/86400000)+1;
  if(!Number.isInteger(days)||days<1)D.fail(422,'Choose an end date on or after the start date.');
  if(!Number.isInteger(listing.dailyRateCents)||listing.dailyRateCents<1)D.fail(409,'This listing has no daily rate.');
  const rentalCents=days*listing.dailyRateCents;
  if(!Number.isSafeInteger(rentalCents)||rentalCents>50000000)D.fail(422,'That rental total cannot be collected.');
  if(rentalCents<=ACCEPTANCE_FEE_CENTS)D.fail(409,'The rental must be more than the R15 Teyza fee.');
  const deliveryCents=delivery===true&&Number.isInteger(listing.deliveryCents)&&listing.deliveryCents>0?listing.deliveryCents:0;
  if(delivery===true&&deliveryCents<1)D.fail(409,'This lender has not set a delivery price.');
  const depositCents=Number.isInteger(listing.depositCents)?listing.depositCents:0;
  const transactionFee=transactionFeeCents(rentalCents+deliveryCents);
  const lateFeeCentsPerDay=Number.isInteger(listing.lateFeeCentsPerDay)?listing.lateFeeCentsPerDay:listing.dailyRateCents;
  return {days,dailyRateCents:listing.dailyRateCents,rentalCents,deliveryCents,serviceFeeCents:ACCEPTANCE_FEE_CENTS,
    transactionFeeCents:transactionFee,depositCents,
    totalCents:rentalCents+deliveryCents+transactionFee+depositCents,lenderShareCents:rentalCents+deliveryCents-ACCEPTANCE_FEE_CENTS,
    cancellationPolicy:listing.cancellationPolicy||'flexible',lateFeeCentsPerDay};
}
function refundFor(policy,startDate,today,rentalCents,feeCents){
  const daysBefore=Math.round((Date.parse(startDate+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);
  let rentalRefund=0;
  if(policy==='flexible') rentalRefund=daysBefore>=1?rentalCents:daysBefore>=0?Math.round(rentalCents/2):0;
  else if(policy==='moderate') rentalRefund=daysBefore>=5?rentalCents:daysBefore>=0?Math.round(rentalCents/2):0;
  else if(policy==='strict') rentalRefund=daysBefore>=7?Math.round(rentalCents/2):0;
  else D.fail(422,'Choose Flexible, Moderate or Strict.');
  const feeRefund=rentalCents>0?Math.round(feeCents*rentalRefund/rentalCents):0;
  return {rentalRefundCents:rentalRefund,feeRefundCents:feeRefund,depositRefundCents:null,refundCents:rentalRefund+feeRefund};
}
function createLenderMarket({db,clock=Date.now,getSecret=()=>'',send=fetch,env=process.env,savePrivateFile=async()=>{D.fail(503,'Private rental files are stored on the Teyza VPS.');}}){
  const doc=path=>db.doc(path);
  const read=async path=>{const snap=await doc(path).get();return snap.exists?snap.data():null;};
  async function paystack(path,method='GET',body){
    const key=getSecret();
    if(!/^sk_(test|live)_/.test(key||''))D.fail(503,'Paystack is not configured for lender payouts.');
    let response;
    try{response=await send('https://api.paystack.co'+path,{method,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});}
    catch(_){D.fail(503,'Paystack is temporarily unavailable. Try again.');}
    const payload=await response.json().catch(()=>null);
    if(!response.ok||payload?.status!==true)D.fail(503,'Paystack could not complete that request.');
    return payload.data;
  }
  async function notify(uid,title,body,bookingId){
    const id=('n'+clock().toString(36)+Math.random().toString(36).slice(2,8)).slice(0,40);
    await doc('teyzaSellerNotifications/'+uid+'/items/'+id).set({title,body,read:false,createdAt:clock(),target:'lender-booking',bookingId});
  }
  async function mail(to,subject,body,bookingId){
    if(typeof to!=='string'||!to.includes('@'))return;
    const id=('r'+clock().toString(36)+Math.random().toString(36).slice(2,8)).slice(0,40);
    await doc('teyzaLenderOutboundEmail/'+id).set({recipient:to,subject,body,bookingId:bookingId||'',status:'queued',createdAt:clock()});
  }
  async function unavailable(listingId,start,end,ignoreId){
    try{await availability.assertOpen(db,listingId,start,end,ignoreId);return false;}
    catch(error){if(error.status===409)return true;throw error;}
  }
  function requireAdmin(auth){if(auth.teyzaAdmin!==true)D.fail(403,'Teyza administrator access is required.');}
  async function execute(auth,action,data={}){
    const uid=D.id(auth.uid);
    if(action==='lender_bank_list'){
      const banks=await paystack('/bank?currency=ZAR');
      return {banks:(Array.isArray(banks)?banks:[]).map(bank=>({name:bank.name,code:bank.code})).filter(bank=>bank.name&&bank.code)};
    }
    if(action==='lender_bank_resolve'){
      const account=D.text(data.accountNumber,'account number',20);
      const code=D.text(data.bankCode,'bank',20);
      const resolved=await paystack('/bank/resolve?account_number='+encodeURIComponent(account)+'&bank_code='+encodeURIComponent(code));
      return {accountName:resolved.account_name,accountNumber:resolved.account_number};
    }
    if(action==='lender_bank_save'){
      D.fail(410,'Lender payouts use the existing Paystack subaccount link. An administrator connects the ACCT_ code with ops_order_subaccount.');
    }
    if(action==='lender_listing_rules'){
      const id=D.text(data.listingId,'listing',80);
      const listing=await read('teyzaLenderListings/'+id);
      if(!listing||listing.lenderUid!==uid)D.fail(403,'Only the lender can set these listing rules.');
      const policy=data.cancellationPolicy;
      if(!['flexible','moderate','strict'].includes(policy))D.fail(422,'Choose Flexible, Moderate or Strict.');
      const deposit=data.depositCents;
      const late=Number.isInteger(data.lateFeeCentsPerDay)?data.lateFeeCentsPerDay:listing.dailyRateCents;
      if(!Number.isInteger(deposit)||deposit<0||!Number.isInteger(late)||late<0)D.fail(422,'Enter the deposit and late fee in cents.');
      const delivery=Number.isInteger(data.deliveryCents)?data.deliveryCents:(listing.deliveryCents||0);
      if(!Number.isInteger(delivery)||delivery<0)D.fail(422,'Enter the delivery price in cents.');
      await doc('teyzaLenderListings/'+id).set({...listing,depositCents:deposit,lateFeeCentsPerDay:late,deliveryCents:delivery,cancellationPolicy:policy,
        itemValueCents:Number.isInteger(data.itemValueCents)?data.itemValueCents:listing.itemValueCents||0,
        blockedDates:Array.isArray(listing.blockedDates)?listing.blockedDates:[],updatedAt:clock()});
      return {saved:true};
    }
    if(action==='lender_calendar_block'){
      const id=D.text(data.listingId,'listing',80);
      const listing=await read('teyzaLenderListings/'+id);
      if(!listing||listing.lenderUid!==uid)D.fail(403,'Only the lender can block dates.');
      const next=availability.applyBlock(listing,data);
      await doc('teyzaLenderListings/'+id).update({...next,updatedAt:clock()});
      return next;
    }
    if(action==='lender_availability'){
      return availability.calendarFor(db,D.text(data.listingId,'listing',80));
    }
    if(action==='lender_file_save'){
      const kind=data.kind==='handover'||data.kind==='id'||data.kind==='invoice'?data.kind:null;
      if(!kind)D.fail(422,'Choose a handover photo, ID document or invoice.');
      const raw=typeof data.bytesBase64==='string'?data.bytesBase64:'';
      if(!/^[A-Za-z0-9+/=]+$/.test(raw)||raw.length>2800000)D.fail(422,'Upload a photo or document under 2 MB.');
      const bytes=Buffer.from(raw,'base64');
      if(bytes.length<32||bytes.length>2000000)D.fail(422,'Upload a photo or document under 2 MB.');
      const saved=await savePrivateFile(uid,kind,bytes);
      return saved;
    }
    if(action==='lender_quote'){
      const listing=await read('teyzaLenderListings/'+D.text(data.listingId,'listing',80));
      if(!listing)D.fail(404,'Listing unavailable.');
      const start=day(data.startDate), end=day(data.endDate);
      if(await unavailable(data.listingId,start,end))D.fail(409,'Those dates are not available.');
      return quoteFor(listing,start,end,data.delivery===true);
    }
    if(action==='lender_checkout'){
      const listingId=D.text(data.listingId,'listing',80);
      const listing=await read('teyzaLenderListings/'+listingId);
      if(!listing||listing.lenderUid===uid)D.fail(403,'Choose another lender listing.');
      const start=day(data.startDate), end=day(data.endDate);
      if(await unavailable(listingId,start,end))D.fail(409,'Those dates are not available.');
      const requestId=D.text(data.requestId,'booking request',80);
      if(listing.acceptedRequestId!==requestId)D.fail(409,'The lender must accept this booking before payment.');
      const quote=quoteFor(listing,start,end,data.delivery===true);
      const threshold=env.TEYZA_ID_CHECK_THRESHOLD_CENTS;
      const value=listing.itemValueCents||quote.rentalCents;
      if(threshold!==undefined&&String(threshold).trim()!==''&&value>=Number(threshold)){
        const idCheck=await read('teyzaLenderIdentity/'+uid);
        if(idCheck?.status!=='approved')D.fail(403,'ID verification must be approved before borrowing this item.');
      }
      const payout=await read('teyzaSellerPayouts/'+listing.lenderUid);
      if(!payout?.code||payout.enabled!==true)D.fail(409,'The lender payout account must be linked with the existing Paystack subaccount flow before this item can be booked.');
      if(typeof auth.email!=='string'||!auth.email.includes('@'))D.fail(422,'Verify an email before paying.');
      const reference='TLR-'+clock().toString(36)+'-'+uid.slice(0,8);
      const checkout=await paystack('/transaction/initialize','POST',{
        email:auth.email.toLowerCase(),amount:quote.totalCents,currency:'ZAR',reference,
        subaccount:payout.code,transaction_charge:quote.serviceFeeCents+quote.transactionFeeCents+quote.depositCents,bearer:'account',
        channels:['card','eft'],
        callback_url:publicUrl('/order-payment-return.html')
      });
      if(typeof checkout.authorization_url!=='string'||!checkout.authorization_url.startsWith('https://checkout.paystack.com/'))
        D.fail(503,'Paystack could not start checkout.');
      await doc('teyzaLenderBookings/'+reference.replace(/[^A-Za-z0-9_-]/g,'').slice(0,80)).set({
        borrowerUid:uid,lenderUid:listing.lenderUid,listingId,listingTitle:listing.title||'Rental',
        borrowerEmail:auth.email,lenderEmail:listing.lenderEmail||'',startDate:start,endDate:end,
        ...quote,paymentReference:reference,paymentStatus:'checkout_pending',status:'pending_payment',
        depositStatus:'pending',extensions:[],invoices:[],createdAt:clock(),updatedAt:clock()
      });
      return {reference,checkoutUrl:checkout.authorization_url,quote};
    }
    if(action==='lender_market_verify'){
      const reference=D.text(data.reference,'Paystack reference',80);
      const bookingId=reference.replace(/[^A-Za-z0-9_-]/g,'').slice(0,80);
      const booking=await read('teyzaLenderBookings/'+bookingId);
      if(!booking||booking.borrowerUid!==uid)D.fail(403,'Booking access denied.');
      const verified=await paystack('/transaction/verify/'+encodeURIComponent(reference));
      if(verified.status!=='success'||verified.reference!==reference||verified.amount!==booking.totalCents)
        D.fail(409,'Paystack has not confirmed this payment.');
      if(await unavailable(booking.listingId,booking.startDate,booking.endDate,bookingId))D.fail(409,'Those dates were booked before payment completed.');
      const status=getSecret().startsWith('sk_live_')?'paid':'test_paid';
      const invoice={number:'TZ-L-'+bookingId,kind:'booking',days:booking.days,dailyRateCents:booking.dailyRateCents,
        rentalCents:booking.rentalCents,deliveryCents:booking.deliveryCents||0,serviceFeeCents:booking.serviceFeeCents,
        transactionFeeCents:booking.transactionFeeCents,depositCents:booking.depositCents,totalCents:booking.totalCents,
        lenderShareCents:booking.lenderShareCents,paymentReference:reference,paidAt:clock()};
      await doc('teyzaLenderBookings/'+bookingId).update({paymentStatus:status,status:'active',depositStatus:'held',invoices:[invoice],updatedAt:clock()});
      await notify(booking.lenderUid,'Rental paid',(booking.listingTitle||'A rental')+' is paid and ready for handover.',bookingId);
      return {bookingId,paymentStatus:status,invoice};
    }
    if(action==='lender_booking_accept'){
      const listingId=D.text(data.listingId,'listing',80);
      const listing=await read('teyzaLenderListings/'+listingId);
      if(!listing||listing.lenderUid!==uid)D.fail(403,'Only the lender can accept this booking.');
      const requestId=D.text(data.requestId,'booking request',80);
      await doc('teyzaLenderListings/'+listingId).update({acceptedRequestId:requestId,acceptanceFeeCents:ACCEPTANCE_FEE_CENTS,acceptedAt:clock(),updatedAt:clock()});
      await notify(data.borrowerUid||listing.lenderUid,'Booking accepted','The lender accepted the booking. Teyza fee R15.',requestId);
      return {accepted:true,acceptanceFeeCents:ACCEPTANCE_FEE_CENTS,requestId};
    }
    if(action==='lender_cancel'){
      const bookingId=D.id(data.bookingId);
      const booking=await read('teyzaLenderBookings/'+bookingId);
      if(!booking||booking.borrowerUid!==uid||!paid(booking.paymentStatus)||booking.status!=='active')D.fail(403,'Only the borrower can cancel an active paid booking.');
      const today=new Date(clock()).toISOString().slice(0,10);
      const refund=refundFor(booking.cancellationPolicy,booking.startDate,today,booking.rentalCents,0);
      const deliveryRefund=refund.rentalRefundCents===booking.rentalCents?(booking.deliveryCents||0):0;
      const feeBase=booking.rentalCents+(booking.deliveryCents||0);
      const feeRefund=feeBase>0?Math.round((booking.transactionFeeCents||0)*(refund.rentalRefundCents+deliveryRefund)/feeBase):0;
      const depositRefund=booking.depositStatus==='held'?booking.depositCents:0;
      const amount=refund.rentalRefundCents+deliveryRefund+feeRefund+depositRefund;
      if(amount>0)await paystack('/refund','POST',{transaction:booking.paymentReference,amount});
      await doc('teyzaLenderBookings/'+bookingId).update({status:'cancelled',depositStatus:depositRefund?'refunded':booking.depositStatus,
        refundCents:amount,cancelledAt:clock(),updatedAt:clock()});
      await notify(booking.lenderUid,'Booking cancelled','The borrower cancelled '+(booking.listingTitle||'a rental')+'.',bookingId);
      return {cancelled:true,refundCents:amount,policy:booking.cancellationPolicy};
    }
    if(action==='lender_handover'||action==='lender_return'){
      const bookingId=D.id(data.bookingId);
      const booking=await read('teyzaLenderBookings/'+bookingId);
      if(!booking||![booking.borrowerUid,booking.lenderUid].includes(uid)||!paid(booking.paymentStatus))D.fail(403,'Booking access denied.');
      const photo=D.text(data.photoNote,'photo note',180);
      const condition=D.text(data.conditionNote,'condition note',400);
      const role=booking.lenderUid===uid?'lender':'borrower';
      const field=action==='lender_handover'?'handover':'returnCheck';
      const current=booking[field]||{};
      current[role]={photo,condition,at:clock()};
      const both=current.lender&&current.borrower;
      const update={[field]:current,updatedAt:clock()};
      if(action==='lender_return'&&both){
        const today=new Date(clock()).toISOString().slice(0,10);
        const lateDays=Math.max(0,Math.round((Date.parse(today+'T00:00:00Z')-Date.parse(booking.endDate+'T00:00:00Z'))/86400000));
        update.lateDays=lateDays;
        const latePerDay=Number.isInteger(booking.lateFeeCentsPerDay)?booking.lateFeeCentsPerDay:(booking.dailyRateCents||0);
        update.lateFeeCents=lateDays*latePerDay;
        update.status='completed';
        if(booking.depositStatus==='held'&&booking.depositCents>0){
          await paystack('/refund','POST',{transaction:booking.paymentReference,amount:booking.depositCents});
          update.depositStatus='refunded';
        }
      }
      await doc('teyzaLenderBookings/'+bookingId).update(update);
      return {saved:true,bothConfirmed:!!both,lateFeeCents:update.lateFeeCents||0,depositStatus:update.depositStatus||booking.depositStatus};
    }
    if(action==='lender_review_borrower'){
      const booking=await read('teyzaLenderBookings/'+D.id(data.bookingId));
      if(!booking||booking.lenderUid!==uid||booking.status!=='completed')D.fail(403,'Rate the borrower after the booking is completed.');
      const stars=data.stars;
      if(!Number.isInteger(stars)||stars<1||stars>5)D.fail(422,'Choose a rating from one to five stars.');
      await doc('teyzaBorrowerRatings/'+booking.borrowerUid+'/lenders/'+uid).set({stars,review:typeof data.review==='string'?data.review.trim().slice(0,400):'',bookingId:data.bookingId,updatedAt:clock()});
      return {saved:true};
    }
    if(action==='lender_id_submit'){
      const documentNote=D.text(data.documentNote,'document',180);
      const selfieNote=D.text(data.selfieNote,'selfie',180);
      await doc('teyzaLenderIdentity/'+uid).set({uid,documentNote,selfieNote,status:'pending',submittedAt:clock()});
      return {status:'pending'};
    }
    if(action==='lender_id_status'){
      const row=await read('teyzaLenderIdentity/'+uid);
      return {status:row?.status||'not_started'};
    }
    if(action==='ops_lender_id_queue'){
      requireAdmin(auth);
      const rows=await db.collection('teyzaLenderIdentity').where('status','==','pending').limit(40).get();
      return {items:rows.docs.map(x=>({id:x.id,...x.data()}))};
    }
    if(action==='ops_lender_id_decide'){
      requireAdmin(auth);
      const target=D.id(data.uid);
      if(!['approved','rejected'].includes(data.decision))D.fail(422,'Approve or reject this ID check.');
      await doc('teyzaLenderIdentity/'+target).update({status:data.decision,reviewedBy:uid,reviewedAt:clock()});
      return {status:data.decision};
    }
    if(action==='lender_dispute_open'){
      const bookingId=D.id(data.bookingId);
      const booking=await read('teyzaLenderBookings/'+bookingId);
      if(!booking||![booking.borrowerUid,booking.lenderUid].includes(uid))D.fail(403,'Booking access denied.');
      const reason=D.text(data.reason,'dispute reason',500);
      await doc('teyzaLenderDisputes/'+bookingId).set({bookingId,openedBy:uid,reason,status:'open',createdAt:clock()});
      await doc('teyzaLenderBookings/'+bookingId).update({disputeStatus:'open',updatedAt:clock()});
      return {opened:true};
    }
    if(action==='ops_lender_dispute_queue'){
      requireAdmin(auth);
      const rows=await db.collection('teyzaLenderDisputes').where('status','==','open').limit(40).get();
      return {items:rows.docs.map(x=>({id:x.id,...x.data()}))};
    }
    if(action==='ops_lender_dispute_resolve'){
      requireAdmin(auth);
      const bookingId=D.id(data.bookingId);
      const booking=await read('teyzaLenderBookings/'+bookingId);
      const dispute=await read('teyzaLenderDisputes/'+bookingId);
      if(!booking||!dispute||dispute.status!=='open')D.fail(404,'Dispute unavailable.');
      const release=data.depositReleaseCents;
      if(!Number.isInteger(release)||release<0||release>booking.depositCents)D.fail(422,'Choose how much of the deposit to refund.');
      if(release>0&&booking.depositStatus==='held')await paystack('/refund','POST',{transaction:booking.paymentReference,amount:release});
      await doc('teyzaLenderDisputes/'+bookingId).update({status:'resolved',depositReleaseCents:release,resolution:D.text(data.resolution,'resolution',500),resolvedBy:uid,resolvedAt:clock()});
      await doc('teyzaLenderBookings/'+bookingId).update({disputeStatus:'resolved',depositStatus:release===booking.depositCents?'refunded':'partially_withheld',depositReleasedCents:release,updatedAt:clock()});
      return {resolved:true,depositReleaseCents:release};
    }
    if(action==='lender_reminders_run'){
      if(auth?.vpsJob!==true)requireAdmin(auth);
      const today=new Date(clock()).toISOString().slice(0,10);
      const tomorrow=new Date(clock()+86400000).toISOString().slice(0,10);
      const rows=await db.collection('teyzaLenderBookings').limit(100).get();
      let queued=0;
      for(const snap of rows.docs){
        const booking=snap.data();
        if(!paid(booking.paymentStatus)||booking.status==='cancelled')continue;
        let kind=null;
        if(booking.startDate===tomorrow)kind='Pickup is tomorrow';
        else if(booking.endDate===tomorrow&&booking.status!=='completed')kind='Return is tomorrow';
        else if(booking.endDate<today&&booking.status!=='completed')kind='Return is overdue';
        if(!kind)continue;
        await notify(booking.borrowerUid,kind,booking.listingTitle||'Your rental',snap.id);
        await notify(booking.lenderUid,kind,booking.listingTitle||'Your rental',snap.id);
        await mail(booking.borrowerEmail,'Teyza: '+kind,(booking.listingTitle||'Your rental')+'. '+kind+'.',snap.id);
        await mail(booking.lenderEmail,'Teyza: '+kind,(booking.listingTitle||'Your rental')+'. '+kind+'.',snap.id);
        queued++;
      }
      return {queued};
    }
    D.fail(404,'Unknown lender market action.');
  }
  return {execute};
}
module.exports={actions,createLenderMarket,ACCEPTANCE_FEE_CENTS,TRANSACTION_FEE_BASIS_POINTS,quoteFor,refundFor,transactionFeeCents};
