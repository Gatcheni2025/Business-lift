import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_promotion.dart';

void main(){
  const eligible={'reviewState':'approved','publicationState':'published','available':true,'promotionOffer':{'available':true,'sku':'teyza_item_boost_7d','priceCents':2900,'currency':'ZAR','days':7,'autoRenew':false,'qaOnly':true}};
  test('requires approved published item and exact one-off offer',(){
    expect(communityPromotionEligible(eligible),true);
    for(final x in [{'reviewState':'pending'},{'publicationState':'private'},{'available':false},{'promotionOffer':{'priceCents':100}}]){
      expect(communityPromotionEligible({...eligible,...x}),false);
    }
  });
  testWidgets('hidden for private review; approved fixture shows QA-only R29 offer, no purchase button',(t)async{
    Widget page(Map<String,dynamic> item,bool qa)=>MaterialApp(home:Scaffold(body:CommunityPromotionPanel(listing:item,qaPreview:qa)));
    await t.pumpWidget(page({...eligible,'reviewState':'pending'},true));expect(find.byType(OutlinedButton),findsNothing);
    await t.pumpWidget(page(eligible,false));expect(find.byType(OutlinedButton),findsNothing);
    await t.pumpWidget(page(eligible,true));await t.tap(find.byKey(const ValueKey('community-item-promote-qa')));await t.pumpAndSettle();
    expect(find.text('Promote your item'),findsOneWidget);
    expect(find.textContaining('No payment or live promotion'),findsOneWidget);
    expect(find.text('Close'),findsOneWidget);
  });
}
