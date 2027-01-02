'use strict';
// Availability is the only limit on a booking or extension.
// Lenders block single dates or ranges. Paid bookings occupy their dates.
const D=require('./domain');
const DATE=/^\d{4}-\d{2}-\d{2}$/;
function day(value){
  const text=D.text(value,'date',10);
  if(!DATE.test(text)||Number.isNaN(Date.parse(text+'T00:00:00Z')))D.fail(422,'Choose a valid date.');
  return text;
}
function addDays(value,days){
  return new Date(Date.parse(value+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
}
function eachDate(start,end){
  if(end<start)D.fail(422,'Choose an end date on or after the start date.');
  const dates=[];
  for(let cursor=start;cursor<=end;cursor=addDays(cursor,1)){
    dates.push(cursor);
    if(dates.length>3660)D.fail(422,'Choose a shorter unavailable range.');
  }
  return dates;
}
function blockedDates(listing){
  const dates=new Set(Array.isArray(listing?.blockedDates)?listing.blockedDates.filter(value=>DATE.test(value)):[]);
  for(const range of Array.isArray(listing?.blockedRanges)?listing.blockedRanges:[]){
    if(!DATE.test(range?.start)||!DATE.test(range?.end)||range.end<range.start)continue;
    for(const date of eachDate(range.start,range.end))dates.add(date);
  }
  return dates;
}
function overlaps(start,end,otherStart,otherEnd){
  return start<=otherEnd&&otherStart<=end;
}
function bookingOccupies(row,ignoreId){
  return row&&row.id!==ignoreId&&(row.paymentStatus==='paid'||row.paymentStatus==='test_paid')&&row.status!=='cancelled'&&row.startDate&&row.endDate;
}
async function listingBookings(db,listingId){
  const rows=await db.collection('teyzaLenderBookings').where('listingId','==',listingId).limit(500).get();
  return rows.docs.map(snap=>({id:snap.id,...snap.data()}));
}
async function calendarFor(db,listingId){
  const snap=await db.doc('teyzaLenderListings/'+listingId).get();
  const listing=snap.exists?snap.data():null;
  if(!listing)D.fail(404,'Listing unavailable.');
  const booked=[];
  for(const row of await listingBookings(db,listingId)){
    if(bookingOccupies(row))booked.push({startDate:row.startDate,endDate:row.endDate});
  }
  return {listingId,blockedDates:[...blockedDates(listing)].sort(),booked};
}
async function assertOpen(db,listingId,start,end,ignoreId){
  const snap=await db.doc('teyzaLenderListings/'+listingId).get();
  const listing=snap.exists?snap.data():null;
  if(!listing)D.fail(404,'Listing unavailable.');
  const blocked=blockedDates(listing);
  for(const date of eachDate(start,end)){
    if(blocked.has(date))D.fail(409,'Those dates include a day the lender marked unavailable.');
  }
  const clash=(await listingBookings(db,listingId)).some(row=>bookingOccupies(row,ignoreId)&&overlaps(start,end,row.startDate,row.endDate));
  if(clash)D.fail(409,'Those dates overlap another booking for this item.');
  return listing;
}
function applyBlock(listing,data){
  const blocked=data.blocked!==false;
  const dates=new Set(Array.isArray(listing.blockedDates)?listing.blockedDates:[]);
  let ranges=Array.isArray(listing.blockedRanges)?listing.blockedRanges.map(range=>({start:range.start,end:range.end})):[];
  if(data.startDate||data.endDate){
    const start=day(data.startDate),end=day(data.endDate||data.startDate);
    eachDate(start,end);
    if(blocked)ranges.push({start,end});
    else{
      ranges=ranges.filter(range=>range.start!==start||range.end!==end);
      for(const date of eachDate(start,end))dates.delete(date);
    }
  }else{
    const date=day(data.date);
    if(blocked)dates.add(date);else dates.delete(date);
  }
  return {blockedDates:[...dates].sort(),blockedRanges:ranges};
}
module.exports={day,addDays,eachDate,blockedDates,calendarFor,assertOpen,applyBlock};
