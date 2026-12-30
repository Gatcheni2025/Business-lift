import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_trust.dart';
void main(){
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
