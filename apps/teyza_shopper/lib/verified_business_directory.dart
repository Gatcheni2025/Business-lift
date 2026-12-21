import 'dart:convert';
import 'dart:async';
import 'package:flutter/material.dart';
import 'listing_chat.dart';
import 'package:http/http.dart' as http;
import 'shopper_design.dart';
import 'public_discovery_card.dart';
import 'nearby_offer_sheet.dart';
import 'business_categories.dart';
import 'nearby_marketplace.dart' show nearbyProductBusiness;
import 'teyza_native_map.dart' show teyzaMapCategoryColor;
import 'shop_directions.dart';

class VerifiedBusinessListing {
  final String id,name,address,city,area,province,type,category;
  final PublicCardDetails details;
  final bool mapPending;
  const VerifiedBusinessListing({required this.name,required this.address,required this.city,
    required this.area,required this.province,required this.type,required this.mapPending,this.id='',this.category='retail',this.details=const PublicCardDetails()});
  static VerifiedBusinessListing? parse(Object? data){
    if(data is! Map || data['teyzaVerified']!=true || data['mapPublicationPending'] is! bool ||
      data['name'] is! String || (data['name'] as String).trim().isEmpty ||
      data['id'] is! String || !RegExp(r'^[a-f0-9-]{36}$').hasMatch(data['id'] as String)) return null;
    String field(String key)=>data[key] is String ? data[key] as String : '';
    return VerifiedBusinessListing(id:field('id'),category:field('category'),details:PublicCardDetails.parse(data),name:field('name'),address:field('address'),city:field('city'),
      area:field('area'),province:field('province'),type:field('businessType'),mapPending:data['mapPublicationPending'] as bool);
  }
}
Future<List<VerifiedBusinessListing>> findVerifiedBusinesses(String query,{http.Client? client})async{
  final q=query.trim();
  if(q.length<2||q.length>80)throw ArgumentError('Enter a business name, town or suburb.');
  final c=client??http.Client();
  try{
    final url=Uri.https('teyza.co.za','/api/registration/v1/approved-listings',{'q':q});
    final response=await c.send(http.Request('GET',url)..followRedirects=false
      ..headers['Accept']='application/json').timeout(const Duration(seconds:10));
    if(response.statusCode!=200)throw StateError('Verified listing search unavailable');
    final bytes=<int>[];
    await for(final part in response.stream.timeout(const Duration(seconds:8))){
      if(bytes.length+part.length>262144)throw const FormatException('Response too large');
      bytes.addAll(part);
    }
    final data=jsonDecode(utf8.decode(bytes));
    if(data is! Map||data['schema']!=1||data['provider']!='teyza_verified_search'||
      data['entries'] is! List||(data['entries'] as List).length>50)throw const FormatException('Unverified listing response');
    final rows=<VerifiedBusinessListing>[];
    for(final row in data['entries'] as List){
      final value=VerifiedBusinessListing.parse(row);
      if(value!=null)rows.add(value);
    }
    return rows;
  }finally{if(client==null)c.close();}
}
typedef VerifiedBusinessSearch=Future<List<VerifiedBusinessListing>> Function(String query);

/// Resolve the owner's public profile by canonical ID, never by name alone.
Future<VerifiedBusinessListing?> findOwnerPublicProfile(String? registrationId,String name,
    {VerifiedBusinessSearch? search}) async {
  final query=name.trim();
  if(registrationId==null||!RegExp(r'^[a-f0-9-]{36}
class VerifiedBusinessDirectoryPage extends StatefulWidget{
  final VerifiedBusinessSearch? search;
  final String initialQuery;
  const VerifiedBusinessDirectoryPage({super.key,this.search,this.initialQuery=''});
  @override State<VerifiedBusinessDirectoryPage> createState()=>_VerifiedBusinessDirectoryPageState();
}
class _VerifiedBusinessDirectoryPageState extends State<VerifiedBusinessDirectoryPage>{
  final input=TextEditingController();
  bool busy=false,submitted=false,failed=false;
  List<VerifiedBusinessListing> results=[];
  @override void initState(){
    super.initState();final q=widget.initialQuery.trim();
    if(q.length>=2&&q.length<=80){input.text=q;WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)unawaited(search());});}
  }
  @override void dispose(){input.dispose();super.dispose();}
  Future<void> search()async{
    final q=input.text.trim();
    if(q.length<2||q.length>80||busy)return;
    FocusScope.of(context).unfocus();
    setState((){busy=true;submitted=true;failed=false;results=[];});
    try{
      final rows=await (widget.search?.call(q)??findVerifiedBusinesses(q));
      if(mounted)setState(()=>results=rows);
    }catch(_){if(mounted)setState(()=>failed=true);}
    finally{if(mounted)setState(()=>busy=false);}
  }
  @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('Verified businesses')),
    body:SafeArea(child:ListView(padding:const EdgeInsets.all(16),children:[
      Text('Find a business',style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:8),
      const Text('Search approved Teyza businesses by name, town or suburb, even if a map pin is not available yet.'),
      const SizedBox(height:16),
      TextField(controller:input,maxLength:80,enabled:!busy,textInputAction:TextInputAction.search,
        onSubmitted:(_)=>search(),decoration:const InputDecoration(labelText:'Business, town or suburb',prefixIcon:Icon(Icons.search))),
      FilledButton.icon(onPressed:busy?null:search,icon:const Icon(Icons.search),label:const Text('Search verified businesses')),
      if(busy)const LinearProgressIndicator(),
      if(failed)const Padding(padding:EdgeInsets.all(12),child:Text('Verified business search is temporarily unavailable. Please try again.')),
      if(submitted&&!busy&&!failed&&results.isEmpty)const Padding(padding:EdgeInsets.all(12),child:Text('No matching verified businesses found.')),
      for(final item in results) Card(child:ListTile(leading:ClipRRect(borderRadius:BorderRadius.circular(9),child:SizedBox(width:52,height:52,child:PublicBusinessArtwork(details:item.details,verified:true,fallback:const Icon(Icons.storefront_outlined,color:TeyzaDesign.forest)))),
        title:Text(item.name),subtitle:Text(verifiedPublicAddress(item.address,[item.area,item.city]),maxLines:2,overflow:TextOverflow.ellipsis),
        trailing:const Icon(Icons.chevron_right),onTap:()=>openVerifiedBusinessProfile(context,item))),
    ])));
}

/// All approved listings use the same premium profile as map-based discovery.
void openVerifiedBusinessProfile(BuildContext context,VerifiedBusinessListing item){
 final classification=teyzaDiscoveryClassification(shopCategory:item.category=='retail'?'variety':item.category,
  businessType:item.type,placeTypes:const [],name:item.name);
 final group=classification.$1,label=teyzaDiscoveryCategoryLabel(classification.$2);
 final address=verifiedPublicAddress(item.address,[item.area,item.city,item.province]);
 final service=!nearbyProductBusiness(group);
 final direction=item.address.trim().isEmpty?null:shopDirectionsUri(name:item.name,address:[item.address,item.area,item.city].where((x)=>x.trim().isNotEmpty).toSet().join(', '));
 unawaited(showNearbyOffers(context,item.name,()async=>NearbyOfferData(
  heading:service?'Services & offerings':'Products & offerings',
  description:label,verified:true,service:service,canBuy:false,
  overview:item.details.aboutBusiness,
  address:address,accent:teyzaMapCategoryColor(group),
  locationNotice:item.mapPending?'Business address verified. Map placement is awaiting verification.':'',
  businessCover:PublicBusinessCover(details:item.details,verified:true),
  businessImage:PublicBusinessArtwork(details:item.details,verified:true,fit:BoxFit.contain,fallback:const ColoredBox(color:Color(0xffe6f2ef),child:Icon(Icons.storefront_outlined,color:Color(0xff07575a)))),
  chat:businessChatAction(context,verified:true,onChat:ListingChat.forBusiness(context,item.id,item.name)),
  call:businessCallAction(context,verified:true,phone:item.details.phone),
  directions:direction==null?null:()=>unawaited(openPublicContact(context,direction)),
  payment:item.details.paymentLabel,online:'Online orders not available',delivery:'Delivery not enabled',collection:'Collection not enabled',
  empty:service?'No published services or prices yet.':'No published products or prices yet.',
  unavailable:'Online ordering and bookings require separate activation.',
 ),premium:true));
}

List<String> verifiedLookupQueries(String query,List<String> areas){
 final q=query.trim();
 return q.isNotEmpty?(q.length>=2&&q.length<=80?[q]:const []):
  <String>{for(final a in areas)if(a.trim().length>=2&&a.trim().length<=80)a.trim()}.take(2).toList();
}
String verifiedLookupScope(String query,List<String> areas)=>verifiedLookupQueries(query,areas).join('\u0000');
class VerifiedBusinessResultsPanel extends StatefulWidget {
  final String query;
  final List<String> areas;
  final Set<String> excludedIds;
  final VerifiedBusinessSearch search;
  final ValueChanged<String> onViewAll;
  final void Function(String,List<VerifiedBusinessListing>)? onResults;
  const VerifiedBusinessResultsPanel({super.key,required this.query,required this.areas,
    required this.search,required this.onViewAll,this.excludedIds=const {},this.onResults});
  @override State<VerifiedBusinessResultsPanel> createState()=>_VerifiedBusinessResultsPanelState();
}
class _VerifiedBusinessResultsPanelState extends State<VerifiedBusinessResultsPanel>{
  Timer? timer;
  int generation=0;
  bool loading=false,failed=false;
  List<VerifiedBusinessListing> results=[];
  String get query=>widget.query.trim();
  List<String> get queries=>verifiedLookupQueries(query,widget.areas);
  String get scope=>queries.join('\u0000');
  late String previousScope;
  @override void initState(){super.initState();previousScope=scope;schedule();}
  @override void didUpdateWidget(covariant VerifiedBusinessResultsPanel old){
    super.didUpdateWidget(old);if(previousScope!=scope){previousScope=scope;schedule();}
  }
  @override void dispose(){generation++;timer?.cancel();super.dispose();}
  void schedule(){
    timer?.cancel();final seq=++generation,requested=queries;
    results=[];failed=false;loading=requested.isNotEmpty;
    if(requested.isEmpty)return;
    timer=Timer(const Duration(milliseconds:350),()async{
      final found=<String,VerifiedBusinessListing>{};bool error=false;
      for(final q in requested){
        try{
          final rows=await widget.search(q).timeout(const Duration(seconds:20));
          if(!mounted||seq!=generation)return;
          for(final row in rows){found[row.id.isNotEmpty?row.id:row.name+'\u0000'+row.address]=row;}
        }catch(_){error=true;}
        if(!mounted||seq!=generation)return;
      }
      if(mounted&&seq==generation){setState((){results=found.values.toList();failed=error;loading=false;});widget.onResults?.call(requested.join('\u0000'),results);}
    });
  }
  @override Widget build(BuildContext context){
    if(widget.onResults!=null||queries.isEmpty)return const SizedBox.shrink();
    final rows=results.where((x)=>!widget.excludedIds.contains(x.id)&&(query.isNotEmpty||x.mapPending)).toList();
    if(query.isEmpty&&!loading&&!failed&&rows.isEmpty)return const SizedBox.shrink();
    return Padding(padding:const EdgeInsets.fromLTRB(12,0,12,8),child:Card(child:Padding(
      padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Text(query.isNotEmpty?'Verified business matches':'Verified businesses in your area',style:Theme.of(context).textTheme.titleSmall),
        const Text('Address-based listings · not limited to map radius',style:TextStyle(fontSize:12)),
        if(loading)const LinearProgressIndicator(),
        if(!loading&&failed)const Text('Some verified listings could not load. Open search to retry.'),
        if(!loading&&!failed&&rows.isEmpty&&query.isNotEmpty)const Text('No additional verified listings found.'),
        for(final row in rows.take(3)) ListTile(contentPadding:EdgeInsets.zero,
          leading:const Icon(Icons.verified_outlined,color:TeyzaDesign.forest),title:Text(row.name),
          subtitle:Text(verifiedPublicAddress(row.address,[row.area,row.city]),maxLines:2,overflow:TextOverflow.ellipsis),
          trailing:const Icon(Icons.chevron_right),onTap:()=>openVerifiedBusinessProfile(context,row)),
        TextButton(onPressed:()=>widget.onViewAll(queries.first),child:const Text('View all verified businesses')),
      ]))));
  }
}
).hasMatch(registrationId)||query.length<2)return null;
  final rows=await (search??findVerifiedBusinesses)(query.length>80?query.substring(0,80):query);
  for(final row in rows){if(row.id==registrationId)return row;}
  return null;
}
class VerifiedBusinessDirectoryPage extends StatefulWidget{
  final VerifiedBusinessSearch? search;
  final String initialQuery;
  const VerifiedBusinessDirectoryPage({super.key,this.search,this.initialQuery=''});
  @override State<VerifiedBusinessDirectoryPage> createState()=>_VerifiedBusinessDirectoryPageState();
}
class _VerifiedBusinessDirectoryPageState extends State<VerifiedBusinessDirectoryPage>{
  final input=TextEditingController();
  bool busy=false,submitted=false,failed=false;
  List<VerifiedBusinessListing> results=[];
  @override void initState(){
    super.initState();final q=widget.initialQuery.trim();
    if(q.length>=2&&q.length<=80){input.text=q;WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)unawaited(search());});}
  }
  @override void dispose(){input.dispose();super.dispose();}
  Future<void> search()async{
    final q=input.text.trim();
    if(q.length<2||q.length>80||busy)return;
    FocusScope.of(context).unfocus();
    setState((){busy=true;submitted=true;failed=false;results=[];});
    try{
      final rows=await (widget.search?.call(q)??findVerifiedBusinesses(q));
      if(mounted)setState(()=>results=rows);
    }catch(_){if(mounted)setState(()=>failed=true);}
    finally{if(mounted)setState(()=>busy=false);}
  }
  @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('Verified businesses')),
    body:SafeArea(child:ListView(padding:const EdgeInsets.all(16),children:[
      Text('Find a business',style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:8),
      const Text('Search approved Teyza businesses by name, town or suburb, even if a map pin is not available yet.'),
      const SizedBox(height:16),
      TextField(controller:input,maxLength:80,enabled:!busy,textInputAction:TextInputAction.search,
        onSubmitted:(_)=>search(),decoration:const InputDecoration(labelText:'Business, town or suburb',prefixIcon:Icon(Icons.search))),
      FilledButton.icon(onPressed:busy?null:search,icon:const Icon(Icons.search),label:const Text('Search verified businesses')),
      if(busy)const LinearProgressIndicator(),
      if(failed)const Padding(padding:EdgeInsets.all(12),child:Text('Verified business search is temporarily unavailable. Please try again.')),
      if(submitted&&!busy&&!failed&&results.isEmpty)const Padding(padding:EdgeInsets.all(12),child:Text('No matching verified businesses found.')),
      for(final item in results) Card(child:ListTile(leading:ClipRRect(borderRadius:BorderRadius.circular(9),child:SizedBox(width:52,height:52,child:PublicBusinessArtwork(details:item.details,verified:true,fallback:const Icon(Icons.storefront_outlined,color:TeyzaDesign.forest)))),
        title:Text(item.name),subtitle:Text(verifiedPublicAddress(item.address,[item.area,item.city]),maxLines:2,overflow:TextOverflow.ellipsis),
        trailing:const Icon(Icons.chevron_right),onTap:()=>openVerifiedBusinessProfile(context,item))),
    ])));
}

/// All approved listings use the same premium profile as map-based discovery.
void openVerifiedBusinessProfile(BuildContext context,VerifiedBusinessListing item){
 final classification=teyzaDiscoveryClassification(shopCategory:item.category=='retail'?'variety':item.category,
  businessType:item.type,placeTypes:const [],name:item.name);
 final group=classification.$1,label=teyzaDiscoveryCategoryLabel(classification.$2);
 final address=verifiedPublicAddress(item.address,[item.area,item.city,item.province]);
 final service=!nearbyProductBusiness(group);
 final direction=item.address.trim().isEmpty?null:shopDirectionsUri(name:item.name,address:[item.address,item.area,item.city].where((x)=>x.trim().isNotEmpty).toSet().join(', '));
 unawaited(showNearbyOffers(context,item.name,()async=>NearbyOfferData(
  heading:service?'Services & offerings':'Products & offerings',
  description:label,verified:true,service:service,canBuy:false,
  overview:item.details.aboutBusiness,
  address:address,accent:teyzaMapCategoryColor(group),
  locationNotice:item.mapPending?'Business address verified. Map placement is awaiting verification.':'',
  businessCover:PublicBusinessCover(details:item.details,verified:true),
  businessImage:PublicBusinessArtwork(details:item.details,verified:true,fit:BoxFit.contain,fallback:const ColoredBox(color:Color(0xffe6f2ef),child:Icon(Icons.storefront_outlined,color:Color(0xff07575a)))),
  chat:businessChatAction(context,verified:true,onChat:ListingChat.forBusiness(context,item.id,item.name)),
  call:businessCallAction(context,verified:true,phone:item.details.phone),
  directions:direction==null?null:()=>unawaited(openPublicContact(context,direction)),
  payment:item.details.paymentLabel,online:'Online orders not available',delivery:'Delivery not enabled',collection:'Collection not enabled',
  empty:service?'No published services or prices yet.':'No published products or prices yet.',
  unavailable:'Online ordering and bookings require separate activation.',
 ),premium:true));
}

List<String> verifiedLookupQueries(String query,List<String> areas){
 final q=query.trim();
 return q.isNotEmpty?(q.length>=2&&q.length<=80?[q]:const []):
  <String>{for(final a in areas)if(a.trim().length>=2&&a.trim().length<=80)a.trim()}.take(2).toList();
}
String verifiedLookupScope(String query,List<String> areas)=>verifiedLookupQueries(query,areas).join('\u0000');
class VerifiedBusinessResultsPanel extends StatefulWidget {
  final String query;
  final List<String> areas;
  final Set<String> excludedIds;
  final VerifiedBusinessSearch search;
  final ValueChanged<String> onViewAll;
  final void Function(String,List<VerifiedBusinessListing>)? onResults;
  const VerifiedBusinessResultsPanel({super.key,required this.query,required this.areas,
    required this.search,required this.onViewAll,this.excludedIds=const {},this.onResults});
  @override State<VerifiedBusinessResultsPanel> createState()=>_VerifiedBusinessResultsPanelState();
}
class _VerifiedBusinessResultsPanelState extends State<VerifiedBusinessResultsPanel>{
  Timer? timer;
  int generation=0;
  bool loading=false,failed=false;
  List<VerifiedBusinessListing> results=[];
  String get query=>widget.query.trim();
  List<String> get queries=>verifiedLookupQueries(query,widget.areas);
  String get scope=>queries.join('\u0000');
  late String previousScope;
  @override void initState(){super.initState();previousScope=scope;schedule();}
  @override void didUpdateWidget(covariant VerifiedBusinessResultsPanel old){
    super.didUpdateWidget(old);if(previousScope!=scope){previousScope=scope;schedule();}
  }
  @override void dispose(){generation++;timer?.cancel();super.dispose();}
  void schedule(){
    timer?.cancel();final seq=++generation,requested=queries;
    results=[];failed=false;loading=requested.isNotEmpty;
    if(requested.isEmpty)return;
    timer=Timer(const Duration(milliseconds:350),()async{
      final found=<String,VerifiedBusinessListing>{};bool error=false;
      for(final q in requested){
        try{
          final rows=await widget.search(q).timeout(const Duration(seconds:20));
          if(!mounted||seq!=generation)return;
          for(final row in rows){found[row.id.isNotEmpty?row.id:row.name+'\u0000'+row.address]=row;}
        }catch(_){error=true;}
        if(!mounted||seq!=generation)return;
      }
      if(mounted&&seq==generation){setState((){results=found.values.toList();failed=error;loading=false;});widget.onResults?.call(requested.join('\u0000'),results);}
    });
  }
  @override Widget build(BuildContext context){
    if(widget.onResults!=null||queries.isEmpty)return const SizedBox.shrink();
    final rows=results.where((x)=>!widget.excludedIds.contains(x.id)&&(query.isNotEmpty||x.mapPending)).toList();
    if(query.isEmpty&&!loading&&!failed&&rows.isEmpty)return const SizedBox.shrink();
    return Padding(padding:const EdgeInsets.fromLTRB(12,0,12,8),child:Card(child:Padding(
      padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Text(query.isNotEmpty?'Verified business matches':'Verified businesses in your area',style:Theme.of(context).textTheme.titleSmall),
        const Text('Address-based listings · not limited to map radius',style:TextStyle(fontSize:12)),
        if(loading)const LinearProgressIndicator(),
        if(!loading&&failed)const Text('Some verified listings could not load. Open search to retry.'),
        if(!loading&&!failed&&rows.isEmpty&&query.isNotEmpty)const Text('No additional verified listings found.'),
        for(final row in rows.take(3)) ListTile(contentPadding:EdgeInsets.zero,
          leading:const Icon(Icons.verified_outlined,color:TeyzaDesign.forest),title:Text(row.name),
          subtitle:Text(verifiedPublicAddress(row.address,[row.area,row.city]),maxLines:2,overflow:TextOverflow.ellipsis),
          trailing:const Icon(Icons.chevron_right),onTap:()=>openVerifiedBusinessProfile(context,row)),
        TextButton(onPressed:()=>widget.onViewAll(queries.first),child:const Text('View all verified businesses')),
      ]))));
  }
}
