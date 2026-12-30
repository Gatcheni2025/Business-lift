import 'package:geocoding/geocoding.dart' as geo;
import 'package:teyza_shopper/address188.dart' show matchesInput,streetLabel;
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_trust.dart';
void main(){
 test('ZA suggestion keeps unit number and suburb',(){
  final label=streetLabel(geo.Placemark(isoCountryCode:'ZA',subThoroughfare:'12',thoroughfare:'Sample Crescent',locality:'Durban',subLocality:'Avoca Hills'));
  expect(label,'12 Sample Crescent, Avoca Hills, Durban');
  expect(matchesInput('12 Sample Cres, Durban',label!),isTrue);
  expect(matchesInput('1 Sample Cres',label),isFalse);
  expect(matchesInput('12 Sample Cres, Pretoria',label),isFalse);
 });
 test('Reject foreign results and town-only matches',(){
   expect(streetLabel(geo.Placemark(isoCountryCode:'US',street:'12 Sample',locality:'Durban')),isNull);
   expect(streetLabel(geo.Placemark(isoCountryCode:'ZA',locality:'Durban')),isNull);
 });

 test('Require fresh accurate non-mocked fixes',(){
  expect(acceptableFix(20,false,20),isTrue);
  expect(acceptableFix(10,true,10),isFalse);
  expect(acceptableFix(10,false,121),isFalse);
  expect(acceptableFix(51,false,10),isFalse);
  expect(acceptableFix(double.nan,false,10),isFalse);
 });
 test('No session cannot start verification or publish',()async{
  for(final a in ['begin','publish','status']){
   await expectLater(marketCall(a,{}),throwsA(isA<MarketProblem>()));
  }
 });
}
