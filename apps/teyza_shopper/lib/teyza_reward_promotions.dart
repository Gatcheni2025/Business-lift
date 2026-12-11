import 'package:flutter/material.dart';
import 'public_discovery_card.dart';

/// First-party campaign artwork only. Not directory inventory, an order,
/// an entitlement, a balance, or an automatic reward/payment service.
enum TeyzaRewardOffer { airtime, referral }

extension TeyzaRewardCopy on TeyzaRewardOffer {
 bool get isAirtime=>this==TeyzaRewardOffer.airtime;
 String get amount=>isAirtime?'R5 or 1 GB':'R50';
 String get heading=>isAirtime?'Airtime or data on us':'A meal or cash on us';
 String get benefit=>isAirtime?'R5 airtime or 1 GB of data':'Cashback or a Teyza voucher';
 String get summary=>isAirtime?'Download Teyza and place an order with a Teyza Verified business.':'Introduce a local business to Teyza, then shop at that same business.';
 String get subject=>isAirtime?'Teyza airtime or data promotion':'Teyza R50 business introduction promotion';
}

class TeyzaRewardCard extends StatelessWidget {
 final TeyzaRewardOffer offer;
 final Future<bool> Function() onSignIn;
 const TeyzaRewardCard({super.key,required this.offer,required this.onSignIn});
 static const _teal=Color(0xFF0D5456);
 static const _gold=Color(0xFFFFD477);
 void _details(BuildContext context){
  var authenticated=false,working=false;
  showModalBottomSheet<void>(context:context,useSafeArea:true,isScrollControlled:true,showDragHandle:true,
   builder:(ctx)=>StatefulBuilder(builder:(ctx,update)=>SingleChildScrollView(padding:const EdgeInsets.fromLTRB(20,0,20,24),
    child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
     Row(children:[
      const Expanded(child:Text('TEYZA PROMOTION',style:TextStyle(fontSize:11,fontWeight:FontWeight.w900,color:_teal))),
      IconButton(key:const ValueKey('close-teyza-reward-offer'),tooltip:'Close offer',
       onPressed:()=>Navigator.of(ctx).pop(),icon:const Icon(Icons.close)),
     ]),
     const SizedBox(height:8),
     Text(offer.heading,style:Theme.of(ctx).textTheme.headlineSmall),
     Text(offer.benefit,style:const TextStyle(fontSize:21,fontWeight:FontWeight.w900,color:_teal)),
     const SizedBox(height:10),
     if(offer.isAirtime)...[
      const Text('1. Download Teyza and sign in.'),
      const Text('2. Place a genuine order on Teyza with a verified business.'),
      const Text('3. Keep the order reference and contact Teyza to claim your reward.'),
     ]else...[
      const Text('1. Introduce a local business to Teyza.'),
      const Text('2. Shop at the same business.'),
      const Text('3. Sign in and provide proof of purchase and the business you introduced.'),
      const Text('4. Teyza reviews your claim for R50 cash back or a R50 Teyza voucher to spend with a participating local business.'),
     ],
     const SizedBox(height:12),
     const Text('Qualifying claims are subject to campaign terms and verification. Rewards are not automatic. Never send passwords, OTPs or card details.'),
     const SizedBox(height:12),
     FilledButton.icon(onPressed:working||authenticated?null:()async{
      update(()=>working=true);
      var success=false;
      try{success=await onSignIn();}catch(_){}
      if(ctx.mounted)update((){authenticated=success;working=false;});
     },style:FilledButton.styleFrom(backgroundColor:_teal),icon:Icon(authenticated?Icons.check_circle_outline:Icons.person_outline),label:Text(authenticated?'Signed in':'Sign in')),
     OutlinedButton.icon(onPressed:!authenticated||working?null:()async{
      var verified=false;try{verified=await onSignIn();}catch(_){}
      if(!ctx.mounted)return;
      if(!verified){update(()=>authenticated=false);return;}
      await openPublicContact(ctx,Uri(scheme:'mailto',path:'support@teyza.co.za',queryParameters:{
      'subject':offer.subject,
      'body':offer.isAirtime?'Hello Teyza, I would like to claim the airtime or data offer.\nBusiness name:\nOrder reference:\nPlease advise on reward verification.':
        'Hello Teyza, I would like to claim the R50 introduction offer.\nBusiness introduced:\nPurchase date and order reference:\nI will attach proof of purchase.\nPlease advise on verification and reward options.',
     }));},icon:const Icon(Icons.mail_outline),label:const Text('Prepare claim email')),
     const Text('Email opens a draft for you to review and send. No reward is issued by this screen.',style:TextStyle(fontSize:11)),
    ]))));
 }
 @override Widget build(BuildContext context){
  final icon=offer.isAirtime?Icons.wifi_rounded:Icons.card_giftcard_rounded;
  return Card(margin:const EdgeInsets.fromLTRB(10,0,10,7),elevation:0,
   clipBehavior:Clip.antiAlias,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(15)),
   child:InkWell(onTap:()=>_details(context),child:Ink(
    decoration:BoxDecoration(gradient:LinearGradient(begin:Alignment.topLeft,end:Alignment.bottomRight,
     colors:offer.isAirtime?const [Color(0xFF063D40),Color(0xFF0B7372)]:const [Color(0xFF153E34),Color(0xFF087353)])),
    child:Padding(padding:const EdgeInsets.all(10),
     child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      // Keep the action and terms visible even if enlarged accessibility text
      // needs additional room. The body has no fixed-height text rows.
      Flexible(fit:FlexFit.loose,child:SingleChildScrollView(
       child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.start,children:[
        Row(children:[
         const Expanded(child:Text('TEYZA  •  PROMOTION',maxLines:1,overflow:TextOverflow.ellipsis,
          style:TextStyle(color:Colors.white,fontSize:10,fontWeight:FontWeight.w900,height:1.1,letterSpacing:.5))),
         Icon(icon,color:_gold,size:22),
        ]),
        Text(offer.amount,style:const TextStyle(color:_gold,fontSize:29,fontWeight:FontWeight.w900,height:1.05)),
        Text(offer.heading,style:const TextStyle(color:Colors.white,fontSize:15,fontWeight:FontWeight.w800,height:1.15)),
        const SizedBox(height:4),
        Text(offer.isAirtime?'R5 airtime or 1 GB data. Download, sign in and order at a verified business.':
         'R50 cash back or voucher. Introduce a business, shop there and send proof.',
         style:const TextStyle(color:Colors.white,fontSize:12,height:1.18)),
       ]))),
      const SizedBox(height:5),
      FilledButton(onPressed:()=>_details(context),
       style:FilledButton.styleFrom(backgroundColor:_gold,foregroundColor:const Color(0xFF123E3D),
        minimumSize:const Size(0,48),padding:const EdgeInsets.symmetric(horizontal:8,vertical:4),
        textStyle:const TextStyle(fontSize:13,fontWeight:FontWeight.w800,height:1.15)),
       child:const Text('See offer & sign in →',textAlign:TextAlign.center)),
      const Text('Terms and purchase verification apply.',style:TextStyle(color:Colors.white70,fontSize:10,height:1.15)),
     ])))));
 }
}
