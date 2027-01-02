'use strict';
// Nearby shopping and fulfilment share one hard limit. Sellers may choose a
// smaller delivery area, but never a larger one.
const MARKETPLACE_RADIUS_KM=10;
function distanceKm(lat1,lon1,lat2,lon2){
 if(![lat1,lon1,lat2,lon2].every(Number.isFinite))return Infinity;
 const toRad=value=>value*Math.PI/180;
 const dLat=toRad(lat2-lat1),dLon=toRad(lon2-lon1);
 const a=Math.sin(dLat/2)**2+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
 return 6371*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
function withinMarketplaceRadius(lat1,lon1,lat2,lon2,limitKm=MARKETPLACE_RADIUS_KM){
 return distanceKm(lat1,lon1,lat2,lon2)<=limitKm;
}
function deliveryLimitKm(sellerRadiusKm){
 const seller=Number.isInteger(sellerRadiusKm)&&sellerRadiusKm>0?sellerRadiusKm:MARKETPLACE_RADIUS_KM;
 return Math.min(seller,MARKETPLACE_RADIUS_KM);
}
module.exports={MARKETPLACE_RADIUS_KM,distanceKm,withinMarketplaceRadius,deliveryLimitKm};
