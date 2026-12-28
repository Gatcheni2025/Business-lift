import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/markets.dart';
void main(){
 test('only South Africa can pay, including unknown market fallback',(){
  expect(markets.keys.where(canShop),['ZA']);
  expect(canShop(''),isFalse);
  expect(canShop('XX'),isFalse);
  expect(markets['BW']!.$2,'BWP');
 });
 test('estimates preserve the source amount on invalid FX',(){
  expect(estimatedPrice(49900,'BWP',0.75),'≈ BWP 374.25');
  for(final value in [null,double.nan,double.infinity,0,-1]){
   expect(estimatedPrice(49900,'BWP',value),'ZAR 499.00');
  }
 });
}
