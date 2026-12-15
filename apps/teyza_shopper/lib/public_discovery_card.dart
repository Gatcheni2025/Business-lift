import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'shopper_design.dart';

/// The saved public street address takes precedence over area-only labels.
String verifiedPublicAddress(String address, Iterable<String> locality) {
 final street=address.trim();
 if(street.isNotEmpty)return street;
 final seen=<String>{};
 final parts=<String>[for(final part in locality)if(part.trim().isNotEmpty&&seen.add(part.trim().toLowerCase()))part.trim()];
 return parts.join(', ');
}
class PublicCardDetails {
 final bool cashAccepted,onlinePaymentsAccepted;
 final String phone,whatsapp,logoUrl,coverUrl,aboutBusiness;
 const PublicCardDetails({this.cashAccepted=false,this.onlinePaymentsAccepted=false,this.phone='',this.whatsapp='',this.logoUrl='',this.coverUrl='',this.aboutBusiness=''});
 static PublicCardDetails parse(Map value){
  String number(String key){final x=value[key];return x is String&&RegExp(r'^\+27[0-9]{9}$').hasMatch(x)?x:'';}
  String publicPicture(String key){
   final u=Uri.tryParse(value[key] is String?value[key] as String:'');
   return u!=null&&u.scheme=='https'&&u.host=='teyza.co.za'&&u.port==443&&u.userInfo.isEmpty&&!u.hasQuery&&!u.hasFragment&&u.path.startsWith('/public-business-logos/')?u.toString():'';
  }
  return PublicCardDetails(cashAccepted:value['cashAccepted']==true,onlinePaymentsAccepted:value['onlinePaymentsAccepted']==true,
    phone:number('publicPhone'),whatsapp:number('publicWhatsApp'),logoUrl:publicPicture('logoUrl'),coverUrl:publicPicture('coverUrl'),
    aboutBusiness:value['aboutBusiness'] is String&&(value['aboutBusiness'] as String).length<=1000?(value['aboutBusiness'] as String).trim():'');
 }
 String get paymentLabel=>onlinePaymentsAccepted?(cashAccepted?'Cash and online payment':'Online payment only'):
   cashAccepted?'Cash only':'Payment methods not listed';
}
class PublicBusinessArtwork extends StatelessWidget {
 final PublicCardDetails details;
 final bool verified;
 final Widget fallback;
 final BoxFit fit;
 const PublicBusinessArtwork({super.key,required this.details,required this.verified,required this.fallback,this.fit=BoxFit.cover});
 @override Widget build(BuildContext context){
  if(!verified||details.logoUrl.isEmpty)return fallback;
  return Image.network(details.logoUrl,fit:fit,width:double.infinity,
   frameBuilder:(_,child,frame,synchronous)=>synchronous||frame!=null?child:fallback,
   errorBuilder:(_,__,___)=>fallback);
 }
}
class PublicBusinessCover extends StatelessWidget {
 final PublicCardDetails details;
 final bool verified;
 const PublicBusinessCover({super.key,required this.details,required this.verified});
 @override Widget build(BuildContext context){
  const fallback=ColoredBox(color:Color(0xffdceee7),child:Center(child:Icon(Icons.storefront_outlined,color:Color(0xff07575a),size:46)));
  if(!verified||details.coverUrl.isEmpty)return fallback;
  return Image.network(details.coverUrl,width:double.infinity,height:double.infinity,fit:BoxFit.cover,
    frameBuilder:(_,child,frame,synchronous)=>synchronous||frame!=null?child:fallback,errorBuilder:(_,__,___)=>fallback);
 }
}
Future<void> openPublicContact(BuildContext context,Uri uri)async{
 bool opened=false;
 try{opened=await launchUrl(uri,mode:LaunchMode.externalApplication);}catch(_){}
 if(!opened&&context.mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Contact app could not open.')));
}
void showBusinessContactNotice(BuildContext context,String message){
  showDialog<void>(context:context,builder:(ctx)=>AlertDialog(
    title:const Text('Business contact'),content:Text(message),
    actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('OK'))]));
}
VoidCallback businessChatAction(BuildContext context,{required bool verified,VoidCallback? onChat}) =>
    !verified?()=>showBusinessContactNotice(context,'Not yet verified by Teyza'):
    onChat??()=>showBusinessContactNotice(context,'In-app chat is temporarily unavailable. Please try again.');
VoidCallback businessCallAction(BuildContext context,{required bool verified,String phone='',VoidCallback? onCall}) =>
    !verified?()=>showBusinessContactNotice(context,'Not yet verified by Teyza'):
    onCall??(RegExp(r'^\+27[0-9]{9}$').hasMatch(phone)?()=>openPublicContact(context,Uri(scheme:'tel',path:phone)):
    ()=>showBusinessContactNotice(context,'This business has not published a verified contact number yet.'));
// Shared outer dimensions for mapped, address-only, independent and example cards.
double premiumBusinessCardHeight(BuildContext context)=>184+math.max(0.0,MediaQuery.textScalerOf(context).scale(14)/14-1)*180;
// The home carousel uses the illustrated, full-width business-card design.
// Keep compact result cards elsewhere so search and checkout remain familiar.
double illustratedBusinessCardHeight(BuildContext context)=>292+math.max(0.0,MediaQuery.textScalerOf(context).scale(14)/14-1)*185;
String businessInitials(String name){
 final words=name.trim().split(RegExp(r'\s+')).where((w)=>w.isNotEmpty).take(2);
 final value=words.map((w)=>String.fromCharCode(w.runes.first)).join().toUpperCase();
 return value.isEmpty?'T':value;
}
class _BusinessCardWave extends CustomClipper<Path>{
 const _BusinessCardWave();
 @override Path getClip(Size size)=>Path()..lineTo(size.width,0)..lineTo(size.width,size.height-12)
  ..quadraticBezierTo(size.width*.65,size.height+12,size.width*.43,size.height-9)
  ..quadraticBezierTo(size.width*.16,size.height-26,0,size.height)..close();
 @override bool shouldReclip(covariant _BusinessCardWave oldClipper)=>false;
}
class PublicDiscoveryCard extends StatelessWidget{
 final String name,description,location,hours;
 final bool verified,shopEnabled,compact,selected,isDemoShowcase,businessCard;
 final PublicCardDetails details;
 final double? rating;
 final int ratingCount;
 final Widget? artwork;
 final VoidCallback onOpen;
 final VoidCallback? onChat,onCall,onFavorite,onClaim;
 final bool favorite;
 const PublicDiscoveryCard({super.key,required this.name,required this.description,required this.location,
   required this.onOpen,this.verified=false,this.shopEnabled=false,this.compact=false,this.selected=false,this.isDemoShowcase=false,this.businessCard=false,this.hours='',this.details=const PublicCardDetails(),
   this.rating,this.ratingCount=0,this.artwork,this.onChat,this.onCall,this.onFavorite,this.onClaim,this.favorite=false});
 @override Widget build(BuildContext context){
  final verified=this.verified&&!isDemoShowcase;
  final call=businessCallAction(context,verified:verified,phone:details.phone,onCall:onCall);
  final chat=businessChatAction(context,verified:verified,onChat:onChat);
  final goodRating=!isDemoShowcase&&rating!=null&&rating!.isFinite&&rating!>=0&&rating!<=5&&ratingCount>0;
  final fallback=artwork??ColoredBox(color:TeyzaDesign.softMint,child:Center(child:Text(name.trim().isEmpty?'T':name.trim().substring(0,1).toUpperCase(),
     style:const TextStyle(color:TeyzaDesign.forest,fontSize:26,fontWeight:FontWeight.bold))));
  final image=PublicBusinessArtwork(details:details,verified:verified,fallback:fallback);
  // Shopper discovery cards open businesses, not business-owner onboarding.
  final claim=!compact&&!verified&&!isDemoShowcase?onClaim:null;
  const accent=Color(0xFF0D5456);
  final actionStyle=IconButton.styleFrom(backgroundColor:const Color(0xFFEAF4F2),foregroundColor:accent,disabledForegroundColor:const Color(0xFF8B9691),disabledBackgroundColor:const Color(0xFFF0F2F1),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(13)));
  Widget primaryAction()=>FilledButton(
   onPressed:claim??onOpen,
   style:FilledButton.styleFrom(backgroundColor:accent,
    minimumSize:const Size(0,48),padding:const EdgeInsets.symmetric(horizontal:6,vertical:6)),
   child:Text(claim!=null?'Claim my business':verified&&shopEnabled?'Shop here':'View business',
    maxLines:claim!=null?null:2,textAlign:TextAlign.center,
    overflow:claim!=null?null:TextOverflow.ellipsis));
  if(businessCard){
   final growth=math.max(0.0,MediaQuery.textScalerOf(context).scale(14)/14-1);
   final status=verified?'Teyza Verified':isDemoShowcase?'Example · View only':'Not verified';
   final statusColor=verified?const Color(0xFF087353):const Color(0xFF626B70);
   final brand=verified?const Color(0xFF0D5456):const Color(0xFF345C60);
   final initials=Container(key:const ValueKey('business-card-initials'),width:72,height:72,
    alignment:Alignment.center,decoration:BoxDecoration(color:Colors.white,shape:BoxShape.circle,
      border:Border.all(color:brand.withValues(alpha:.50),width:2)),
    child:Text(businessInitials(name),style:TextStyle(color:brand,fontSize:27,fontWeight:FontWeight.w900,letterSpacing:.5)));
   final logo=PublicBusinessArtwork(details:details,verified:verified,fallback:initials,fit:BoxFit.contain);
   final meta=<String>[
    if(goodRating)rating!.toStringAsFixed(1)+' ('+ratingCount.toString()+')',
    if(verified&&(details.cashAccepted||details.onlinePaymentsAccepted))details.paymentLabel,
    if(hours.isNotEmpty)hours,
   ];
   Widget action(String text,IconData icon,VoidCallback? callback,String key)=>Expanded(child:Tooltip(message:text,
    child:FilledButton(key:ValueKey(key),onPressed:callback,
     style:FilledButton.styleFrom(backgroundColor:brand,disabledBackgroundColor:const Color(0xFFE6E8E8),
      disabledForegroundColor:const Color(0xFF737C80),foregroundColor:Colors.white,
      minimumSize:const Size(0,42),padding:const EdgeInsets.symmetric(horizontal:6,vertical:6),
      shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(11))),
     child:FittedBox(fit:BoxFit.scaleDown,child:Row(mainAxisSize:MainAxisSize.min,children:[
      Icon(icon,size:19),const SizedBox(width:7),Text(text,style:const TextStyle(fontWeight:FontWeight.w800,fontSize:14)),
     ])))));
   return SizedBox(height:illustratedBusinessCardHeight(context),child:Card(
    key:const ValueKey('illustrated-business-card-surface'),margin:const EdgeInsets.fromLTRB(9,0,9,7),elevation:3,
    shadowColor:const Color(0x330D5456),color:Colors.white,clipBehavior:Clip.antiAlias,
    shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20),side:BorderSide(color:selected?brand:const Color(0xFFE2E9E5),width:selected?1.5:1)),
    child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
     InkWell(onTap:onOpen,child:SizedBox(height:92+growth*24,child:Stack(fit:StackFit.expand,children:[
      ClipPath(clipper:const _BusinessCardWave(),child:DecoratedBox(decoration:BoxDecoration(gradient:LinearGradient(
       begin:Alignment.topLeft,end:Alignment.bottomRight,colors:verified?const [Color(0xFF073738),Color(0xFF087353)]:const [Color(0xFFE5EBEA),Color(0xFFC8D8D6)])),
       child:Stack(children:[
        if(artwork!=null)Positioned.fill(left:112,child:Opacity(opacity:isDemoShowcase ? .80 : .25,child:artwork!)),
        Positioned(left:16,top:8,bottom:10,child:Center(child:ClipRRect(borderRadius:BorderRadius.circular(38),
         child:SizedBox(width:72,height:72,child:logo)))),
       ]))),
      if(!isDemoShowcase&&onFavorite!=null)Positioned(top:5,right:7,child:IconButton.filledTonal(
       tooltip:favorite?'Remove favourite':'Save favourite',visualDensity:VisualDensity.compact,
       onPressed:onFavorite,icon:Icon(favorite?Icons.favorite:Icons.favorite_border,size:17))),
     ]))),
     Expanded(child:Padding(padding:const EdgeInsets.fromLTRB(12,2,12,8),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Row(children:[
       Flexible(child:Container(padding:const EdgeInsets.symmetric(horizontal:8,vertical:4),
        decoration:BoxDecoration(color:verified?const Color(0xFFD6F5E3):const Color(0xFFEDEEEE),borderRadius:BorderRadius.circular(20)),
        child:Row(mainAxisSize:MainAxisSize.min,children:[Icon(verified?Icons.verified_user_outlined:Icons.shield_outlined,size:15,color:statusColor),
         const SizedBox(width:4),Flexible(child:Text(status,maxLines:1,overflow:TextOverflow.ellipsis,
          style:TextStyle(fontSize:11,fontWeight:FontWeight.w800,color:statusColor)))]))),
       const Spacer(),
       // Show a genuine published rating; an unrated listing gets five empty
       // stars, never a fabricated five-star endorsement.
       SizedBox(height:30,child:Tooltip(message:goodRating?
        'Rating ${rating!.toStringAsFixed(1)} out of 5 ($ratingCount reviews)':'No ratings yet',
        child:Row(key:const ValueKey('business-card-rating'),mainAxisSize:MainAxisSize.min,children:[
         for(var index=0;index<5;index++)Icon(
          !goodRating?Icons.star_border_rounded:
          rating!-index>=.75?Icons.star_rounded:
          rating!-index>=.25?Icons.star_half_rounded:Icons.star_border_rounded,
          size:15,color:goodRating&&rating!-index>=.25?const Color(0xFFBC8400):const Color(0xFFB0B9B5)),
        ]))),
      ]),
      Text(name,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:19,fontWeight:FontWeight.w900,height:1.13,color:Color(0xFF102D2F))),
      Text(description,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:12,height:1.2,color:Color(0xFF53675D))),
      const SizedBox(height:5),
      Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Icon(Icons.location_on_outlined,color:brand,size:16),const SizedBox(width:5),
       Expanded(child:Text(location,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:12,height:1.1)))]),
      const SizedBox(height:4),
      Text(meta.isEmpty?(verified?'Verified business':isDemoShowcase?'Illustrative catalogue':'Discover nearby'):meta.join(' · '),maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:10,color:statusColor,fontWeight:FontWeight.w600)),
      const Spacer(),
      Row(children:[if(!verified&&!isDemoShowcase&&onClaim!=null)
         action('Claim my business',Icons.add_business_outlined,onClaim,'business-card-claim')
        else action('Chat',Icons.chat_bubble_outline,verified?chat:null,isDemoShowcase?'sample-card-chat':'business-card-chat'),
       const SizedBox(width:8),action('View business',Icons.storefront_outlined,onOpen,'business-card-view')]),
      const SizedBox(height:3),
      Text(verified?'Contact this verified business':isDemoShowcase?'Example · No contact available':onClaim!=null?'Ownership requires Admin approval':'Available after verification',
       textAlign:TextAlign.center,maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:10,color:statusColor,fontWeight:FontWeight.w600)),
     ]))),
    ])));
  }
  if(compact){
   final growth=math.max(0.0,MediaQuery.textScalerOf(context).scale(14)/14-1);
   final status=verified?'Teyza Verified':'Unverified';
   final statusColor=verified?const Color(0xFF08754D):TeyzaDesign.muted;
   final meta=<String>[
    if(goodRating)rating!.toStringAsFixed(1)+' ('+ratingCount.toString()+')',
    if(verified&&(details.cashAccepted||details.onlinePaymentsAccepted))details.paymentLabel,
    if(hours.isNotEmpty)hours,
   ];
   return SizedBox(height:premiumBusinessCardHeight(context),child:Card(
    key:const ValueKey('premium-business-card-surface'),elevation:1,margin:const EdgeInsets.fromLTRB(10,0,10,7),
    clipBehavior:Clip.antiAlias,color:Colors.white,
    shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(18),
     side:BorderSide(color:selected?accent:const Color(0xFFE1EAE4),width:selected?1.5:1)),
    child:Padding(padding:const EdgeInsets.all(10),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
     InkWell(onTap:onOpen,borderRadius:BorderRadius.circular(12),
      child:SizedBox(height:82+growth*104,child:Row(crossAxisAlignment:CrossAxisAlignment.center,children:[
       ClipRRect(borderRadius:BorderRadius.circular(12),child:SizedBox(width:76,height:76,child:image)),
       const SizedBox(width:9),
       Expanded(child:Column(mainAxisAlignment:MainAxisAlignment.center,crossAxisAlignment:CrossAxisAlignment.start,children:[
        Row(children:[Expanded(child:Text(name,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontWeight:FontWeight.w900,fontSize:15))),
         if(verified)const Tooltip(message:'Teyza Verified',child:Icon(Icons.verified,color:Color(0xFFBC8400),size:17))]),
        Text(status,maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:11,fontWeight:FontWeight.w800,color:statusColor)),
        Text(description,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:12,color:TeyzaDesign.forest)),
        Text(location,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11)),
       ])),
       if(!isDemoShowcase&&onFavorite!=null)SizedBox(width:30,height:32,child:IconButton(padding:EdgeInsets.zero,tooltip:favorite?'Remove favourite':'Save favourite',
        onPressed:onFavorite,icon:Icon(favorite?Icons.favorite:Icons.favorite_border,size:18))),
      ]))),
     const SizedBox(height:4),
     SizedBox(height:20+growth*25,child:Row(children:[
      Icon(goodRating?Icons.star_rounded:verified?Icons.verified_outlined:Icons.info_outline,
       color:goodRating?const Color(0xFFBC8400):statusColor,size:15),
      const SizedBox(width:5),Expanded(child:Text(meta.isEmpty?(verified?'Verified business':isDemoShowcase?'Example prices · No orders':'Discover nearby'):meta.join(' · '),
       maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11,color:accent,fontWeight:FontWeight.w600))),
     ])),
     const Spacer(),
     Row(children:[
      IconButton(key:isDemoShowcase?const ValueKey('sample-card-chat'):null,tooltip:'Chat',style:actionStyle,onPressed:isDemoShowcase?null:chat,icon:const Icon(Icons.chat_bubble_outline,size:19)),
      const SizedBox(width:4),
      IconButton(key:isDemoShowcase?const ValueKey('sample-card-call'):null,tooltip:'Call',style:actionStyle,onPressed:isDemoShowcase?null:call,icon:const Icon(Icons.call_outlined,size:19)),
      const SizedBox(width:4),Expanded(child:primaryAction()),
     ]),
    ]))));
  }
  return Card(elevation:0,margin:const EdgeInsets.fromLTRB(10,0,10,7),
   shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(15),side:BorderSide(color:selected?accent:const Color(0xFFE4EAE5),width:selected?1.5:1)),
   color:Colors.white,child:Padding(padding:const EdgeInsets.all(8),child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    InkWell(onTap:onOpen,borderRadius:BorderRadius.circular(12),child:Row(crossAxisAlignment:CrossAxisAlignment.start,children:[
     ClipRRect(borderRadius:BorderRadius.circular(10),child:SizedBox(width:76,height:76,child:image)),const SizedBox(width:9),
     Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Row(children:[Expanded(child:Text(name,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontWeight:FontWeight.w800,fontSize:15))),
       if(verified)const Tooltip(message:'Teyza Verified',child:Icon(Icons.verified,color:Color(0xFFBC8400),size:18))]),
      if(verified)const Text('Teyza Verified',maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:11,fontWeight:FontWeight.w800,color:Color(0xFF08754D))),
      Text(description,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:12,color:TeyzaDesign.forest)),
      Text(location,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11)),
      if(hours.isNotEmpty)Text(hours,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11,fontWeight:FontWeight.w700,color:accent)),
      if(goodRating)Row(children:[const Icon(Icons.star_rounded,color:Color(0xFFBC8400),size:15),const SizedBox(width:3),
       Expanded(child:Text(rating!.toStringAsFixed(1)+' ('+ratingCount.toString()+')',maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11)))])
      else if(!verified)Text(isDemoShowcase?'Unverified':'Discover nearby',style:const TextStyle(fontSize:11,color:accent,fontWeight:FontWeight.w700)),
     ])),
     if(!isDemoShowcase&&onFavorite!=null)SizedBox(width:32,height:32,child:IconButton(padding:EdgeInsets.zero,tooltip:favorite?'Remove favourite':'Save favourite',
       onPressed:onFavorite,icon:Icon(favorite?Icons.favorite:Icons.favorite_border,size:18))),
    ])),
    const SizedBox(height:5),
    if(verified&&(details.cashAccepted||details.onlinePaymentsAccepted))Text(details.paymentLabel,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(color:accent,fontSize:11,fontWeight:FontWeight.w600)),
    const SizedBox(height:4),
    Row(children:[
     ...[
      IconButton(key:isDemoShowcase?const ValueKey('sample-card-chat'):null,tooltip:'Chat',style:actionStyle,onPressed:isDemoShowcase?null:chat,icon:const Icon(Icons.chat_bubble_outline,size:19)),
      const SizedBox(width:4),IconButton(key:isDemoShowcase?const ValueKey('sample-card-call'):null,tooltip:'Call',style:actionStyle,onPressed:isDemoShowcase?null:call,icon:const Icon(Icons.call_outlined,size:19)),const SizedBox(width:4),
     ],
     Expanded(child:primaryAction()),
    ]),
    if(claim!=null)const Padding(padding:EdgeInsets.only(top:3),child:Text('Subject to eligibility, approval and voucher redemption.',style:TextStyle(fontSize:10,color:TeyzaDesign.muted))),
   ])));
 }
}
