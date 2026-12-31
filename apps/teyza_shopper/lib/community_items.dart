import 'dart:convert';
import 'dart:math' show Random;
import 'item_photos.dart';
import 'community_trust.dart';
import 'community_evidence_page.dart' show communityOwnEvidenceQa;
import 'community_ownership_page.dart';
import 'shopper_delivery_profile.dart';
import 'dart:typed_data';
import 'package:flutter/material.dart';

import 'package:latlong2/latlong.dart';
import 'shopper_design.dart';
import 'teyza_native_map.dart';

// Publication requires both a verified server profile and an active market.
const communityItemsQa = bool.fromEnvironment('TEYZA_COMMUNITY_ITEMS_QA');
const communityListingFeeCents = 1500;
const communityBookingFeeBasisPoints = 1000;
const communityBusinessMonthlyCents = 9900;
const communityCategories = [
  'Cars and vehicles', 'Machinery and industrial equipment',
  'Tools and garden equipment', 'Home appliances', 'Electronics and computers',
  'Furniture and household items', 'Events and party equipment',
  'Sports and outdoors', 'Photography and audio', 'Clothing and accessories',
  'Other items',
];
bool communityNeedsExtraReview(String category) =>
  category == 'Cars and vehicles' || category == 'Machinery and industrial equipment';
enum CommunityListingKind { lend, sell }
enum CommunityCondition { newItem, used }
String communityMoney(int cents) => 'R${(cents ~/ 100)}.${(cents % 100).toString().padLeft(2, '0')}';

int? communityPriceCents(String raw) {
  final match = RegExp(r'^(\d{1,6})(?:[.,](\d{1,2}))?$').firstMatch(raw.trim());
  if (match == null) return null;
  final cents = int.parse(match[1]!) * 100 +
      int.parse((match[2] ?? '').padRight(2, '0'));
  return cents > 0 ? cents : null;
}
class CommunityRentalQuote {
  final int dailyCents, days;
  CommunityRentalQuote(this.dailyCents, this.days) {
    if (dailyCents <= 0 || dailyCents > 99999999 || days < 1 || days > 90) {
      throw ArgumentError('Invalid rental fee or duration');
    }
  }
  int get rentalCents => dailyCents * days;
  // Round the fee half-up to the nearest cent, never apply it to a deposit.
  int get feeCents => (rentalCents * communityBookingFeeBasisPoints + 5000) ~/ 10000;
  int get totalCents => rentalCents + feeCents;
}

class CommunityRentalOffer {
  final String id, title, area, category;
  final int dailyCents;
  final CommunityCondition? condition;
  final CommunityListingKind kind;
  final LatLng approximatePoint;
  // Must be a server-published approximate neighbourhood point, not an address.
  const CommunityRentalOffer({required this.id, required this.title,
    required this.area, required this.category, required this.dailyCents,
    required this.approximatePoint,this.condition,this.kind=CommunityListingKind.lend});
}

String communityOfferPrice(CommunityRentalOffer offer)=>offer.kind==CommunityListingKind.lend?'${communityMoney(offer.dailyCents)}/day':communityMoney(offer.dailyCents);
String communityOfferLabel(CommunityRentalOffer offer)=>'${offer.kind==CommunityListingKind.lend?'For rent':'For sale'} · ${offer.condition==CommunityCondition.newItem?'New':offer.condition==CommunityCondition.used?'Used':'Condition not specified'}';
bool communityOfferMatches(CommunityRentalOffer offer,{CommunityListingKind? kind,CommunityCondition? condition})=>
 (kind==null||offer.kind==kind)&&(condition==null||offer.condition==condition);

class CommunityBorrowPage extends StatefulWidget {
  final LatLng point;
  final String area;
  final int radius;
  final bool nativeMap;
  final List<CommunityRentalOffer> approvedOffers;
  const CommunityBorrowPage({super.key, required this.point, required this.area,
    required this.radius, this.nativeMap = false, this.approvedOffers = const []});
  @override State<CommunityBorrowPage> createState() => _CommunityBorrowPageState();
}

class _CommunityBorrowPageState extends State<CommunityBorrowPage> {
  String query = '';
  String? category;
  CommunityListingKind? kind=CommunityListingKind.lend;
  CommunityCondition? condition;
  CommunityRentalOffer? selected;
  int? days = 1;
  int revision = 0;
  late LatLng center = widget.point;
  List<CommunityRentalOffer> get rows => widget.approvedOffers.where((o) =>
    communityOfferMatches(o,kind:kind,condition:condition) && (category==null||o.category==category) && o.dailyCents > 0 && const Distance().as(LengthUnit.Kilometer,widget.point,o.approximatePoint)<=widget.radius &&
    ('${o.title} ${o.category} ${o.area}').toLowerCase().contains(query.trim().toLowerCase())).toList();
  void choose(CommunityRentalOffer row) => setState(() {
    selected = row; center = row.approximatePoint; revision++;
  });
  @override Widget build(BuildContext context) {
    final offers = rows;
    final offer = offers.contains(selected) ? selected : null;
    final quote = offer != null && offer.kind==CommunityListingKind.lend && days != null ? CommunityRentalQuote(offer.dailyCents, days!) : null;
    return Scaffold(backgroundColor: Colors.white, appBar: AppBar(title: const Text('Buy or rent near you')),
      body: SafeArea(child: ListView(padding: const EdgeInsets.all(16), children: [
        TextButton.icon(onPressed:()=>Navigator.push(context,MaterialPageRoute<void>(builder:(_)=>const HandoverPreview())),icon:const Icon(Icons.camera_alt_outlined),label:const Text('Practise handover photos')),
        Text('${widget.area} · within ${widget.radius} km',style:const TextStyle(fontWeight:FontWeight.w700)),
        const SizedBox(height:8),
        const Text('Find things to buy or rent in your neighbourhood. The map displays approximate pickup areas only.'),
        const SizedBox(height:12),
        TextField(key:const ValueKey('community-borrow-search'), decoration:const InputDecoration(prefixIcon:Icon(Icons.search),labelText:'Search cars, appliances, machinery and more',border:OutlineInputBorder()), onChanged:(value)=>setState((){query=value;selected=null;})),
        const SizedBox(height:8),
        Wrap(spacing:8,children:[
          ChoiceChip(label:const Text('All listings'),selected:kind==null,onSelected:(_)=>setState((){kind=null;selected=null;})),
          ChoiceChip(label:const Text('For sale'),selected:kind==CommunityListingKind.sell,onSelected:(_)=>setState((){kind=CommunityListingKind.sell;selected=null;})),
          ChoiceChip(label:const Text('For rent'),selected:kind==CommunityListingKind.lend,onSelected:(_)=>setState((){kind=CommunityListingKind.lend;selected=null;})),
        ]),
        Wrap(spacing:8,children:[
          ChoiceChip(label:const Text('Any condition'),selected:condition==null,onSelected:(_)=>setState((){condition=null;selected=null;})),
          ChoiceChip(label:const Text('New'),selected:condition==CommunityCondition.newItem,onSelected:(_)=>setState((){condition=CommunityCondition.newItem;selected=null;})),
          ChoiceChip(label:const Text('Used'),selected:condition==CommunityCondition.used,onSelected:(_)=>setState((){condition=CommunityCondition.used;selected=null;})),
        ]),
        DropdownButtonFormField<String>(key:const ValueKey('community-borrow-category'),initialValue:category,isExpanded:true,
          decoration:const InputDecoration(labelText:'Category'),items:[
            const DropdownMenuItem(value:'',child:Text('All categories')),
            for(final c in communityCategories)DropdownMenuItem(value:c,child:Text(c,overflow:TextOverflow.ellipsis)),
          ],onChanged:(v)=>setState((){category=v==''?null:v;selected=null;})),
        const SizedBox(height:12),
        if(widget.nativeMap) SizedBox(height:240,child:ClipRRect(borderRadius:BorderRadius.circular(20), child:TeyzaNativeMap(
          center:center,origin:widget.point,radius:widget.radius,confirmed:true,
          businesses:[for(final row in offers)TeyzaMapPoint(row.id,row.approximatePoint,'retail',false,name:row.title,price:communityOfferPrice(row))],
          cameraRevision:revision,topInset:0,bottomInset:0,selected:offer?.id,focus:offer?.approximatePoint,
          onSelect:(id){for(final row in offers){if(row.id==id){choose(row);break;}}},
          onCenterChanged:(p)=>center=p,onPan:(){},namedPins:true))),
        const SizedBox(height:8),
        if (offers.isEmpty) const Card(child:Padding(padding:EdgeInsets.all(16),child:Text('Community marketplace preview. No matching active listings yet; booking and payments are not enabled.'))),
        for(final row in offers) Card(child:ListTile(
          title:Text(row.title),subtitle:Text('${communityOfferLabel(row)} · ${row.area}'),
          trailing:Text(communityOfferPrice(row),style:const TextStyle(fontWeight:FontWeight.bold)),onTap:()=>choose(row))),
        if(offer!=null)...[
          const SizedBox(height:12),
          Text(offer.title,style:Theme.of(context).textTheme.titleLarge),
          Text(communityOfferLabel(offer)),
          if(offer.kind==CommunityListingKind.lend)TextFormField(initialValue:'1',key:const ValueKey('community-borrow-days'),keyboardType:TextInputType.number,
            decoration:const InputDecoration(labelText:'Number of days (1–90)'),onChanged:(value)=>setState((){
              final n=int.tryParse(value);days=n!=null&&n>=1&&n<=90?n:null;
            })),
          if(quote!=null)...[
            ListTile(contentPadding:EdgeInsets.zero,title:const Text('Rental'),trailing:Text(communityMoney(quote.rentalCents))),
            ListTile(contentPadding:EdgeInsets.zero,title:const Text('Teyza booking fee (10%)'),trailing:Text(communityMoney(quote.feeCents))),
            ListTile(contentPadding:EdgeInsets.zero,title:const Text('Total before any deposit'),trailing:Text(communityMoney(quote.totalCents),style:const TextStyle(fontWeight:FontWeight.bold))),
            const Text('Illustrative quote only; dates, availability and deposit must be confirmed by the server.'),
          ],
          const SizedBox(height:8),
          FilledButton(onPressed:null,child:Text(offer.kind==CommunityListingKind.lend?'Request booking · not enabled':'Buy · not enabled')),
        ]
      ])));
  }
}

class CommunityListingPage extends StatefulWidget {
  final CommunityListingKind kind;
  final String initialArea;
  final Future<Uint8List?> Function()? pickPhoto;
  final Future<Data187> Function()? profileStatus;
  final Future<ShopperDeliveryProfile?> Function(String uid)? savedAddress;
  const CommunityListingPage({super.key,required this.kind,this.initialArea='',this.pickPhoto,this.profileStatus,this.savedAddress});
  @override State<CommunityListingPage> createState()=>_CommunityListingPageState();
}
class _CommunityListingPageState extends State<CommunityListingPage> {
  final form = GlobalKey<FormState>();
  final title = TextEditingController(), description = TextEditingController(), price = TextEditingController();
  late final area = TextEditingController(text:widget.pickPhoto!=null?widget.initialArea:'');
  CommunityCondition condition=CommunityCondition.used;
  String? category;
  final shots=List<ItemShot?>.filled(3,null);
  bool owns=false, review=false, allowed=false, sending=false, verifiedAreaReady=false;
  final uid=communitySession?.userId;
  String get role=>lend?'lender':'seller';
  String result='';
  String? request;
  @override void initState(){super.initState();refresh();}
  Future<void> refresh()async{
    if(uid==null||communitySession?.anonymousShopper!=false)return;
    if(mounted)setState((){allowed=false;verifiedAreaReady=false;});
    if(widget.pickPhoto==null){
      try{
        final saved=await (widget.savedAddress?.call(uid!)??ShopperDeliveryProfileStore().load(uid)).timeout(const Duration(seconds:3));
        if(!mounted||uid!=communitySession?.userId)return;
        final suggestion=saved==null?'':saved.area.trim().isNotEmpty?saved.area.trim():saved.city.trim();
        setState(()=>area.text=suggestion);
      }catch(_){}
    }
    try{
      final r=await (widget.profileStatus?.call()??marketCall('status',{'role':role},owner:uid));
      if(mounted&&uid==communitySession?.userId)setState((){
        final verifiedArea=r['area'];
        final hasVerifiedArea=r['verified']==true&&verifiedArea is String&&verifiedArea.trim().isNotEmpty;
        verifiedAreaReady=hasVerifiedArea;
        allowed=hasVerifiedArea&&r['publishing']==true;
        if(verifiedArea is String&&hasVerifiedArea){area.text=verifiedArea.trim();}

        result=allowed?'Profile verified':r['verified']==true?'Publishing is currently unavailable.':'Complete your profile before publishing.';
      });
    }catch(e){if(mounted)setState((){verifiedAreaReady=false;result='Profile verification offline. Complete your profile when verification is available.';});}
  }
  Future<void> publish()async{
    if(!allowed||sending||uid==null||uid!=communitySession?.userId||!owns||shots.contains(null))return;
    setState(()=>sending=true);
    request??=base64UrlEncode(List.generate(24,(_)=>Random.secure().nextInt(256)));
    try{
      final r=await marketCall('publish',{'request':request,'role':role,'title':title.text.trim(),'description':description.text.trim(),
        'category':category,'condition':condition.name,'confirmed':owns,'cents':communityPriceCents(price.text),
        'photos':[for(final s in shots)base64Encode(s!.visible)]},owner:uid);
      if(r['id'] is! String)throw const MarketProblem('Publication unconfirmed.');
      if(mounted){ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Published to Near You')));Navigator.pop(context);}
    }catch(e){if(mounted)setState(()=>result=marketError(e));}
    finally{if(mounted)setState(()=>sending=false);}
  }
  bool get lend => widget.kind==CommunityListingKind.lend;
  @override void dispose(){title.dispose();description.dispose();price.dispose();area.dispose();super.dispose();}
  Future<void> next()async{
    if(!form.currentState!.validate())return;
    if(shots.contains(null)||!owns){
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Add three views and confirm ownership before reviewing.')));return;
    }
    if(communityOwnEvidenceQa&&widget.pickPhoto==null){
      final session=communitySession;
      if(session==null||uid==null||session.userId!=uid)return;
      final id=await Navigator.push<String>(context,MaterialPageRoute(builder:(_)=>CommunityOwnershipPage(session:session,category:category!,condition:condition==CommunityCondition.newItem?'new':'used',transactionKind:lend?'rent':'sale',itemName:title.text.trim(),photoHashes:shots.map((s)=>s!.fingerprint).toList())));
      if(!mounted||uid!=communitySession?.userId||id==null)return;
      result='Item evidence received. Awaiting private review.';
    }
    setState(()=>review=true);
  }
  String? requiredText(String? value,int max)=>value==null||value.trim().isEmpty||value.trim().length>max?'Enter up to $max characters':null;
  @override Widget build(BuildContext context)=>Scaffold(backgroundColor:Colors.white,
    appBar:AppBar(title:Text(lend?'Lend an item':'Sell one item'),leading:review?IconButton(icon:const Icon(Icons.arrow_back),onPressed:sending?null:()=>setState(()=>review=false)):null),
    body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
      TrustEntry(role,refresh:refresh),
      if(communityOwnEvidenceQa&&communitySession!=null)TextButton(onPressed:()=>Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityOwnerInvitePage(session:communitySession!))),child:const Text('Have a private owner invitation?')),
      Text(lend?'Earn from items you already own':'Give an unused item a new home',style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:8),
      Text(result.isEmpty?'Your verified neighbourhood will appear on Near You.':result),
      const SizedBox(height:16),
      if(!review) Form(key:form,child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        ItemPhotos(shots:shots,picker:widget.pickPhoto,changed:()=>setState(()=>owns=false)),
        const SizedBox(height:12),
        DropdownButtonFormField<String>(key:const ValueKey('community-listing-category'),initialValue:category,isExpanded:true,
          decoration:const InputDecoration(labelText:'Item category'),items:[
          for(final c in communityCategories)DropdownMenuItem(value:c,child:Text(c,overflow:TextOverflow.ellipsis)),
          ],validator:(v)=>v==null?'Choose a category':null,onChanged:(v)=>setState(()=>category=v)),
        if(category!=null&&communityNeedsExtraReview(category!))const Text('Vehicles and machinery require additional ownership, condition, insurance and safety review before booking.'),
        TextFormField(controller:title,decoration:const InputDecoration(labelText:'Item name'),validator:(v)=>requiredText(v,100)),
        TextFormField(controller:description,decoration:const InputDecoration(labelText:'Description and condition details'),maxLines:3,validator:(v)=>requiredText(v,500)),
        const SizedBox(height:12),
        SegmentedButton<CommunityCondition>(segments:const [ButtonSegment(value:CommunityCondition.newItem,label:Text('New')),ButtonSegment(value:CommunityCondition.used,label:Text('Used'))],selected:{condition},onSelectionChanged:(v)=>setState(()=>condition=v.first)),
        TextFormField(key:const ValueKey('community-listing-area'),controller:area,readOnly:widget.pickPhoto==null,decoration:InputDecoration(labelText:'Neighbourhood / town (not street address)',helperText:verifiedAreaReady?'Automatically filled from your verified profile':'Saved account area, if available. Verification required.'),validator:(v)=>widget.pickPhoto!=null?requiredText(v,80):null),
        TextFormField(controller:price,decoration:InputDecoration(labelText:lend?'Daily rental price (R)':'Selling price (R)'),keyboardType:const TextInputType.numberWithOptions(decimal:true),validator:(v)=>communityPriceCents(v??'')==null?'Enter a valid amount above R0':null),
        const SizedBox(height:8),
        CheckboxListTile(contentPadding:EdgeInsets.zero,value:owns,onChanged:(v)=>setState(()=>owns=v??false),title:const Text('All three photos show the same item. I own it or have permission to list it.')),
        Text(lend?'Free to list. R15 once from your first completed rental.':'Free to list. R15 from your completed sale.'),
        const SizedBox(height:12),
        FilledButton(key:const ValueKey('community-review'),onPressed:next,child:const Text('Review item'))
      ]))else...[
        ItemPhotos(shots:shots,review:true,changed:(){}),
        Text(title.text,style:Theme.of(context).textTheme.titleLarge),
        Text('${condition==CommunityCondition.newItem?'New':'Used'} · ${lend?'For rent':'For sale'} · ${area.text}'),
        Text(category!),
        Text(description.text),
        if(communityNeedsExtraReview(category!))const Text('Additional checks required before publication.'),
        ListTile(contentPadding:EdgeInsets.zero,title:Text(lend?'Your rental rate per day':'Your sale price'),trailing:Text(communityMoney(communityPriceCents(price.text)!))),
        if(lend)const Text('Borrowers pay your rental price plus a separate 10% Teyza booking fee.'),
        const Divider(),
        ListTile(contentPadding:EdgeInsets.zero,title:const Text('Once-off success fee'),trailing:Text(communityMoney(communityListingFeeCents),style:const TextStyle(fontWeight:FontWeight.bold,color:TeyzaDesign.forest))),
        const Text('No upfront payment. The fee comes from the first completed transaction. Identity and item checks apply.'),
        const SizedBox(height:12),
        FilledButton(onPressed:allowed&&!sending&&uid==communitySession?.userId?publish:null,child:Text(sending?'Publishing…':'Publish')),
        TextButton(onPressed:sending?null:()=>setState(()=>review=false),child:const Text('Edit item')),
      ]
    ])));
}

Future<void> communitySellChooser(BuildContext context, {required VoidCallback openBusiness, required VoidCallback openIndividual}) async {
  final choice=await showModalBottomSheet<String>(context:context,showDragHandle:true,builder:(context)=>SafeArea(child:Padding(padding:const EdgeInsets.all(18),child:Column(mainAxisSize:MainAxisSize.min,children:[
    Text('How would you like to sell?',style:Theme.of(context).textTheme.titleLarge),
    ListTile(leading:const Icon(Icons.sell_outlined),title:const Text('Sell one item'),subtitle:const Text('R15 on successful sale · New or used'),trailing:const Icon(Icons.chevron_right),onTap:()=>Navigator.pop(context,'individual')),
    ListTile(leading:const Icon(Icons.storefront_outlined),title:const Text('Sell as a business'),subtitle:const Text('R99/month · Existing business selling membership'),trailing:const Icon(Icons.chevron_right),onTap:()=>Navigator.pop(context,'business')),
  ]))));
  if(!context.mounted)return;
  if(choice=='individual')openIndividual();
  if(choice=='business')openBusiness();
}
