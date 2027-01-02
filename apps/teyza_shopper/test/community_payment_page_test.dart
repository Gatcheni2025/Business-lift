import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/community_payment_page.dart';
void main(){
 test('server quote binds item, purpose, days, exact ZAR cents and the flat R15 fee',(){
  final q=<String,dynamic>{'purpose':'rent','itemId':'fixture','days':2,'currency':'ZAR','subtotalCents':30000,'teyzaFeeCents':1500,'totalCents':30000,'ownerReceivableCents':28500};
  expect(validCommunityQuote(q,purpose:'rent',id:'fixture',days:2),true);
  for(final bad in [{'currency':'USD'},{'totalCents':1},{'teyzaFeeCents':3000},{'ownerReceivableCents':1},{'itemId':'other'},{'days':1}]){
   expect(validCommunityQuote({...q,...bad},purpose:'rent',id:'fixture',days:2),false);
  }
  expect(validCommunityQuote({...q,'purpose':'listing','days':1,'subtotalCents':1500,'teyzaFeeCents':0,'totalCents':1500,'ownerReceivableCents':0},purpose:'listing',id:'fixture',days:1),true);
 });
 test('approved sale and rental rows are distinct item pins; never verified-business badges',(){
  final row=<String,dynamic>{'id':'00000000-0000-4000-8000-000000000001','title':'Cordless drill','description':'Used, good condition','category':'Tools','area':'Durban','kind':'lend','condition':'used','cents':3000,'lat':-29.81,'lng':31.01,'approximate':true,'bookable':false,'orderable':false};
  final sale={...row,'id':'00000000-0000-4000-8000-000000000002','kind':'sell'};
  String? opened;
  final items=communityHomeMapItems([row,sale,{...row,'approximate':false}],(id)=>opened=id);
  expect(items.length,2);expect(items.every((x)=>x.communityItem&&!x.verified),true);
  expect(filterNearbyMapBusinesses(items,const LatLng(-29.8,31),3).length,2);
  expect(items.first.price,'R30.00 / day');expect(items.last.price,'R30.00');
  items.first.onProfile();expect(opened,row['id']);
 });
 test('only official secure Paystack checkout may be opened',(){
  expect(safePaystackCheckout('https://checkout.paystack.com/abc'),isNotNull);
  for(final u in ['https://checkout.fixture.invalid/a','https://checkout.paystack.com.evil.test/a','http://checkout.paystack.com/a','https://user@checkout.paystack.com/a','https://checkout.paystack.com:8080/a']){
   expect(safePaystackCheckout(u),isNull);
  }
 });
}
