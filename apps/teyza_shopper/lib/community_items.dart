import 'community_trust.dart';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:latlong2/latlong.dart';
import 'shopper_design.dart';
import 'teyza_native_map.dart';

// Private QA until the VPS listing, booking, moderation and transaction
// settlement routes exist. No user data is transmitted in this preview.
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
  final LatLng approximatePoint;
  // Must be a server-published approximate neighbourhood point, not an address.
  const CommunityRentalOffer({required this.id, required this.title,
    required this.area, required this.category, required this.dailyCents,
    required this.approximatePoint});
}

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
  CommunityRentalOffer? selected;
  int? days = 1;
  int revision = 0;
  late LatLng center = widget.point;
  List<CommunityRentalOffer> get rows => widget.approvedOffers.where((o) =>
    (category==null||o.category==category) && o.dailyCents > 0 && const Distance().as(LengthUnit.Kilometer,widget.point,o.approximatePoint)<=widget.radius &&
    ('${o.title} ${o.category} ${o.area}').toLowerCase().contains(query.trim().toLowerCase())).toList();
  void choose(CommunityRentalOffer row) => setState(() {
    selected = row; center = row.approximatePoint; revision++;
  });
  @override Widget build(BuildContext context) {
    final offers = rows;
    final offer = offers.contains(selected) ? selected : null;
    final quote = offer != null && days != null ? CommunityRentalQuote(offer.dailyCents, days!) : null;
    return Scaffold(backgroundColor: Colors.white, appBar: AppBar(title: const Text('Borrow near you')),
      body: SafeArea(child: ListView(padding: const EdgeInsets.all(16), children: [
        const TrustEntry('borrower'),
        Text('${widget.area} · within ${widget.radius} km',style:const TextStyle(fontWeight:FontWeight.w700)),
        const SizedBox(height:8),
        const Text('Find things to rent in your neighbourhood. The map displays approximate pickup areas only.'),
        const SizedBox(height:12),
        TextField(key:const ValueKey('community-borrow-search'), decoration:const InputDecoration(prefixIcon:Icon(Icons.search),labelText:'Search cars, appliances, machinery and more',border:OutlineInputBorder()), onChanged:(value)=>setState((){query=value;selected=null;})),
        const SizedBox(height:8),
        DropdownButtonFormField<String>(key:const ValueKey('community-borrow-category'),initialValue:category,isExpanded:true,
          decoration:const InputDecoration(labelText:'Category'),items:[
            const DropdownMenuItem(value:'',child:Text('All categories')),
            for(final c in communityCategories)DropdownMenuItem(value:c,child:Text(c,overflow:TextOverflow.ellipsis)),
          ],onChanged:(v)=>setState((){category=v==''?null:v;selected=null;})),
        const SizedBox(height:12),
        if(widget.nativeMap) SizedBox(height:240,child:ClipRRect(borderRadius:BorderRadius.circular(20), child:TeyzaNativeMap(
          center:center,origin:widget.point,radius:widget.radius,confirmed:true,
          businesses:[for(final row in offers)TeyzaMapPoint(row.id,row.approximatePoint,'retail',false,name:row.title,price:'${communityMoney(row.dailyCents)}/day')],
          cameraRevision:revision,topInset:0,bottomInset:0,selected:offer?.id,focus:offer?.approximatePoint,
          onSelect:(id){for(final row in offers){if(row.id==id){choose(row);break;}}},
          onCenterChanged:(p)=>center=p,onPan:(){},namedPins:true))),
        const SizedBox(height:8),
        if (offers.isEmpty) const Card(child:Padding(padding:EdgeInsets.all(16),child:Text('Rental marketplace preview. No active rental listings available yet; booking and payments are not enabled.'))),
        for(final row in offers) Card(child:ListTile(
          title:Text(row.title),subtitle:Text(row.area),
          trailing:Text('${communityMoney(row.dailyCents)}/day',style:const TextStyle(fontWeight:FontWeight.bold)),onTap:()=>choose(row))),
        if(offer!=null)...[
          const SizedBox(height:12),
          Text(offer.title,style:Theme.of(context).textTheme.titleLarge),
          TextFormField(initialValue:'1',key:const ValueKey('community-borrow-days'),keyboardType:TextInputType.number,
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
          const FilledButton(onPressed:null,child:Text('Request booking · not enabled')),
        ]
      ])));
  }
}

class CommunityListingPage extends StatefulWidget {
  final CommunityListingKind kind;
  final String initialArea;
  final Future<Uint8List?> Function()? pickPhoto;
  const CommunityListingPage({super.key,required this.kind,this.initialArea='',this.pickPhoto});
  @override State<CommunityListingPage> createState()=>_CommunityListingPageState();
}
class _CommunityListingPageState extends State<CommunityListingPage> {
  final form = GlobalKey<FormState>();
  final title = TextEditingController(), description = TextEditingController(), price = TextEditingController();
  late final area = TextEditingController(text:widget.initialArea);
  CommunityCondition condition=CommunityCondition.used;
  String? category;
  Uint8List? photo;
  bool owns=false, review=false, picking=false;
  bool get lend => widget.kind==CommunityListingKind.lend;
  @override void dispose(){title.dispose();description.dispose();price.dispose();area.dispose();super.dispose();}
  Future<void> addPhoto() async {
    if(picking)return;
    setState(()=>picking=true);
    try {
      Uint8List? bytes;
      if(widget.pickPhoto!=null){bytes=await widget.pickPhoto!();}
      else{
        final file=await ImagePicker().pickImage(source:ImageSource.gallery,maxWidth:1200,maxHeight:1200,imageQuality:85);
        if(file!=null&&await file.length()<=5*1024*1024)bytes=await file.readAsBytes();
      }
      if(mounted&&bytes!=null&&bytes.isNotEmpty&&bytes.length<=5*1024*1024)setState(()=>photo=bytes);
    }catch(_){if(mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Photo could not be added. Please try another image.')));}
    finally{if(mounted)setState(()=>picking=false);}
  }
  void next(){
    if(!form.currentState!.validate())return;
    if(photo==null||!owns){
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Add a photo and confirm ownership before reviewing.')));return;
    }
    setState(()=>review=true);
  }
  String? requiredText(String? value,int max)=>value==null||value.trim().isEmpty||value.trim().length>max?'Enter up to $max characters':null;
  @override Widget build(BuildContext context)=>Scaffold(backgroundColor:Colors.white,
    appBar:AppBar(title:Text(lend?'Lend an item':'Sell one item'),leading:review?IconButton(icon:const Icon(Icons.arrow_back),onPressed:()=>setState(()=>review=false)):null),
    body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
      if(lend)const TrustEntry('lender'),
      Text(lend?'Earn from items you already own':'Give an unused item a new home',style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:8),
      const Text('Preview only. Your draft stays on this screen; nothing is published or charged.'),
      const SizedBox(height:16),
      if(!review) Form(key:form,child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        OutlinedButton.icon(key:const ValueKey('community-photo'),onPressed:picking?null:addPhoto,icon:const Icon(Icons.add_a_photo_outlined),label:Text(photo==null?'Add product photo':'Change product photo')),
        if(photo!=null)SizedBox(height:140,child:Image.memory(photo!,fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Center(child:Icon(Icons.broken_image_outlined)))),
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
        TextFormField(controller:area,decoration:const InputDecoration(labelText:'Neighbourhood / town (not street address)'),validator:(v)=>requiredText(v,80)),
        TextFormField(controller:price,decoration:InputDecoration(labelText:lend?'Daily rental price (R)':'Selling price (R)'),keyboardType:const TextInputType.numberWithOptions(decimal:true),validator:(v)=>communityPriceCents(v??'')==null?'Enter a valid amount above R0':null),
        const SizedBox(height:8),
        CheckboxListTile(contentPadding:EdgeInsets.zero,value:owns,onChanged:(v)=>setState(()=>owns=v??false),title:const Text('I own the item or have permission to list it.')),
        Text(lend?'Free to list. R15 once from your first completed rental.':'Free to list. R15 from your completed sale.'),
        const SizedBox(height:12),
        FilledButton(key:const ValueKey('community-review'),onPressed:next,child:const Text('Review item'))
      ]))else...[
        if(photo!=null)SizedBox(height:140,child:Image.memory(photo!,fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Center(child:Icon(Icons.broken_image_outlined)))),
        Text(title.text,style:Theme.of(context).textTheme.titleLarge),
        Text('${condition==CommunityCondition.newItem?'New':'Used'} · ${area.text}'),
        Text(category!),
        Text(description.text),
        if(communityNeedsExtraReview(category!))const Text('Additional checks required before publication.'),
        ListTile(contentPadding:EdgeInsets.zero,title:Text(lend?'Your rental rate per day':'Your sale price'),trailing:Text(communityMoney(communityPriceCents(price.text)!))),
        if(lend)const Text('Borrowers pay your rental price plus a separate 10% Teyza booking fee.'),
        const Divider(),
        ListTile(contentPadding:EdgeInsets.zero,title:const Text('Once-off success fee'),trailing:Text(communityMoney(communityListingFeeCents),style:const TextStyle(fontWeight:FontWeight.bold,color:TeyzaDesign.forest))),
        const Text('No upfront payment. The fee comes from the first completed transaction. Identity and item checks apply.'),
        const SizedBox(height:12),
        const FilledButton(onPressed:null,child:Text('Publish · not enabled')),
        TextButton(onPressed:()=>setState(()=>review=false),child:const Text('Edit item')),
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
