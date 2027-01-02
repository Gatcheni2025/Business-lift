'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MARKETPLACE_RADIUS_KM,distanceKm,withinMarketplaceRadius,deliveryLimitKm}=require('./marketplace-radius');
test('Marketplace radius is a single 20 km constant',()=>{
 assert.equal(MARKETPLACE_RADIUS_KM,20);
 assert.equal(deliveryLimitKm(6),6);
 assert.equal(deliveryLimitKm(25),20);
 assert.equal(deliveryLimitKm(0),20);
});
test('Haversine keeps shops inside 20 km and rejects anything beyond it',()=>{
 const shop={lat:-29.7402,lng:30.992};
 assert(distanceKm(shop.lat,shop.lng,shop.lat,shop.lng)<0.01);
 assert(withinMarketplaceRadius(shop.lat,shop.lng,-29.78,31.02));
 // About 15 km north is inside the new limit; about 25 km north is not.
 const inside={lat:shop.lat+15/111.32,lng:shop.lng};
 const outside={lat:shop.lat+25/111.32,lng:shop.lng};
 assert(distanceKm(shop.lat,shop.lng,inside.lat,inside.lng)>10);
 assert(distanceKm(shop.lat,shop.lng,inside.lat,inside.lng)<20);
 assert(withinMarketplaceRadius(shop.lat,shop.lng,inside.lat,inside.lng));
 assert(distanceKm(shop.lat,shop.lng,outside.lat,outside.lng)>20);
 assert.equal(withinMarketplaceRadius(shop.lat,shop.lng,outside.lat,outside.lng),false);
 assert.equal(withinMarketplaceRadius(shop.lat,shop.lng,-26.2041,28.0473),false);
 assert(distanceKm(shop.lat,shop.lng,-26.2041,28.0473)>400);
});
