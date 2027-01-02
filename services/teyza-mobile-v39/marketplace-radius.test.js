'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MARKETPLACE_RADIUS_KM,distanceKm,withinMarketplaceRadius,deliveryLimitKm}=require('./marketplace-radius');
test('Marketplace radius is a single 10 km constant',()=>{
 assert.equal(MARKETPLACE_RADIUS_KM,10);
 assert.equal(deliveryLimitKm(6),6);
 assert.equal(deliveryLimitKm(25),10);
 assert.equal(deliveryLimitKm(0),10);
});
test('Haversine keeps a KwaMashu shop inside 10 km and rejects a distant city',()=>{
 const shop={lat:-29.7402,lng:30.992};
 assert(distanceKm(shop.lat,shop.lng,shop.lat,shop.lng)<0.01);
 assert(withinMarketplaceRadius(shop.lat,shop.lng,-29.78,31.02));
 assert.equal(withinMarketplaceRadius(shop.lat,shop.lng,-26.2041,28.0473),false);
 assert(distanceKm(shop.lat,shop.lng,-26.2041,28.0473)>400);
});
