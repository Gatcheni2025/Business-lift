import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/community_public_browse.dart';
void main(){
 test('nearby public projection omits malformed, distant, duplicate or transactional items',(){
  final row=<String,dynamic>{'id':'00000000-0000-4000-8000-000000000001','title':'Fixture drill','description':'Fictional','category':'Tools','area':'Durban','kind':'lend','condition':'used','cents':3000,'lat':-29.81,'lng':31.01,'approximate':true,'bookable':false,'orderable':false};
  final result=publicNearbyRows([row,row,{...row,'id':'00000000-0000-4000-8000-000000000002','lat':-27.1},{...row,'id':'00000000-0000-4000-8000-000000000003','bookable':true}],const LatLng(-29.8,31),3);
  expect(result,[row]);
 });
}
