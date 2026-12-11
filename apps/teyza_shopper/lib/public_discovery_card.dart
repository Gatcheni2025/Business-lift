import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'shopper_design.dart';
import 'sample_storefront.dart';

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
 final String phone,whatsapp,logoUrl;
 const PublicCardDetails({this.cashAccepted=false,this.onlinePaymentsAccepted=false,this.phone='',this.whatsapp='',this.logoUrl=''});
 static PublicCardDetails parse(Map value){
  String number(String key){final x=value[key];return x is String&&RegExp(r'^\+27[0-9]{9}$').hasMatch(x)?x:'';}
  final u=Uri.tryParse(value['logoUrl'] is String?value['logoUrl'] as String:'');
  final logo=u!=null&&u.scheme=='https'&&u.host=='teyza.co.za'&&u.port==443&&u.userInfo.isEmpty&&!u.hasQuery&&!u.hasFragment&&u.path.startsWith('/public-business-logos/')?u.toString():'';
  return PublicCardDetails(cashAccepted:value['cashAccepted']==true,onlinePaymentsAccepted:value['onlinePaymentsAccepted']==true,
    phone:number('publicPhone'),whatsapp:number('publicWhatsApp'),logoUrl:logo);
 }
 String get paymentLabel=>onlinePaymentsAccepted?(cashAccepted?'Cash and online payment':'Online payment only'):
   cashAccepted?'Cash only':'Payment methods not listed';
}
class PublicBusinessArtwork extends StatelessWidget {
 final PublicCardDetails details;
 final bool verified;
 final Widget fallback;
 const PublicBusinessArtwork({super.key,required this.details,required this.verified,required this.fallback});
 @override Widget build(BuildContext context){
  if(!verified||details.logoUrl.isEmpty)return fallback;
  return Image.network(details.logoUrl,fit:BoxFit.cover,width:double.infinity,errorBuilder:(_,__,___)=>fallback);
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
class PublicDiscoveryCard extends StatelessWidget{
 final String name,description,location,hours;
 final bool verified,shopEnabled,compact,selected,sampleServices;
 final PublicCardDetails details;
 final double? rating;
 final int ratingCount;
 final Widget? artwork;
 final VoidCallback onOpen;
 final VoidCallback? onChat,onCall,onFavorite,onClaim;
 final bool favorite;
 const PublicDiscoveryCard({super.key,required this.name,required this.description,required this.location,
   required this.onOpen,this.verified=false,this.shopEnabled=false,this.compact=false,this.selected=false,this.sampleServices=false,this.hours='',this.details=const PublicCardDetails(),
   this.rating,this.ratingCount=0,this.artwork,this.onChat,this.onCall,this.onFavorite,this.onClaim,this.favorite=false});
 @override Widget build(BuildContext context){
  final call=businessCallAction(context,verified:verified,phone:details.phone,onCall:onCall);
  final chat=businessChatAction(context,verified:verified,onChat:onChat);
  final goodRating=rating!=null&&rating!.isFinite&&rating!>=0&&rating!<=5&&ratingCount>0;
  final fallback=artwork??ColoredBox(color:TeyzaDesign.softMint,child:Center(child:Text(name.trim().isEmpty?'T':name.trim().substring(0,1).toUpperCase(),
     style:const TextStyle(color:TeyzaDesign.forest,fontSize:26,fontWeight:FontWeight.bold))));
  final image=PublicBusinessArtwork(details:details,verified:verified,fallback:fallback);
  final claim=!verified?onClaim:null;
  const accent=Color(0xFF0D5456);
  final actionStyle=IconButton.styleFrom(backgroundColor:const Color(0xFFEAF4F2),foregroundColor:accent,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(13)));
  Widget sampleAction({bool dense=false})=>Material(
   color:const Color(0xFFFFF3D8),borderRadius:BorderRadius.circular(9),
   child:InkWell(key:const ValueKey('open-sample-storefront'),
    borderRadius:BorderRadius.circular(9),
    onTap:()=>openSampleStorefront(context,onRegister:claim!,services:sampleServices),
    child:ConstrainedBox(constraints:const BoxConstraints(minHeight:48),
     child:Padding(padding:EdgeInsets.symmetric(horizontal:dense?6:7,vertical:6),
      child:Row(children:[
       const Icon(Icons.auto_awesome,color:Color(0xFFAA7313),size:17),
       const SizedBox(width:5),
       const Expanded(child:Text('See example verified shop',style:TextStyle(fontSize:12,fontWeight:FontWeight.w800))),
       if(!dense)const Icon(Icons.chevron_right,size:16),
      ]))))));
  Widget primaryAction({bool dense=false})=>FilledButton(
   onPressed:claim??onOpen,
   style:FilledButton.styleFrom(backgroundColor:accent,
    minimumSize:Size(0,dense?48:42),padding:const EdgeInsets.symmetric(horizontal:6,vertical:6),
    textStyle:dense?const TextStyle(fontSize:12,fontWeight:FontWeight.w700):null),
   child:Text(claim!=null?'Claim 12 months free →':shopEnabled?'Shop here':'View business',
    maxLines:claim!=null?null:2,textAlign:TextAlign.center,
    overflow:claim!=null?null:TextOverflow.ellipsis));
  return Card(elevation:compact?1:0,margin:const EdgeInsets.fromLTRB(10,0,10,7),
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
      else if(!verified)const Text('Discover nearby',style:TextStyle(fontSize:11,color:accent,fontWeight:FontWeight.w700)),
     ])),
     if(onFavorite!=null)SizedBox(width:32,height:32,child:IconButton(padding:EdgeInsets.zero,tooltip:favorite?'Remove favourite':'Save favourite',
       onPressed:onFavorite,icon:Icon(favorite?Icons.favorite:Icons.favorite_border,size:18))),
    ])),
    const SizedBox(height:5),
    if(verified&&(details.cashAccepted||details.onlinePaymentsAccepted))Text(details.paymentLabel,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(color:accent,fontSize:11,fontWeight:FontWeight.w600)),
    if(compact&&claim!=null)
     LayoutBuilder(builder:(context,constraints){
      // At standard phone widths, both owner actions share a row.
      // Small displays and larger accessible text use full-width stacked actions.
      final sideBySide=constraints.maxWidth>=310&&MediaQuery.textScalerOf(context).scale(14)<=17.5;
      if(sideBySide)return Row(children:[
       Expanded(child:sampleAction(dense:true)),const SizedBox(width:6),
       Expanded(child:primaryAction(dense:true)),
      ]);
      return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
       sampleAction(),const SizedBox(height:4),primaryAction(dense:true),
      ]);
     })
    else ...[
     if(claim!=null)sampleAction(),
     const SizedBox(height:4),
     Row(children:[
      if(!compact||verified)...[
       IconButton(tooltip:'Chat',style:actionStyle,onPressed:chat,icon:const Icon(Icons.chat_bubble_outline,size:19)),
       const SizedBox(width:4),IconButton(tooltip:'Call',style:actionStyle,onPressed:call,icon:const Icon(Icons.call_outlined,size:19)),const SizedBox(width:4),
      ],
      Expanded(child:primaryAction()),
     ]),
    ],
    if(claim!=null)const Padding(padding:EdgeInsets.only(top:3),child:Text('Subject to eligibility, approval and voucher redemption.',style:TextStyle(fontSize:10,color:TeyzaDesign.muted))),
   ])));
 }
}
