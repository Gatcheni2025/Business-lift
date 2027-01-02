import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_items.dart';
import 'package:latlong2/latlong.dart';
void main(){
 test('condition and transaction kind are independent and unknown condition not mislabelled',(){
  const usedRent=CommunityRentalOffer(id:'r',title:'Drill',area:'Test',category:'Tools and garden equipment',dailyCents:10000,approximatePoint:LatLng(-29.8,31),condition:CommunityCondition.used);
  const newSale=CommunityRentalOffer(id:'s',title:'Drill',area:'Test',category:'Tools and garden equipment',dailyCents:60000,approximatePoint:LatLng(-29.8,31),condition:CommunityCondition.newItem,kind:CommunityListingKind.sell);
  const unknown=CommunityRentalOffer(id:'u',title:'Drill',area:'Test',category:'Tools and garden equipment',dailyCents:10000,approximatePoint:LatLng(-29.8,31));
  expect(communityOfferMatches(usedRent,kind:CommunityListingKind.lend,condition:CommunityCondition.used),true);
  expect(communityOfferMatches(newSale,kind:CommunityListingKind.lend,condition:CommunityCondition.newItem),false);
  expect(communityOfferMatches(newSale,kind:CommunityListingKind.sell,condition:CommunityCondition.newItem),true);
  expect(communityOfferMatches(unknown,condition:CommunityCondition.used),false);
  expect(communityOfferLabel(unknown),contains('Condition not specified'));
  expect(communityOfferPrice(usedRent),contains(' / day'));
  expect(communityOfferPrice(newSale),isNot(contains(' / day')));
 });
}
