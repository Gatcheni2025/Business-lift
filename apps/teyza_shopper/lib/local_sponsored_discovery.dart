import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'shopper_design.dart';
import 'sponsored_ad_rotation.dart';
import 'teyza_mobile_api.dart';
import 'public_discovery_card.dart';
import 'vps_commerce_api.dart';

typedef LocalSponsoredLoader=Future<List<Map<String,dynamic>>> Function(LatLng point);
const teyzaDiscoveryAdRefresh=teyzaHomeAdRotationInterval;
bool validVpsAd(Map<String,dynamic> ad,DateTime now){
 if(ad['source']!='vps_verified'||ad['sponsored']!=true||!vpsCommerceId(ad['id'])||!(vpsCommerceId(ad['shopId'])||(ad['campaignType']=='admin_promotion'&&ad['destinationType']=='advertisement'&&ad['shopId']==null&&ad['businessName'] is String&&(ad['businessName'] as String).trim().isNotEmpty))||ad['title'] is! String||(ad['title'] as String).trim().isEmpty||ad['endsAt'] is! num||!(ad['endsAt'] as num).isFinite||(ad['endsAt'] as num)<=now.millisecondsSinceEpoch)return false;
 // Old published VPS campaigns lack these markers; explicit nonpublished
 // states and unknown campaign types are never eligible for display.
 if(ad.containsKey('publicationState')&&ad['publicationState']!='published')return false;
 final kind=ad['campaignType'];
 if(kind!=null&&kind!='paid_seller'&&kind!='admin_promotion')return false;
 if(ad['destinationType']=='advertisement'&&(kind!='admin_promotion'||ad['shopId']!=null))return false;
 if(kind=='admin_promotion'&&(ad['publicationState']!='published'||ad['imageUrl']!='https://teyza.co.za/api/commerce/v1/ad-image?id='+ad['id'].toString()))return false;
 return true;
}
List<Map<String,dynamic>> eligibleDiscoveryAds(List<Map<String,dynamic>> rows,DateTime now)=>rows.where((ad)=>ad['source']=='vps_verified'?validVpsAd(ad,now):!teyzaVpsCommerceEnabled&&teyzaHomeAdEligible(ad,now)).take(8).toList();
Future<List<Map<String,dynamic>>> fetchLocalSponsoredAds(LatLng point,{http.Client? client})async{
 if(teyzaVpsCommerceEnabled){final rows=await fetchVpsCommerceFeed('ads',point,20,client:client);final now=DateTime.now();return rows.where((ad)=>validVpsAd(ad,now)).take(8).toList();}
 final remote=client??http.Client();
 try{
  final uri=Uri.parse(teyzaMobileEndpoint).replace(queryParameters:{'featuredAds':'1','latitude':point.latitude.toString(),'longitude':point.longitude.toString()});
  final response=await remote.get(uri).timeout(const Duration(seconds:12));
  if(response.statusCode!=200)throw const FormatException('Sponsored offers unavailable');
  final body=jsonDecode(response.body);
  if(body is! Map||body['ok']!=true||body['ads'] is! List)throw const FormatException('Invalid sponsored offers');
  return eligibleDiscoveryAds(mobileRows(body['ads']),DateTime.now());
 }finally{if(client==null)remote.close();}
}
const teyzaAdTemplates=<String,(Color,Color,Color,Color,Color,bool)>{
 'classic_teyza':(Color(0xFFFFFFFF),Color(0xFF075B43),Color(0xFF075B43),Color(0xFF233E32),Color(0xFFEEF5EF),false),
 'corporate_blue':(Color(0xFF08355D),Color(0xFFFFFFFF),Color(0xFF7DE5FF),Color(0xFFE6F5FF),Color(0xFF165F8B),false),
 'retail_sale':(Color(0xFF173B39),Color(0xFFFFFFFF),Color(0xFFC7EF61),Color(0xFFE5F6E3),Color(0xFF315950),false),
 'food_dark':(Color(0xFF171717),Color(0xFFFFFFFF),Color(0xFFFFD032),Color(0xFFFFF5DF),Color(0xFF39352B),true),
 'food_bright':(Color(0xFFFFF1D6),Color(0xFF59200B),Color(0xFFA12B1D),Color(0xFF59200B),Color(0xFFF9D18E),true),
 'training_workshop':(Color(0xFF242424),Color(0xFFFFFFFF),Color(0xFFFFAD43),Color(0xFFFFF4E9),Color(0xFF414141),false)
};
(Color,Color,Color,Color,Color,bool) teyzaAdTemplate(Object? key)=>teyzaAdTemplates[key]??teyzaAdTemplates['classic_teyza']!;
class LocalSponsoredCard extends StatelessWidget{
 final Map<String,dynamic> ad;
 final VoidCallback? onOpenBusiness;
 const LocalSponsoredCard({super.key,required this.ad,this.onOpenBusiness});
 @override Widget build(BuildContext context){
  if(!(ad['source']=='vps_verified'?validVpsAd(ad,DateTime.now()):!teyzaVpsCommerceEnabled&&teyzaHomeAdEligible(ad,DateTime.now())))return const SizedBox.shrink();
  final isAdminPromotion=ad['campaignType']=='admin_promotion';
  final (background,headline,accent,body,photoBackground,imageFirst)=teyzaAdTemplate(ad['templateKey']);
  final title=ad['title'] as String, shop=(ad['businessName']??ad['shopName']??'Local business').toString(),message=(ad['message']??'').toString();
  final price=ad['offerPrice'] is String?ad['offerPrice'] as String:'', area=ad['area'] is String?ad['area'] as String:'';
  final expected='https://teyza.co.za/api/commerce/v1/ad-image?id='+ad['id'].toString();
  final image=validVpsAd(ad,DateTime.now())?(ad['imageUrl']==expected?(vpsCommerceId(ad['creativeVersion'])?expected+'&v='+ad['creativeVersion'].toString():expected):null):ad['imageUrl'] as String?;
  Widget photo(double width,double height)=>image==null?SizedBox(width:width,height:height,child:const Icon(Icons.campaign_outlined,size:44,color:TeyzaDesign.forest)):Image.network(image,width:width,height:height,fit:BoxFit.contain,errorBuilder:(_,__,___)=>SizedBox(width:width,height:height,child:const Icon(Icons.campaign_outlined,size:44,color:TeyzaDesign.forest)));
  void details()=>showModalBottomSheet<void>(context:context,useSafeArea:true,showDragHandle:true,
     builder:(ctx)=>SingleChildScrollView(padding:const EdgeInsets.all(20),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Text(isAdminPromotion?'SPONSORED · TEYZA PROMOTION':'SPONSORED ADVERTISEMENT',style:const TextStyle(fontWeight:FontWeight.w800)),const SizedBox(height:8),
      if(image!=null)ClipRRect(borderRadius:BorderRadius.circular(16),child:photo(double.infinity,220)),
      const SizedBox(height:12),Text(title,style:Theme.of(ctx).textTheme.headlineSmall),if(price.isNotEmpty)Text(price,style:Theme.of(ctx).textTheme.titleLarge),Text(shop),if(area.isNotEmpty)Text(area),if(ad['locationScope']=='address'&&ad['address'] is String) Text(ad['address'] as String),const SizedBox(height:12),
      Text(message),const SizedBox(height:12),
      if(onOpenBusiness!=null)FilledButton.icon(onPressed:(){Navigator.of(ctx).pop();onOpenBusiness!();},icon:const Icon(Icons.storefront_outlined),label:const Text('View business')),
      TextButton.icon(onPressed:()=>openPublicContact(ctx,Uri(scheme:'mailto',path:'support@teyza.co.za',queryParameters:{'subject':'Report Teyza sponsored ad','body':'Advertisement: '+ad['id'].toString()})),icon:const Icon(Icons.flag_outlined),label:const Text('Report advertisement')),
     ])));
  return Card(key:ValueKey('local-sponsored-'+ad['id'].toString()),margin:const EdgeInsets.only(right:9,bottom:3),
   elevation:0,color:background,clipBehavior:Clip.antiAlias,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(18),side:BorderSide(color:background==Colors.white?const Color(0xFFC4D8C8):background)),
   child:InkWell(borderRadius:BorderRadius.circular(18),onTap:onOpenBusiness??details,
   child:LayoutBuilder(builder:(context,limits){
    final copy=Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,mainAxisAlignment:MainAxisAlignment.center,children:[
      Text(isAdminPromotion?'SPONSORED · TEYZA':'SPONSORED',maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:10,fontWeight:FontWeight.w800,color:accent)),
      const SizedBox(height:4),Text(title,maxLines:2,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:16,fontWeight:FontWeight.w800,color:headline)),
      if(price.isNotEmpty)Text(price,maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:17,fontWeight:FontWeight.w800,color:accent)),
      Text(area.isEmpty?shop:'$shop · $area',maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:11,fontWeight:FontWeight.w600,color:body)),
      const SizedBox(height:4),Text(message,maxLines:2,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:12,color:body)),
      const SizedBox(height:4),Text(onOpenBusiness==null?'View offer':'View business →',maxLines:1,overflow:TextOverflow.ellipsis,style:TextStyle(fontSize:12,color:accent,fontWeight:FontWeight.w800)),
    ]));
    final art=ClipRRect(borderRadius:BorderRadius.circular(12),child:ColoredBox(color:photoBackground,child:Stack(alignment:Alignment.topRight,children:[photo((limits.maxWidth-32)*.44,140),Material(color:Colors.white,shape:const CircleBorder(),child:IconButton(tooltip:'Advertisement details',visualDensity:VisualDensity.compact,iconSize:16,onPressed:details,icon:const Icon(Icons.info_outline,color:TeyzaDesign.forest)))])));
    return Padding(padding:const EdgeInsets.all(11),child:Row(children:imageFirst?[art,const SizedBox(width:10),copy]:[copy,const SizedBox(width:10),art]));
   })));
 }
}
