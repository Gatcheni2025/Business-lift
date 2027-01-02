'use strict';
// Borrower–lender chat opens only after a Paystack-verified booking.
// Each thread is tied to that booking. Client claims of payment are ignored.
const D=require('./domain');
const availability=require('./lender-availability');
const {publicUrl}=require('./public-base-url');
const TRANSACTION_FEE_BASIS_POINTS=1200;
function transactionFeeCents(amountCents){
  return Math.round((amountCents*TRANSACTION_FEE_BASIS_POINTS)/10000);
}
const actions=new Set([
  'lender_listing_save','lender_booking_verify','lender_chat_access',
  'lender_chat_open','lender_chat_read','lender_chat_send',
  'lender_booking_complete','lender_rate','lender_booking_list',
  'lender_extension_quote','lender_extension_request','lender_extension_decide',
  'lender_extension_checkout','lender_extension_verify',
  'lender_calendar_block','lender_availability'
]);
const day=value=>{
  const text=D.text(value,'date',10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text)||Number.isNaN(Date.parse(text+'T00:00:00Z')))D.fail(422,'Choose a valid date.');
  return text;
};
const dayCount=(from,to)=>{
  const days=Math.round((Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000);
  if(!Number.isInteger(days)||days<1)D.fail(422,'Choose an end date after the current booking.');
  return days;
};
const overlaps=(start,end,otherStart,otherEnd)=>start<=otherEnd&&otherStart<=end;
const addDays=(value,days)=>new Date(Date.parse(value+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
const paid=status=>status==='paid'||status==='test_paid';
const listingId=value=>{
  const id=D.text(value,'listing',80);
  if(!/^[A-Za-z0-9_-]{8,80}$/.test(id))D.fail(422,'Choose a valid listing.');
  return id;
};
function createLenderChat({db,clock=Date.now,rate=async()=>{},getSecret=()=>'',send=fetch}){
  async function notify(uid,title,body,bookingId){
    const id=('n'+clock().toString(36)+Math.random().toString(36).slice(2,8)).slice(0,40);
    await doc('teyzaSellerNotifications/'+uid+'/items/'+id).set({title,body,read:false,createdAt:clock(),target:'lender-booking',bookingId});
  }
  async function queueMail(to,subject,body,bookingId){
    if(typeof to!=='string'||!to.includes('@'))return;
    const id=('m'+clock().toString(36)+bookingId).replace(/[^A-Za-z0-9]/g,'').slice(0,60);
    await doc('teyzaLenderOutboundEmail/'+id).set({recipient:to,subject,body,bookingId,status:'queued',createdAt:clock()});
  }
  async function listingBookings(listingId){
    const rows=await db.collection('teyzaLenderBookings').where('listingId','==',listingId).limit(80).get();
    return rows.docs.map(x=>({id:x.id,...x.data()}));
  }
  function extensionOpen(booking,newEndDate){
    if(!paid(booking.paymentStatus)||booking.status==='cancelled')D.fail(409,'Only an active paid booking can be extended.');
    if(booking.status==='completed')D.fail(409,'This booking has ended. Chat stays open, but the booking cannot be extended.');
    if(!booking.endDate||!booking.dailyRateCents)D.fail(409,'This booking has no rental dates to extend.');
    if(newEndDate<=booking.endDate)D.fail(422,'Choose a new end date after the current booking.');
    const extraDays=dayCount(booking.endDate,newEndDate);
    const extraRentalCents=extraDays*booking.dailyRateCents;
    const feeCents=transactionFeeCents(extraRentalCents);
    return {extraDays,extraRentalCents,transactionFeeCents:feeCents,acceptanceFeeCents:0,
      extraCents:extraRentalCents+feeCents,lenderShareCents:extraRentalCents,extensionStart:addDays(booking.endDate,1)};
  }
  async function assertAvailable(booking,newEndDate){
    const quote=extensionOpen(booking,newEndDate);
    const others=await listingBookings(booking.listingId);
    await availability.assertOpen(db,booking.listingId,quote.extensionStart,newEndDate,booking.id);
    return quote;
  }
  const doc=path=>db.doc(path);
  const read=async path=>{const snap=await doc(path).get();return snap.exists?snap.data():null;};
  async function paystack(reference){
    const key=getSecret();
    if(!/^sk_(test|live)_/.test(key||''))D.fail(503,'Paystack is not configured for lender bookings.');
    let response;
    try{
      response=await send('https://api.paystack.co/transaction/verify/'+encodeURIComponent(reference),{
        method:'GET',headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(15000)
      });
    }catch(_){D.fail(503,'Paystack is temporarily unavailable. Try again.');}
    const payload=await response.json().catch(()=>null);
    if(!response.ok||payload?.status!==true||!payload.data)D.fail(503,'Paystack could not confirm the transaction. Try again.');
    return {data:payload.data,environment:key.startsWith('sk_live_')?'live':'test'};
  }
  async function paidBooking(bookingId,uid){
    const booking=await read('teyzaLenderBookings/'+D.id(bookingId));
    if(!booking||![booking.borrowerUid,booking.lenderUid].includes(uid))D.fail(403,'Booking access denied.');
    if(!paid(booking.paymentStatus))D.fail(403,'Chat opens after booking and verified payment.');
    return booking;
  }
  async function execute(auth,action,data={}){
    const uid=D.id(auth.uid);
    if(action==='lender_listing_save'){
      const id=listingId(data.listingId);
      const title=D.text(data.title,'listing title',120);
      const existing=await read('teyzaLenderListings/'+id);
      if(existing&&existing.lenderUid!==uid)D.fail(403,'Only the lender can update this listing.');
      const dailyRateCents=Number.isInteger(data.dailyRateCents)&&data.dailyRateCents>0?data.dailyRateCents:(existing?.dailyRateCents||null);
      const lateFeeCentsPerDay=Number.isInteger(data.lateFeeCentsPerDay)&&data.lateFeeCentsPerDay>=0
        ?data.lateFeeCentsPerDay
        :(Number.isInteger(existing?.lateFeeCentsPerDay)?existing.lateFeeCentsPerDay:dailyRateCents);
      const deliveryCents=Number.isInteger(data.deliveryCents)&&data.deliveryCents>=0
        ?data.deliveryCents
        :(Number.isInteger(existing?.deliveryCents)?existing.deliveryCents:0);
      await doc('teyzaLenderListings/'+id).set({
        ...(existing||{}),
        lenderUid:uid,title,kind:'lend',updatedAt:clock(),
        dailyRateCents,lateFeeCentsPerDay,deliveryCents,lenderEmail:typeof auth.email==='string'?auth.email:'',
        rating:existing?.rating??null,ratingCount:existing?.ratingCount??0,ratingTotal:existing?.ratingTotal??0
      });
      return {saved:true,listingId:id,dailyRateCents,lateFeeCentsPerDay,deliveryCents};
    }
    if(action==='lender_calendar_block'){
      const id=listingId(data.listingId);
      const listing=await read('teyzaLenderListings/'+id);
      if(!listing||listing.lenderUid!==uid)D.fail(403,'Only the lender can block dates.');
      const next=availability.applyBlock(listing,data);
      await doc('teyzaLenderListings/'+id).update({...next,updatedAt:clock()});
      return next;
    }
    if(action==='lender_availability'){
      return availability.calendarFor(db,listingId(data.listingId));
    }
    if(action==='lender_booking_verify'){
      await rate(uid,'lender-booking-verify',20,3600000);
      const id=listingId(data.listingId);
      const reference=D.text(data.reference,'Paystack reference',80);
      if(!/^[A-Za-z0-9.=_-]{6,80}$/.test(reference))D.fail(422,'Check the Paystack reference.');
      const listing=await read('teyzaLenderListings/'+id);
      if(!listing?.lenderUid)D.fail(404,'This lender listing is not ready for chat.');
      if(listing.lenderUid===uid)D.fail(422,'A lender cannot book their own item.');
      const verified=await paystack(reference);
      if(verified.data.status!=='success'||verified.data.reference!==reference)
        D.fail(409,'Paystack has not confirmed this payment.');
      if(data.startDate&&data.endDate)await availability.assertOpen(db,id,day(data.startDate),day(data.endDate));
      const bookingId=('LB'+reference.replace(/[^A-Za-z0-9]/g,'')).slice(0,80);
      const status=verified.environment==='test'?'test_paid':'paid';
      const ref=doc('teyzaLenderBookings/'+bookingId);
      await db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(snap.exists){
          const row=snap.data();
          if(row.borrowerUid!==uid||row.listingId!==id||row.paymentReference!==reference)
            D.fail(409,'This payment is already linked to another booking.');
          return;
        }
        const startDate=data.startDate?day(data.startDate):null;
        const endDate=data.endDate?day(data.endDate):null;
        const dailyRateCents=Number.isInteger(listing.dailyRateCents)?listing.dailyRateCents:null;
        const days=startDate&&endDate?Math.round((Date.parse(endDate+'T00:00:00Z')-Date.parse(startDate+'T00:00:00Z'))/86400000)+1:null;
        const rentalCents=days&&dailyRateCents?days*dailyRateCents:null;
        const lateFeeCentsPerDay=Number.isInteger(listing.lateFeeCentsPerDay)?listing.lateFeeCentsPerDay:dailyRateCents;
        tx.set(ref,{
          borrowerUid:uid,lenderUid:listing.lenderUid,listingId:id,listingTitle:listing.title||'Rental',
          borrowerEmail:typeof auth.email==='string'?auth.email:'',lenderEmail:listing.lenderEmail||'',
          paymentReference:reference,paymentStatus:status,status:'active',
          startDate,endDate,days,dailyRateCents,rentalCents,lateFeeCentsPerDay,deliveryFeeCents:0,
          amountCents:Number.isInteger(verified.data.amount)?verified.data.amount:null,
          extensions:[],invoices:[{
            number:'TZ-L-'+bookingId,kind:'booking',amountCents:Number.isInteger(verified.data.amount)?verified.data.amount:null,
            endDate,paymentReference:reference,paidAt:clock()
          }],
          createdAt:clock(),updatedAt:clock()
        });
      });
      return {bookingId,paymentStatus:status,chatUnlocked:true};
    }
    if(action==='lender_chat_access'){
      const id=listingId(data.listingId);
      const listing=await read('teyzaLenderListings/'+id);
      if(!listing?.lenderUid)return {unlocked:false,hint:'Chat opens after booking & payment'};
      const rows=await db.collection('teyzaLenderBookings').where('listingId','==',id).limit(40).get();
      const booking=rows.docs.map(x=>({id:x.id,...x.data()})).find(row=>
        paid(row.paymentStatus)&&(row.borrowerUid===uid||row.lenderUid===uid));
      return booking
        ?{unlocked:true,bookingId:booking.id,hint:''}
        :{unlocked:false,hint:'Chat opens after booking & payment'};
    }
    if(action==='lender_chat_open'){
      const booking=await paidBooking(data.bookingId,uid);
      const threadId=D.id(data.bookingId);
      const ref=doc('teyzaLenderChats/'+threadId);
      await db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(snap.exists)return;
        tx.set(ref,{
          bookingId:threadId,listingId:booking.listingId,borrowerUid:booking.borrowerUid,lenderUid:booking.lenderUid,
          members:[booking.borrowerUid,booking.lenderUid],title:booking.listingTitle||'Rental',
          lastMessage:'',messageCount:0,updatedAt:clock()
        });
      });
      return {threadId,bookingId:threadId};
    }
    if(action==='lender_chat_read'||action==='lender_chat_send'){
      const threadId=D.id(data.threadId);
      const thread=await read('teyzaLenderChats/'+threadId);
      if(!thread||!thread.members?.includes(uid)||thread.bookingId!==threadId)
        D.fail(403,'Chat access denied.');
      await paidBooking(thread.bookingId,uid);
      if(action==='lender_chat_send'){
        await rate(uid,'lender-chat',30,60000);
        const message=D.text(data.message,'message',1000);
        const messageId=D.id(data.messageId);
        const ref=doc('teyzaLenderChats/'+threadId);
        await db.runTransaction(async tx=>{
          const snap=await tx.get(ref);
          const current=snap.exists?snap.data():null;
          if(!current||!current.members?.includes(uid))D.fail(403,'Chat access denied.');
          const entry=ref.collection('messages').doc(messageId);
          const existing=await tx.get(entry);
          if(existing.exists)return;
          tx.set(entry,{senderUid:uid,text:message,createdAt:clock(),sequence:(current.messageCount||0)+1});
          tx.update(ref,{lastMessage:message,messageCount:(current.messageCount||0)+1,updatedAt:clock()});
        });
      }
      const messages=await doc('teyzaLenderChats/'+threadId).collection('messages').orderBy('sequence','desc').limit(60).get();
      return {threadId,bookingId:threadId,messages:messages.docs.map(x=>({id:x.id,...x.data()})).reverse()};
    }
    if(action==='lender_booking_complete'){
      const booking=await paidBooking(data.bookingId,uid);
      if(booking.lenderUid!==uid)D.fail(403,'Only the lender can complete this booking.');
      await doc('teyzaLenderBookings/'+D.id(data.bookingId)).update({status:'completed',updatedAt:clock()});
      return {completed:true};
    }
    if(action==='lender_rate'){
      const booking=await paidBooking(data.bookingId,uid);
      if(booking.borrowerUid!==uid)D.fail(403,'Only the borrower can rate this lender.');
      if(booking.status!=='completed')D.fail(409,'Rate the lender after the booking is completed.');
      const stars=data.stars;
      if(!Number.isInteger(stars)||stars<1||stars>5)D.fail(422,'Choose a rating from one to five stars.');
      const review=typeof data.review==='string'?data.review.trim().slice(0,400):'';
      const listingRef=doc('teyzaLenderListings/'+booking.listingId);
      const ratingRef=doc('teyzaLenderRatings/'+booking.lenderUid+'/borrowers/'+uid);
      return db.runTransaction(async tx=>{
        const [listingSnap,oldSnap]=await Promise.all([tx.get(listingRef),tx.get(ratingRef)]);
        const listing=listingSnap.exists?listingSnap.data():null;
        if(!listing)D.fail(404,'Listing unavailable.');
        const old=oldSnap.exists?oldSnap.data():null;
        const count=(Number.isInteger(listing.ratingCount)?listing.ratingCount:0)+(old?0:1);
        const total=(Number.isInteger(listing.ratingTotal)?listing.ratingTotal:0)-(old?.stars||0)+stars;
        tx.set(ratingRef,{borrowerUid:uid,lenderUid:booking.lenderUid,bookingId:booking.bookingId||data.bookingId,stars,review,updatedAt:clock()});
        tx.update(listingRef,{ratingCount:count,ratingTotal:total,rating:total/count});
        return {saved:true,rating:total/count,ratingCount:count};
      });
    }
    if(action==='lender_booking_list'){
      const field=data.asLender===true?'lenderUid':'borrowerUid';
      const rows=await db.collection('teyzaLenderBookings').where(field,'==',uid).limit(40).get();
      return {bookings:rows.docs.map(x=>({id:x.id,...x.data()})).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))};
    }
    if(action==='lender_extension_quote'){
      const booking=await paidBooking(data.bookingId,uid);
      if(booking.borrowerUid!==uid)D.fail(403,'Only the borrower can extend this booking.');
      const quote=await assertAvailable({...booking,id:D.id(data.bookingId)},day(data.newEndDate));
      return {...quote,dailyRateCents:booking.dailyRateCents,deliveryFeeCents:0,currentEndDate:booking.endDate,newEndDate:day(data.newEndDate)};
    }
    if(action==='lender_extension_request'){
      const bookingId=D.id(data.bookingId);
      const booking=await paidBooking(bookingId,uid);
      if(booking.borrowerUid!==uid)D.fail(403,'Only the borrower can extend this booking.');
      const newEndDate=day(data.newEndDate);
      const quote=await assertAvailable({...booking,id:bookingId},newEndDate);
      const extensions=Array.isArray(booking.extensions)?booking.extensions:[];
      if(extensions.some(row=>['pending','approved'].includes(row.status)))D.fail(409,'An extension is already waiting.');
      const extension={id:'EX'+clock().toString(36),newEndDate,extraDays:quote.extraDays,extraRentalCents:quote.extraRentalCents,
        transactionFeeCents:quote.transactionFeeCents,acceptanceFeeCents:0,extraCents:quote.extraCents,
        lenderShareCents:quote.lenderShareCents,deliveryFeeCents:0,status:'pending',requestedAt:clock()};
      await doc('teyzaLenderBookings/'+bookingId).update({extensions:[...extensions,extension],updatedAt:clock()});
      await notify(booking.lenderUid,'Extension requested',(booking.listingTitle||'A rental')+' · new end date '+newEndDate,bookingId);
      await queueMail(booking.lenderEmail,'Teyza extension request',
        'A borrower asked to extend '+(booking.listingTitle||'a rental')+' until '+newEndDate+'. Extra cost R'+(quote.extraCents/100).toFixed(2)+'. Delivery is not charged again. Open Teyza to approve or decline.',bookingId);
      return {requested:true,extension};
    }
    if(action==='lender_extension_decide'){
      const bookingId=D.id(data.bookingId);
      const booking=await paidBooking(bookingId,uid);
      if(booking.lenderUid!==uid)D.fail(403,'Only the lender can approve or decline an extension.');
      const decision=data.decision==='approve'?'approved':data.decision==='decline'?'declined':null;
      if(!decision)D.fail(422,'Approve or decline the extension.');
      const extensions=Array.isArray(booking.extensions)?[...booking.extensions]:[];
      const index=extensions.findIndex(row=>row.id===data.extensionId&&row.status==='pending');
      if(index<0)D.fail(409,'That extension request is no longer waiting.');
      if(decision==='approved')await assertAvailable({...booking,id:bookingId},extensions[index].newEndDate);
      extensions[index]={...extensions[index],status:decision,decidedAt:clock()};
      await doc('teyzaLenderBookings/'+bookingId).update({extensions,updatedAt:clock()});
      await notify(booking.borrowerUid,decision==='approved'?'Extension approved':'Extension declined',
        decision==='approved'?'Pay the extra rental cost to update the end date.':'The lender declined the new end date.',bookingId);
      await queueMail(booking.borrowerEmail,decision==='approved'?'Teyza extension approved':'Teyza extension declined',
        decision==='approved'
          ?'Your lender approved the extension until '+extensions[index].newEndDate+'. Pay the difference in Teyza. The end date changes only after payment is verified.'
          :'Your lender declined the extension request. The current booking dates stay the same.',bookingId);
      return {decision,extension:extensions[index]};
    }
    if(action==='lender_extension_checkout'){
      const bookingId=D.id(data.bookingId);
      const booking=await paidBooking(bookingId,uid);
      if(booking.borrowerUid!==uid)D.fail(403,'Only the borrower can pay for an extension.');
      const extension=(booking.extensions||[]).find(row=>row.id===data.extensionId&&row.status==='approved');
      if(!extension)D.fail(409,'The lender must approve the extension before payment.');
      await assertAvailable({...booking,id:bookingId},extension.newEndDate);
      if(typeof auth.email!=='string'||!auth.email.includes('@'))D.fail(422,'Verify an email before paying.');
      const key=getSecret();
      if(!/^sk_(test|live)_/.test(key||''))D.fail(503,'Paystack is not configured for lender bookings.');
      const payout=await read('teyzaSellerPayouts/'+booking.lenderUid);
      if(!payout?.code||payout.enabled!==true)D.fail(409,'The lender payout account must be linked before this extension can be paid.');
      const reference='TLX-'+bookingId.slice(0,12)+'-'+extension.id;
      let response;
      try{
        response=await send('https://api.paystack.co/transaction/initialize',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
          body:JSON.stringify({email:auth.email.toLowerCase(),amount:extension.extraCents,currency:'ZAR',reference,
            subaccount:payout.code,transaction_charge:extension.transactionFeeCents||0,bearer:'account',channels:['card','eft'],
            callback_url:publicUrl('/order-payment-return.html')}),
          signal:AbortSignal.timeout(15000)});
      }catch(_){D.fail(503,'Paystack is temporarily unavailable. Try again.');}
      const payload=await response.json().catch(()=>null);
      const url=payload?.data?.authorization_url;
      if(!response.ok||payload?.status!==true||typeof url!=='string'||!url.startsWith('https://checkout.paystack.com/'))
        D.fail(503,'Paystack could not start the extension payment.');
      const extensions=booking.extensions.map(row=>row.id===extension.id?{...row,paymentReference:reference}:row);
      await doc('teyzaLenderBookings/'+bookingId).update({extensions,updatedAt:clock()});
      return {reference,checkoutUrl:url,amountCents:extension.extraCents,paymentEnvironment:key.startsWith('sk_live_')?'live':'test'};
    }
    if(action==='lender_extension_verify'){
      const bookingId=D.id(data.bookingId);
      const booking=await paidBooking(bookingId,uid);
      if(booking.borrowerUid!==uid&&booking.lenderUid!==uid)D.fail(403,'Booking access denied.');
      const extension=(booking.extensions||[]).find(row=>row.id===data.extensionId);
      if(!extension||extension.status!=='approved'||!extension.paymentReference)D.fail(409,'No approved extension payment is waiting.');
      const verified=await paystack(extension.paymentReference);
      if(verified.data.status!=='success'||verified.data.reference!==extension.paymentReference||verified.data.amount!==extension.extraCents)
        D.fail(409,'Paystack has not confirmed the extension payment.');
      await assertAvailable({...booking,id:bookingId},extension.newEndDate);
      const extensions=booking.extensions.map(row=>row.id===extension.id?{...row,status:'paid',paidAt:clock()}:row);
      const invoice={number:'TZ-LX-'+extension.id,kind:'extension',amountCents:extension.extraCents,
        extraRentalCents:extension.extraRentalCents,transactionFeeCents:extension.transactionFeeCents||0,acceptanceFeeCents:0,
        lenderShareCents:extension.lenderShareCents,endDate:extension.newEndDate,
        paymentReference:extension.paymentReference,paidAt:clock(),deliveryFeeCents:0};
      await doc('teyzaLenderBookings/'+bookingId).update({
        extensions,endDate:extension.newEndDate,invoices:[...(booking.invoices||[]),invoice],updatedAt:clock()
      });
      return {paid:true,endDate:extension.newEndDate,invoice};
    }
    D.fail(404,'Unknown lender chat action.');
  }
  async function confirmWebhook(reference){
    const rows=await db.collection('teyzaLenderBookings').limit(200).get();
    for(const snap of rows.docs){
      const booking=snap.data();
      const extension=(booking.extensions||[]).find(row=>row.paymentReference===reference&&row.status==='approved');
      if(!extension)continue;
      const verified=await paystack(reference);
      if(verified.data.status!=='success'||verified.data.reference!==reference||verified.data.amount!==extension.extraCents)
        return {accepted:true,pendingReview:true};
      await assertAvailable({...booking,id:snap.id},extension.newEndDate);
      const extensions=booking.extensions.map(row=>row.id===extension.id?{...row,status:'paid',paidAt:clock()}:row);
      await doc('teyzaLenderBookings/'+snap.id).update({extensions,endDate:extension.newEndDate,updatedAt:clock()});
      return {accepted:true,paid:true};
    }
    return {accepted:true};
  }
  return {execute,confirmWebhook};
}
module.exports={actions,createLenderChat,paid};
