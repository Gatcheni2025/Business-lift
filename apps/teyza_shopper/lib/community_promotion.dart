import 'package:flutter/material.dart';

// QA-only preview. Real payment/store integration is deliberately absent.
// The public listing approval and store offer will be authoritative on VPS.
const communityPromotionQa=bool.fromEnvironment('TEYZA_COMMUNITY_PROMOTION_QA');
const communityPromotionCents=2900;
const communityPromotionDays=7;

bool communityPromotionEligible(Map<String,dynamic> listing){
  final o=listing['promotionOffer'];
  return listing['reviewState']=='approved'&&listing['publicationState']=='published'&&listing['available']==true&&
      o is Map&&o['available']==true&&o['sku']=='teyza_item_boost_7d'&&o['priceCents']==communityPromotionCents&&
      o['currency']=='ZAR'&&o['days']==communityPromotionDays&&o['autoRenew']==false&&o['qaOnly']==true;
}

class CommunityPromotionPanel extends StatelessWidget {
  final Map<String,dynamic> listing;
  final bool qaPreview;
  const CommunityPromotionPanel({super.key,required this.listing,this.qaPreview=communityPromotionQa});
  @override Widget build(BuildContext context){
    if(!qaPreview||!communityPromotionEligible(listing))return const SizedBox.shrink();
    return OutlinedButton.icon(
      key: const ValueKey('community-item-promote-qa'),
      icon:const Icon(Icons.rocket_launch_outlined),
      label:const Text('Promote item · R29 / 7 days'),
      onPressed:()=>showDialog<void>(context:context,builder:(context)=>AlertDialog(
        title:const Text('Promote your item'),
        content:const Text('R29 once-off for seven days. Your approved item gets priority in matching nearby Buy or Borrow results, marked Sponsored. No automatic renewal.\n\nQA preview only. No payment or live promotion can be started.'),
        actions:[TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Close'))],
      )),
    );
  }
}
