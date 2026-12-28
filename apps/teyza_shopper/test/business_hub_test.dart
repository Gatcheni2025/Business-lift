import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/business_hub.dart';

void main(){
 test('Margin, cent rounding and whole break-even units',(){
  expect(businessPrice(7500,25,10001),(price:10000,margin:25.0,units:5));
  expect(businessPrice(100,30,100).price,143);
  expect(businessPrice(100,0,100).units,isNull);
  expect(()=>businessPrice(100,100,0),throwsArgumentError);
 });
}
