'use strict';
// Dedicated VPS commerce policy. Verified auth, database locks and verified payment
// are required at the gateway. This module does not itself persist or publish orders.
const DELIVERY_CENTS=3700;
const fail=(status,message)=>Object.assign(new Error(message),{status});
function fulfilmentFee(mode){
 if(mode==='collection')return 0;
 if(mode==='delivery')return DELIVERY_CENTS;
 throw fail(400,'Choose collection or local delivery.');
}
function quoteLocalOrder({items,products,mode,pickupEnabled,deliveryEnabled,withinServiceArea}){
 const fee=fulfilmentFee(mode);
 if(mode==='collection'?pickupEnabled!==true:deliveryEnabled!==true||withinServiceArea!==true)throw fail(409,'Fulfilment unavailable.');
 if(!Array.isArray(items)||!items.length||items.length>40||!Array.isArray(products))throw fail(400,'Choose products.');
 const seen=new Set(),rows=[];
 for(const item of items){
  if(!item||typeof item.id!=='string'||seen.has(item.id)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>99)throw fail(400,'Invalid quantity or product.');
  seen.add(item.id);
  const p=products.find(p=>p.id===item.id);
  if(!p||p.published!==true||!Number.isSafeInteger(p.priceCents)||p.priceCents<1||!Number.isSafeInteger(p.stock)||p.stock<item.quantity)throw fail(409,'Stock or price changed.');
  rows.push({id:p.id,name:p.name,quantity:item.quantity,priceCents:p.priceCents});
 }
 const subtotalCents=rows.reduce((n,p)=>n+p.quantity*p.priceCents,0),totalCents=subtotalCents+fee;
 if(!Number.isSafeInteger(totalCents)||totalCents<1||totalCents>5000000)throw fail(400,'Order total is outside the supported range.');
 return {items:rows,mode,subtotalCents,deliveryFeeCents:fee,totalCents,currency:'ZAR'};
}
function nextOrderStatus(order,actor,next){
 if(!order||!['collection','delivery'].includes(order.mode)||!actor||typeof actor.id!=='string'||!actor.id)throw fail(400,'Invalid order.');
 const seller=actor.kind==='seller'&&actor.id===order.registrationId;
 const shopper=actor.kind==='shopper'&&actor.id===order.shopperUid;
 if(!seller&&!(shopper&&order.status==='requested'&&next==='cancelled'))throw fail(403,'Order access denied.');
 const transitions={requested:['confirmed','cancelled'],confirmed:['preparing','cancelled'],preparing:order.mode==='delivery'?['out_for_delivery','cancelled']:['ready','cancelled'],ready:['completed','cancelled'],out_for_delivery:['completed'],completed:[],cancelled:[]};
 if(!(transitions[order.status]||[]).includes(next))throw fail(409,'Order changed; refresh before updating.');
 if(['card_online','paystack'].includes(order.paymentMethod)&&['preparing','ready','out_for_delivery','completed'].includes(next)&&order.paymentStatus!=='paid')throw fail(409,'Wait for independently verified live payment.');
 return {status:next,requiresStockReservation:next==='confirmed',requiresStockRelease:next==='cancelled'&&order.reserved===true,refundReviewRequired:next==='cancelled'&&order.paymentStatus==='paid'};
}
module.exports={DELIVERY_CENTS,fulfilmentFee,quoteLocalOrder,nextOrderStatus};
