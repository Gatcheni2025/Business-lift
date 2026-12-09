import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/local_sponsored_discovery.dart';
void main(){
 test('independent Admin campaign needs no shop, seller campaigns still do',(){
  final ad=<String,dynamic>{'source':'vps_verified','sponsored':true,'id':'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa','shopId':null,'title':'Special offer','businessName':'Independent advertiser','endsAt':DateTime(2030).millisecondsSinceEpoch,'publicationState':'published','campaignType':'admin_promotion','destinationType':'advertisement','imageUrl':'https://teyza.co.za/api/commerce/v1/ad-image?id=aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'};
  final now=DateTime(2026,12,9);
  expect(validVpsAd(ad,now),true);
  expect(validVpsAd({...ad,'campaignType':'paid_seller'},now),false);
  expect(validVpsAd({...ad,'publicationState':'pending_review'},now),false);
  expect(validVpsAd({...ad,'destinationType':'business'},now),false);
 });
}
