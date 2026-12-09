import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/local_sponsored_discovery.dart';
void main(){
 test('six category themes with legacy fallback and left-image food layouts',(){
  expect(teyzaAdTemplates.length,6);
  expect(teyzaAdTemplate(null),teyzaAdTemplate('classic_teyza'));
  expect(teyzaAdTemplate('unrecognized'),teyzaAdTemplate('classic_teyza'));
  expect(teyzaAdTemplate('food_dark').$6,true);
  expect(teyzaAdTemplate('food_bright').$6,true);
  expect(teyzaAdTemplate('corporate_blue').$6,false);
  expect(teyzaAdTemplates.values.map((v)=>v.$1).toSet().length,6);
 });
}
