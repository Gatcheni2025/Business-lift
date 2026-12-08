import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/local_sponsored_discovery.dart';
void main(){
 final now=DateTime(2026,12,8);
 const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
 Map<String,dynamic> row(String type)=>{'id':id,'shopId':'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb','source':'vps_verified','sponsored':true,'title':'Local promotion','endsAt':now.add(const Duration(days:1)).millisecondsSinceEpoch,'imageUrl':'https://teyza.co.za/api/commerce/v1/ad-image?id=$id','publicationState':'published','campaignType':type};
 test('both approved VPS campaign types are accepted; pending and withdrawn never display',(){
  expect(validVpsAd(row('paid_seller'),now),true);
  expect(validVpsAd(row('admin_promotion'),now),true);
  for(final type in ['paid_seller','admin_promotion']){
   for(final state in ['pending_review','paid_pending_publication','withdrawn','expired']){
    expect(validVpsAd({...row(type),'publicationState':state},now),false);
   }
   expect(validVpsAd({...row(type),'endsAt':now.millisecondsSinceEpoch},now),false);
  }
  expect(validVpsAd({...row('admin_promotion'),'imageUrl':'https://example.invalid/image'},now),false);
  expect(validVpsAd(row('unknown'),now),false);
  expect(eligibleDiscoveryAds([row('paid_seller'),{...row('admin_promotion'),'publicationState':'pending_review'},row('admin_promotion')],now).length,2);
 });
}
