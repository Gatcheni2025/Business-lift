import 'dart:convert';
import 'dart:math' show Random;
import 'item_photos.dart';
import 'community_trust.dart';
import 'community_evidence_page.dart' show communityOwnEvidenceQa, communityReviewedDraftQa, communityOnboardingQa, ownEvidenceCall, privateJpeg, EvidenceProblem;
import 'community_ownership_page.dart';
import 'community_promotion.dart';
import 'community_payment_page.dart';
import 'community_public_browse.dart';
import 'teyza_mobile_api.dart';
import 'lender_availability.dart';
import 'listing_chat.dart' show businessMessages;
import 'shopper_delivery_profile.dart';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show compute;
import 'package:crypto/crypto.dart';

import 'package:latlong2/latlong.dart';
import 'shopper_design.dart';
import 'teyza_native_map.dart';

// Publication requires both a verified server profile and an active market.
const communityItemsQa = bool.fromEnvironment('TEYZA_COMMUNITY_ITEMS_QA');
const communityListingFeeCents = 1500;
const communityBookingFeeBasisPoints = 1200;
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
String communityDailyPrice(int cents) => '${communityMoney(cents)} / day';
int communityRentalDays(DateTime start, DateTime end) {
  final from = DateTime.utc(start.year, start.month, start.day);
  final to = DateTime.utc(end.year, end.month, end.day);
  return to.difference(from).inDays + 1;
}

int? communityPriceCents(String raw) {
  final match = RegExp(r'^(\d{1,6})(?:[.,](\d{1,2}))?$').firstMatch(raw.trim());
  if (match == null) return null;
  final cents = int.parse(match[1]!) * 100 +
      int.parse((match[2] ?? '').padRight(2, '0'));
  return cents > 0 ? cents : null;
}
class CommunityRentalQuote {
  final int dailyCents, days, deliveryCents;
  CommunityRentalQuote(this.dailyCents, this.days, {this.deliveryCents = 0}) {
    if (dailyCents <= 0 || dailyCents > 99999999 || days < 1 || deliveryCents < 0) {
      throw ArgumentError('Invalid rental fee or duration');
    }
  }
  int get rentalCents => dailyCents * days;
  // Round the fee half-up to the nearest cent, never apply it to a deposit.
  int get feeCents => ((rentalCents + deliveryCents) * communityBookingFeeBasisPoints + 5000) ~/ 10000;
  int get totalCents => rentalCents + deliveryCents + feeCents;
}

class CommunityRentalOffer {
  final String id, title, area, category;
  final int dailyCents, deliveryCents;
  final CommunityCondition? condition;
  final CommunityListingKind kind;
  final LatLng approximatePoint;
  // Only an authoritative public listing projection may supply this value.
  final int? promotionEndsAt;
  final bool publicBrowse;
  bool sponsoredAt(int now)=>communityPromotionQa&&promotionEndsAt!=null&&promotionEndsAt!>now;
  // Must be a server-published approximate neighbourhood point, not an address.
  const CommunityRentalOffer({required this.id, required this.title,
    required this.area, required this.category, required this.dailyCents,
    required this.approximatePoint,this.deliveryCents=0,this.condition,this.kind=CommunityListingKind.lend,this.promotionEndsAt,this.publicBrowse=false});
}

String communityOfferPrice(CommunityRentalOffer offer)=>offer.kind==CommunityListingKind.lend?communityDailyPrice(offer.dailyCents):communityMoney(offer.dailyCents);
String communityOfferLabel(CommunityRentalOffer offer)=>'${offer.kind==CommunityListingKind.lend?'For rent':'For sale'} · ${offer.condition==CommunityCondition.newItem?'New':offer.condition==CommunityCondition.used?'Used':'Condition not specified'}';
bool communityOfferMatches(CommunityRentalOffer offer,{CommunityListingKind? kind,CommunityCondition? condition})=>
 (kind==null||offer.kind==kind)&&(condition==null||offer.condition==condition);

class CommunityBorrowPage extends StatefulWidget {
  final LatLng point;
  final String area;
  final int radius;
  final bool nativeMap;
  final List<CommunityRentalOffer> approvedOffers;
  final String? initialItemId;
  final Future<bool> Function()? signIn;
  final VoidCallback? onVerifyBorrower;
  final TeyzaMobileApi? availabilityApi;
  const CommunityBorrowPage({super.key, required this.point, required this.area,
    required this.radius, this.nativeMap = false, this.approvedOffers = const [],this.initialItemId,this.signIn,this.onVerifyBorrower,this.availabilityApi});
  @override State<CommunityBorrowPage> createState() => _CommunityBorrowPageState();
}

class _CommunityBorrowPageState extends State<CommunityBorrowPage> {
  String query = '';
  String? category;
  CommunityListingKind? kind=communityPublicBrowseQa?null:CommunityListingKind.lend;
  CommunityCondition? condition;
  CommunityRentalOffer? selected;
  DateTime? startDate, endDate;
  bool delivery = false;
  int? get days {
    if (startDate == null || endDate == null) return null;
    final count = communityRentalDays(startDate!, endDate!);
    return count >= 1 ? count : null;
  }
  int revision = 0;
  late LatLng center = widget.point;
  List<CommunityRentalOffer> get rows {
    final matched=widget.approvedOffers.where((o) =>
    communityOfferMatches(o,kind:kind,condition:condition) && (category==null||o.category==category) && o.dailyCents > 0 && const Distance().as(LengthUnit.Kilometer,widget.point,o.approximatePoint)<=widget.radius &&
    ('${o.title} ${o.category} ${o.area}').toLowerCase().contains(query.trim().toLowerCase())).toList();
    if(!communityPromotionQa)return matched;
    final now=DateTime.now().millisecondsSinceEpoch;
    final first=matched.where((o)=>o.sponsoredAt(now)).take(3).toList();
    return [...first,...matched.where((o)=>!first.contains(o))];
  }
  @override void initState(){super.initState();for(final row in widget.approvedOffers){if(row.id==widget.initialItemId){selected=row;center=row.approximatePoint;break;}}}
  void choose(CommunityRentalOffer row) => setState(() {
    selected = row; center = row.approximatePoint; revision++;
  });
  Future<void> openPayment(CommunityRentalOffer offer)async{
    if(communitySession?.anonymousShopper!=false||communitySession?.userId==null){
      if(widget.signIn==null||!await widget.signIn!()||!mounted)return;
    }
    final session=communitySession;
    if(!mounted||session==null||session.anonymousShopper||session.userId==null)return;
    await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityPaymentPage(session:session,itemId:offer.id,purpose:offer.kind==CommunityListingKind.sell?'buy':'rent',title:offer.title,days:offer.kind==CommunityListingKind.sell?1:days!)));
  }
  @override Widget build(BuildContext context) {
    final offers = rows;
    final offer = offers.contains(selected) ? selected : null;
    final quote = offer != null && offer.kind==CommunityListingKind.lend && days != null ? CommunityRentalQuote(offer.dailyCents, days!, deliveryCents: delivery ? offer.deliveryCents : 0) : null;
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
          leading:row.publicBrowse?SizedBox(width:58,height:58,child:PublicItemPicture(row.id,0,key:ValueKey(row.id))):null,
          title:Text(row.title),subtitle:Text((row.sponsoredAt(DateTime.now().millisecondsSinceEpoch)?'Sponsored · ':'')+'${communityOfferLabel(row)} · ${row.area}'),
          trailing:Text(communityOfferPrice(row),style:const TextStyle(fontWeight:FontWeight.bold)),onTap:()=>choose(row))),
        if(offer!=null)...[
          const SizedBox(height:12),
          Text(offer.title,style:Theme.of(context).textTheme.titleLarge),
          if(offer.publicBrowse)SizedBox(height:200,child:PageView(children:[for(int j=0;j<3;j++)PublicItemPicture(offer.id,j)])),
          Text(communityOfferLabel(offer)),
          if(offer.kind==CommunityListingKind.lend)...[
            Text(communityDailyPrice(offer.dailyCents),style:const TextStyle(fontWeight:FontWeight.w800)),
            OutlinedButton(key:const ValueKey('community-borrow-start'),onPressed:()async{
              final now=DateTime.now(),today=DateTime(now.year,now.month,now.day);
              final picked=await showDatePicker(context:context,firstDate:today,lastDate:DateTime(today.year+10,today.month,today.day),initialDate:startDate??today);
              if(picked!=null)setState((){startDate=picked;if(endDate!=null&&endDate!.isBefore(picked))endDate=picked;});
            },child:Text(startDate==null?'Choose start date':'Start ${startDate!.toIso8601String().substring(0,10)}')),
            OutlinedButton(key:const ValueKey('community-borrow-end'),onPressed:startDate==null?null:()async{
              final picked=await showDatePicker(context:context,firstDate:startDate!,lastDate:DateTime(startDate!.year+10,startDate!.month,startDate!.day),initialDate:endDate??startDate!);
              if(picked!=null)setState(()=>endDate=picked);
            },child:Text(endDate==null?'Choose end date':'End ${endDate!.toIso8601String().substring(0,10)}')),
            if(days!=null)Text('$days day${days==1?'':'s'} · ${communityDailyPrice(offer.dailyCents)}',key:const ValueKey('community-borrow-days')),
            if(offer.deliveryCents>0)SwitchListTile(contentPadding:EdgeInsets.zero,title:Text('Delivery ${communityMoney(offer.deliveryCents)}'),value:delivery,onChanged:(value)=>setState(()=>delivery=value)),
            LenderAvailabilityCalendar(listingId:offer.id,session:communitySession,api:widget.availabilityApi),
          ],
          if(quote!=null) Container(
            margin: const EdgeInsets.only(top: 8),
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
            decoration: BoxDecoration(color: const Color(0xFFF4FAF7), borderRadius: BorderRadius.circular(20), border: Border.all(color: const Color(0xFFD5E6DC))),
            child: Column(children: [
            ListTile(contentPadding:EdgeInsets.zero,title:Text('${communityDailyPrice(offer.dailyCents)} · $days day${days==1?'':'s'}'),trailing:Text(communityMoney(quote.rentalCents))),
            ListTile(contentPadding:EdgeInsets.zero,title:Text('Rental · $days day${days==1?'':'s'}'),trailing:Text(communityMoney(quote.rentalCents))),
            if(quote.deliveryCents>0)ListTile(contentPadding:EdgeInsets.zero,title:const Text('Delivery'),trailing:Text(communityMoney(quote.deliveryCents))),
            ListTile(contentPadding:EdgeInsets.zero,title:const Text('Teyza transaction fee (12%)'),trailing:Text(communityMoney(quote.feeCents))),
            ListTile(contentPadding:EdgeInsets.zero,title:const Text('R15 charged once when the lender accepts, from the lender payout'),trailing:Text(communityMoney(communityListingFeeCents))),
            ListTile(contentPadding:EdgeInsets.zero,title:const Text('Total before any deposit'),trailing:Text(communityMoney(quote.totalCents),style:const TextStyle(fontWeight:FontWeight.bold))),
            const Text('The refundable deposit has no Teyza fee. Dates, availability and deposit are confirmed by the server.'),
          ])),
          const SizedBox(height:8),
          if(offer.kind==CommunityListingKind.lend&&widget.onVerifyBorrower!=null)OutlinedButton.icon(onPressed:widget.onVerifyBorrower,icon:const Icon(Icons.verified_user_outlined),label:const Text('Borrower verification')),
          FilledButton(onPressed:communityPaymentQa&&offer.publicBrowse&&(offer.kind==CommunityListingKind.sell||days!=null)?()=>openPayment(offer):null,child:Text(communityPaymentQa&&offer.publicBrowse?(offer.kind==CommunityListingKind.lend?'Borrow · Review payment':'Buy · Review payment'):(offer.kind==CommunityListingKind.lend?'Request booking · not enabled':'Buy · not enabled'))),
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
  final Future<Data187> Function(String,Data187)? reviewedDraftRequest;
  final Future<String?> Function(List<String>)? reviewedOwnership;
  const CommunityListingPage({super.key,required this.kind,this.initialArea='',this.pickPhoto,this.profileStatus,this.savedAddress,this.reviewedDraftRequest,this.reviewedOwnership});
  @override State<CommunityListingPage> createState()=>_CommunityListingPageState();
}
class _CommunityListingPageState extends State<CommunityListingPage> {
  final form = GlobalKey<FormState>();
  final listScroll=ScrollController();
  final title = TextEditingController(), description = TextEditingController(), price = TextEditingController(), lateFee = TextEditingController(), deliveryPrice = TextEditingController();
  late final area = TextEditingController(text:widget.pickPhoto!=null?widget.initialArea:'');
  CommunityCondition condition=CommunityCondition.used;
  String? category;
  final shots=List<ItemShot?>.filled(3,null);
  bool owns=false, publicConsent=false, review=false, allowed=false, sending=false, verifiedAreaReady=false;
  final uid=communitySession?.userId;
  final sessionAtOpen=communitySession;
  bool accountChanged=false;
  bool get current=>mounted&&!accountChanged&&uid!=null&&communitySession?.userId==uid&&communitySession?.anonymousShopper==false;
  void accountUpdated(){if(!mounted||sessionAtOpen?.userId==uid)return;clearPreview();setState((){accountChanged=true;allowed=false;savedDrafts=[];reviewedPhotos=null;itemCaseId=null;for(var i=0;i<shots.length;i++){shots[i]=null;}});}
  String get role=>lend?'lender':'seller';
  String result='';
  String? request, itemCaseId;
  List<Uint8List>? reviewedPhotos;
  bool draftSaved=false, draftChecking=false, onboardingComplete=false, privateAddressSaved=false, controlledTest=false, profileApproved=false;
  List<Data187> savedDrafts=[];
  bool profileLoading=false,profileLoaded=false,profileSaved=false,draftsLoaded=false,showAddForm=false;
  String? previewItemId;
  List<MemoryImage> previewImages=[];
  bool previewLoading=false;
  String previewMessage='';
  int previewRevision=0;
  // Keep synthetic and legacy integration tests on their original form path.
  bool get ownerDashboard=>reviewedDraftMode&&communityOnboardingQa&&widget.pickPhoto==null;
  bool get showDashboard=>ownerDashboard&&!showAddForm&&!review;
  void clearPreview(){
    previewRevision++;
    for(final provider in previewImages){provider.evict();}
    previewImages=[];previewItemId=null;previewLoading=false;previewMessage='';
  }
  Future<void> previewItem(Data187 d)async{
    if(!current||!profileLoaded||profileLoading||!communityPublicBrowseQa||controlledTest||
        d['reviewState']!='approved_for_publication')return;
    final id=d['itemCaseId'] as String;
    if(previewItemId==id){setState(clearPreview);return;}
    setState((){clearPreview();previewItemId=id;previewLoading=true;});
    final revision=previewRevision;
    try{
      // Existing owner-authenticated, read-only preview. A preview does not
      // create or consent to a public listing and never exposes the address.
      final out=await reviewedCall('publication-preview',{'itemCaseId':id,'area':'Approximate pickup area'});
      if(!current||previewRevision!=revision)return;
      final raw=out['photos'],meta=out['preview'];
      if(out['publishing']!=false||out['booking']!=false||out['payments']!=false||
          meta is! Map||meta['title']!=d['title']||meta['cents']!=d['cents']||
          raw is! List||raw.length!=3)throw const FormatException('Unconfirmed preview');
      final images=<MemoryImage>[];
      for(final v in raw){
        if(v is! String||v.isEmpty||v.length>2666668)throw const FormatException('Invalid image');
        final b=base64Decode(v);
        if(b.length<4||b.length>2000000||b[0]!=0xff||b[1]!=0xd8)throw const FormatException('Invalid image');
        images.add(MemoryImage(b));
      }
      if(current&&previewRevision==revision)setState(()=>previewImages=images);
    }catch(_){if(current&&previewRevision==revision)setState(()=>previewMessage='Saved photo preview is unavailable. Try again later.');}
    finally{if(current&&previewRevision==revision)setState(()=>previewLoading=false);}
  }
  Future<void> manageProfile()async{
    if(!current||profileLoading)return;
    await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>TrustPage(role)));
    if(current){await refresh();await loadDrafts();}
  }
  Future<void> openAddItem()async{
    if(!current||profileLoading)return;
    if(!onboardingComplete){await manageProfile();if(!current||!onboardingComplete)return;}
    setState((){clearPreview();showAddForm=true;});
    if(listScroll.hasClients)listScroll.jumpTo(0);
  }
  Future<void> returnToDashboard()async{
    if(sending||!current)return;
    setState((){
      showAddForm=false;review=false;draftSaved=false;itemCaseId=null;reviewedPhotos=null;
      for(var i=0;i<shots.length;i++){shots[i]=null;}
      title.clear();description.clear();price.clear();lateFee.clear();deliveryPrice.clear();category=null;condition=CommunityCondition.used;
      owns=false;publicConsent=false;request=null;result='';
    });
    if(listScroll.hasClients)listScroll.jumpTo(0);
    await refresh();await loadDrafts();
  }
  Future<void> openMessages()async{
    final session=communitySession;
    if(!current||session==null)return;
    await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>businessMessages(session)));
  }
  Future<void> openBanking()async{
    final session=communitySession;
    if(!current||session==null||!profileApproved||!communityPaymentQa)return;
    await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityPayoutPage(session:session,role:role)));
  }
  bool get reviewedDraftMode=>communityOwnEvidenceQa&&communityReviewedDraftQa&&(widget.pickPhoto==null||widget.reviewedDraftRequest!=null);
  @override void initState(){super.initState();sessionAtOpen?.addListener(accountUpdated);refresh();if(reviewedDraftMode)loadDrafts();}
  Future<Data187> reviewedCall(String action,Data187 body)async{
    final session=communitySession;
    if(session==null||uid==null||session.userId!=uid||session.anonymousShopper)throw const MarketProblem('Sign in to Teyza first.');
    return widget.reviewedDraftRequest?.call(action,body)??ownEvidenceCall(session,uid!,action,body);
  }
  String reviewedError(Object e)=>e is EvidenceProblem?e.message:marketError(e);
  Future<void> loadDrafts()async{
    if(!reviewedDraftMode||uid==null||uid!=communitySession?.userId||draftChecking)return;
    setState((){draftChecking=true;clearPreview();});
    try{
      final response=await reviewedCall('my-drafts',{});
      if(response['publishing']!=false||response['booking']!=false||response['payments']!=false||response['drafts'] is! List)throw const MarketProblem('Saved drafts could not be confirmed.');
      final rows=(response['drafts'] as List).whereType<Map<String,dynamic>>().where((r)=>r['itemCaseId'] is String&&r['title'] is String&&r['cents'] is int&&r['kind']==(lend?'rent':'sale')).take(20).toList();
      if(mounted&&uid==communitySession?.userId)setState((){savedDrafts=rows;draftsLoaded=true;if(itemCaseId!=null&&rows.any((r)=>r['itemCaseId']==itemCaseId)){draftSaved=true;reviewedPhotos=null;result='Saved private draft confirmed. Refresh its review status.';}});
    }catch(_){if(mounted&&uid==communitySession?.userId)setState((){draftsLoaded=false;savedDrafts=[];result='Saved listings are unavailable. Refresh to check their visibility.';});}
    finally{if(mounted)setState(()=>draftChecking=false);}
  }
  Future<void> checkDraft(String id)async{
    if(draftChecking||uid==null||uid!=communitySession?.userId)return;
    setState(()=>draftChecking=true);
    try{
      final r=await reviewedCall('listing-status',{'itemCaseId':id});
      if(r['publishing']!=false||r['payments']!=false||r['booking']!=false)throw const MarketProblem('Unexpected review status. No listing was published.');
      final state=r['state'];
      if(mounted&&uid==communitySession?.userId)setState(()=>result=switch(state){
        'approved_for_preview'=>'Manual review approved for testing. Public listing is not yet enabled.',
        'approved_for_publication'=>'Item approved. Refresh your saved drafts for its visibility status.',
        'awaiting_item_approval'=>'Item evidence reviewed. Awaiting explicit approval.',
        'revoked'=>'Private approval withdrawn. This item cannot be published.',
        'additional_safety_review_required'=>'Additional ownership and safety checks are required.',
        'needs_correction'=>'More information is needed. Contact Teyza before resubmitting.',
        'manual_follow_up'=>'Your item needs additional review.',
        'profile_approval_required'||'item_approval_required'=>'Profile or ownership review is still required.',
        _=>'Item saved. Awaiting private review.',
      });
    }catch(e){if(mounted&&uid==communitySession?.userId)setState(()=>result=reviewedError(e));}
    finally{if(mounted)setState(()=>draftChecking=false);}
  }
  Future<void> saveReviewedDraft()async{
    final id=itemCaseId,photos=reviewedPhotos;
    if(!reviewedDraftMode||sending||draftSaved||id==null||photos==null||uid!=communitySession?.userId)return;
    setState(()=>sending=true);
    try{
      final r=await reviewedCall('listing-draft',{'itemCaseId':id,'title':title.text.trim(),'description':description.text.trim(),'category':category,'condition':condition==CommunityCondition.newItem?'new':'used','kind':lend?'rent':'sale','cents':communityPriceCents(price.text),'photos':photos.map(base64Encode).toList(),if(communityPublicBrowseQa&&!controlledTest)...{'publicConsent':publicConsent,'publicConsentVersion':'public-item-browse-auto-v1'}});
      if(r['itemCaseId']!=id||r['state']!='draft_received'||r['publishing']!=false||r['booking']!=false||r['payments']!=false)throw const MarketProblem('Draft not confirmed. Refresh saved drafts before retrying.');
      if(lend&&communitySession!=null){try{
        final daily=communityPriceCents(price.text);
        final late=lateFee.text.trim().isEmpty?daily:communityPriceCents(lateFee.text)??(lateFee.text.trim()=='0'?0:null);
        final delivery=deliveryPrice.text.trim().isEmpty?0:communityPriceCents(deliveryPrice.text)??(deliveryPrice.text.trim()=='0'?0:null);
        await TeyzaMobileApi(communitySession!).call('lender_listing_save',{'listingId':id,'title':title.text.trim(),'dailyRateCents':daily,if(late!=null)'lateFeeCentsPerDay':late,if(delivery!=null)'deliveryCents':delivery});
      }catch(_){}}
      if(mounted&&uid==communitySession?.userId)setState((){draftSaved=true;reviewedPhotos=null;result=communityPublicBrowseQa&&!controlledTest?'Item saved. Approved items automatically appear on the map and Near You.':'Item and photos saved for private review. You can leave and check the status later.';});
    }catch(e){if(mounted&&uid==communitySession?.userId)setState(()=>result='Ownership reference received, but item draft was not confirmed. Refresh saved drafts before retrying. '+reviewedError(e));}
    finally{if(mounted)setState(()=>sending=false);}
  }
  Future<void> refresh()async{
    if(uid==null||communitySession?.anonymousShopper!=false)return;
    if(mounted)setState((){allowed=false;verifiedAreaReady=false;onboardingComplete=false;privateAddressSaved=false;controlledTest=false;profileApproved=false;profileLoading=true;profileLoaded=false;});
    if(widget.pickPhoto==null){
      try{
        final saved=await (widget.savedAddress?.call(uid!)??ShopperDeliveryProfileStore().load(uid)).timeout(const Duration(seconds:3));
        if(!mounted||uid!=communitySession?.userId)return;
        final suggestion=saved==null?'':saved.area.trim().isNotEmpty?saved.area.trim():saved.city.trim();
        setState(()=>area.text=suggestion);
      }catch(_){}
    }
    if(communityOnboardingQa&&widget.pickPhoto==null&&widget.profileStatus==null){
      try{
        final c=await reviewedCall('contact-status',{'role':role}), e=await reviewedCall('status',{'role':role});
        if(mounted&&uid==communitySession?.userId)setState((){
          privateAddressSaved=c['addressSaved']==true;profileApproved=e['profileAdmissionState']=='approved';
          profileSaved=c['profileSaved']==true||e['profileSaved']==true||e['state']=='evidence_received'&&e['profileRole']==role;profileLoaded=true;
          controlledTest=c['syntheticOnly']==true;
          if(controlledTest&&category!=null&&!controlledItemCategories.contains(category))category=null;
          onboardingComplete=c['phoneVerified']==true&&c['addressSaved']==true&&e['state']=='evidence_received'&&e['profileRole']==role;
          result=onboardingComplete?(profileApproved?'Profile approved. Manage your saved listings or add an item.':'Profile evidence received. You can save an item for private review.'):'Complete mobile, address and your own identity evidence before ownership review.';
        });
      }catch(e){if(mounted&&uid==communitySession?.userId)setState(()=>result=reviewedError(e));}
      finally{if(mounted)setState(()=>profileLoading=false);}
      return;
    }
    try{
      final r=await (widget.profileStatus?.call()??marketCall('status',{'role':role},owner:uid));
      if(mounted&&uid==communitySession?.userId)setState((){
        final verifiedArea=r['area'];
        final hasVerifiedArea=r['verified']==true&&verifiedArea is String&&verifiedArea.trim().isNotEmpty;
        profileLoaded=true;profileSaved=r['verified']==true;
        verifiedAreaReady=hasVerifiedArea;
        allowed=hasVerifiedArea&&r['publishing']==true;
        if(verifiedArea is String&&hasVerifiedArea){area.text=verifiedArea.trim();}

        result=allowed?'Profile verified':r['verified']==true?'Publishing is currently unavailable.':'Complete your profile before publishing.';
      });
    }catch(e){if(mounted)setState((){verifiedAreaReady=false;result='Profile verification offline. Complete your profile when verification is available.';});}
    finally{if(mounted)setState(()=>profileLoading=false);}
  }
  Future<void> publish()async{
    if(reviewedDraftMode||!allowed||sending||uid==null||uid!=communitySession?.userId||!owns||shots.contains(null))return;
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
  @override void dispose(){sessionAtOpen?.removeListener(accountUpdated);clearPreview();listScroll.dispose();reviewedPhotos=null;title.dispose();description.dispose();price.dispose();lateFee.dispose();deliveryPrice.dispose();area.dispose();super.dispose();}
  Future<void> next()async{
    if(sending)return;
    if(communityOnboardingQa&&widget.pickPhoto==null&&!onboardingComplete){
      await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>TrustPage(role)));
      if(mounted)await refresh();
      return;
    }
    if(!form.currentState!.validate())return;
    if(shots.contains(null)||!owns){
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Add three views and confirm ownership before reviewing.')));return;
    }
    if(communityPublicBrowseQa&&!controlledTest&&!publicConsent){
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Confirm item visibility before submitting for approval.')));return;
    }
    if(reviewedDraftMode||communityOwnEvidenceQa&&widget.pickPhoto==null){
      final session=communitySession;
      if(session==null||uid==null||session.userId!=uid)return;
      List<Uint8List>? prepared;
      if(reviewedDraftMode){
        setState(()=>sending=true);
        try{prepared=widget.pickPhoto!=null?shots.map((s)=>privateJpeg(s!.visible)).toList():await Future.wait(shots.map((s)=>compute(privateJpeg,s!.visible)));
          if(prepared.map((b)=>sha256.convert(b).toString()).toSet().length!=3)throw const FormatException('Duplicate item photos.');
        }catch(_){if(mounted)setState(()=>result='Retake three distinct item photos before review.');return;}
        finally{if(mounted)setState(()=>sending=false);}
        if(!mounted||uid!=communitySession?.userId)return;
      }
      final hashes=prepared==null?shots.map((s)=>s!.fingerprint).toList():prepared.map((p)=>sha256.convert(p).toString()).toList();
      final id=await (widget.reviewedOwnership?.call(hashes)??Navigator.push<String>(context,MaterialPageRoute(builder:(_)=>CommunityOwnershipPage(session:session,category:category!,condition:condition==CommunityCondition.newItem?'new':'used',transactionKind:lend?'rent':'sale',itemName:title.text.trim(),photoHashes:hashes,controlledTest:controlledTest))));
      if(reviewedDraftMode&&mounted&&uid==communitySession?.userId&&id!=null){
        setState((){itemCaseId=id;reviewedPhotos=prepared;review=true;result='Ownership evidence received. Saving the exact item draft.';});
        await saveReviewedDraft();return;
      }
      if(!mounted||uid!=communitySession?.userId||id==null)return;
      result='Item evidence received. Awaiting private review.';
    }
    setState(()=>review=true);
  }
  String? requiredText(String? value,int max)=>value==null||value.trim().isEmpty||value.trim().length>max?'Enter up to $max characters':null;
  bool isPublished(Data187 d)=>d['reviewState']=='approved_for_publication'&&d['publicState']=='published';
  String listingVisibility(Data187 d){
    if(d['publicState']=='withdrawn'||d['reviewState']=='revoked')return 'Withdrawn · Not public';
    if(isPublished(d))return 'Live on map & Near You';
    if(d['reviewState']=='needs_correction'||d['reviewState']=='manual_follow_up')return 'Needs attention · Not public';
    if(d['reviewState']=='additional_safety_review_required')return 'Safety review required';
    if(d['publicState']=='pending_public_review')return 'Awaiting Admin approval';
    if(d['reviewState']=='approved_for_publication')return 'Approved · Not public';
    return 'Awaiting private review';
  }
  Future<void> consentSavedItem(Data187 d)async{
    if(!current||draftChecking)return;
    final confirmed=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
      title:const Text('Show your previously saved item?'),
      content:const Text('This item was saved before automatic public listing was introduced. I consent to showing its approved title, description, price, product photos and approximate pickup area on the map and Near You. My exact address, ID and bank details stay private.'),
      actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Not now')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Confirm visibility'))]));
    if(confirmed==true&&current){
      try{final out=await reviewedCall('publication-auto-consent',{'itemCaseId':d['itemCaseId'],'consent':true,'consentVersion':'public-item-browse-auto-v1'});
        if(out['state']=='pending_public_review'&&current)setState(()=>result='Visibility consent saved. Admin will approve the public item.');
        if(current)await loadDrafts();
      }catch(e){if(current)setState(()=>result=reviewedError(e));}
    }
  }
  Future<void> withdrawPublicItem(Data187 d)async{
    if(!current||draftChecking)return;
    final confirmed=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
      title:const Text('Withdraw this public listing?'),
      actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Withdraw'))]));
    if(confirmed==true&&current){
      try{await reviewedCall('publication-withdraw',{'itemCaseId':d['itemCaseId']});if(current)await loadDrafts();}
      catch(e){if(current)setState(()=>result=reviewedError(e));}
    }
  }
  Widget metricTile(String label,String value,IconData icon)=>Expanded(child:Container(
    margin:const EdgeInsets.symmetric(horizontal:3),padding:const EdgeInsets.symmetric(vertical:12,horizontal:5),
    decoration:BoxDecoration(color:const Color(0xFFF0F7F3),borderRadius:BorderRadius.circular(16)),
    child:Column(children:[
      Icon(icon,color:TeyzaDesign.forest,size:21),const SizedBox(height:6),
      Text(value,style:const TextStyle(fontSize:23,fontWeight:FontWeight.bold,color:TeyzaDesign.forest)),
      Text(label,textAlign:TextAlign.center,style:const TextStyle(fontSize:12)),
    ])));
  Widget dashboardItem(Data187 d){
    final selected=previewItemId==d['itemCaseId'];
    final live=isPublished(d);
    final category=d['category'] is String?d['category'] as String:'Item';
    final condition=d['condition']=='new'?'New':d['condition']=='used'?'Used':'Condition not specified';
    final canPreview=communityPublicBrowseQa&&profileLoaded&&!profileLoading&&!controlledTest&&d['reviewState']=='approved_for_publication';
    return Card(
      key:ValueKey('community-owner-item-'+(d['itemCaseId'] as String)),margin:const EdgeInsets.only(bottom:12),
      elevation:0,shape:RoundedRectangleBorder(side:const BorderSide(color:Color(0xFFE0E9E5)),borderRadius:BorderRadius.circular(18)),
      child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Row(crossAxisAlignment:CrossAxisAlignment.start,children:[
          InkWell(onTap:canPreview?()=>previewItem(d):null,borderRadius:BorderRadius.circular(14),
          child:Container(width:58,height:58,decoration:BoxDecoration(color:const Color(0xFFE8F4EF),borderRadius:BorderRadius.circular(14)),
            child:selected&&previewImages.isNotEmpty?ClipRRect(borderRadius:BorderRadius.circular(14),child:Image(image:previewImages.first,fit:BoxFit.cover,errorBuilder:(_,__,___)=>const Icon(Icons.image_not_supported_outlined))):
              Icon(canPreview?Icons.photo_library_outlined:lend?Icons.handyman_outlined:Icons.inventory_2_outlined,color:TeyzaDesign.forest))),
          const SizedBox(width:12),
          Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text(d['title'] as String,style:const TextStyle(fontWeight:FontWeight.w800,fontSize:17)),
            Text('$category · $condition',style:const TextStyle(color:Colors.black54)),
            Text(lend?communityDailyPrice(d['cents'] as int):communityMoney(d['cents'] as int),style:const TextStyle(fontWeight:FontWeight.w700,fontSize:16)),
            const SizedBox(height:6),
            Container(padding:const EdgeInsets.symmetric(horizontal:9,vertical:5),decoration:BoxDecoration(color:live?const Color(0xFFE0F4E8):const Color(0xFFF4F0E7),borderRadius:BorderRadius.circular(12)),
              child:Text(listingVisibility(d),style:TextStyle(fontWeight:FontWeight.w600,fontSize:12,color:live?TeyzaDesign.forest:const Color(0xFF795B28)))),
          ])),
        ]),
        const SizedBox(height:8),
        Wrap(spacing:8,runSpacing:4,children:[
          OutlinedButton.icon(onPressed:draftChecking?null:()async{await checkDraft(d['itemCaseId'] as String);if(current)ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(result)));},icon:const Icon(Icons.fact_check_outlined,size:18),label:const Text('Review status')),
          if(canPreview)OutlinedButton.icon(onPressed:()=>previewItem(d),icon:const Icon(Icons.photo_library_outlined,size:18),label:Text(selected?'Hide photos':'Preview photos')),
        ]),
        if(lend&&communitySession!=null)LenderAvailabilityCalendar(listingId:d['itemCaseId'] as String,session:communitySession,lenderCanEdit:true),
        if(selected)...[
          if(previewLoading)const LinearProgressIndicator(),
          if(previewMessage.isNotEmpty)Text(previewMessage),
          if(previewImages.isNotEmpty) Row(children:[
            for(final photo in previewImages)Expanded(child:Padding(padding:const EdgeInsets.all(3),
              child:AspectRatio(aspectRatio:1,child:ClipRRect(borderRadius:BorderRadius.circular(10),
                child:Image(image:photo,fit:BoxFit.cover,errorBuilder:(_,__,___)=>const Icon(Icons.image_not_supported_outlined)))))),
          ]),
        ]else if(!canPreview)const Text('Saved photo preview becomes available after item approval.',style:TextStyle(fontSize:12,color:Colors.black54)),
        if(communityPublicBrowseQa&&d['publicState']=='not_submitted'&&!controlledTest)
          OutlinedButton.icon(onPressed:draftChecking?null:()=>consentSavedItem(d),icon:const Icon(Icons.visibility_outlined),label:const Text('Confirm visibility for saved item')),
        if(communityPublicBrowseQa&&['pending_public_review','approved_browse_locked','published'].contains(d['publicState']))
          TextButton(onPressed:draftChecking?null:()=>withdrawPublicItem(d),child:const Text('Withdraw public listing')),
        // A listing appears after consent and approval; charging the success
        // fee is not part of the visibility workflow.
        CommunityPromotionPanel(listing:d),
      ])));
  }
  List<Widget> dashboard(BuildContext context){
    final live=savedDrafts.where(isPublished).length;
    final profileTitle=profileLoading?'Checking your saved profile…':!profileLoaded?'Profile status unavailable':
      profileApproved&&onboardingComplete?'Profile approved':onboardingComplete?'Profile saved · Awaiting review':
      profileSaved?'Saved profile · Needs attention':'Complete your '+role+' profile';
    return [
      Text(lend?'Manage your rentals':'Manage your items for sale',style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:5),
      Text(lend?'Track items, visibility and your rental activity.':'Track your listings, visibility and sales activity.'),
      const SizedBox(height:14),
      Card(elevation:0,color:const Color(0xFFE9F6F0),child:ListTile(
        key:const ValueKey('community-owner-profile'),
        leading:Icon(profileApproved&&onboardingComplete?Icons.verified_user_outlined:Icons.shield_outlined,color:TeyzaDesign.forest),
        title:Text(profileTitle,style:const TextStyle(fontWeight:FontWeight.w700)),
        subtitle:Text(profileLoading?'Loading saved status':!profileLoaded?'Refresh to check your account':
          onboardingComplete?'Your mobile, private address and evidence are saved.':'Your private verification details'),
        trailing:const Icon(Icons.chevron_right),
        onTap:!current||profileLoading?null:!profileLoaded?refresh:manageProfile,
      )),
      const SizedBox(height:10),
      Row(children:[
        metricTile('Saved items',draftsLoaded?savedDrafts.length.toString():'—',Icons.inventory_2_outlined),
        metricTile('Visible',draftsLoaded?live.toString():'—',Icons.public),
        metricTile('Not public',draftsLoaded?(savedDrafts.length-live).toString():'—',Icons.lock_outline),
      ]),
      const SizedBox(height:14),
      FilledButton.icon(key:const ValueKey('community-owner-add-item'),onPressed:current&&profileLoaded&&!profileLoading?openAddItem:null,
        icon:const Icon(Icons.add),label:Text(lend?'Add item to lend':'Add item to sell')),
      const SizedBox(height:6),
      Card(elevation:0,shape:RoundedRectangleBorder(side:const BorderSide(color:Color(0xFFE0E9E5)),borderRadius:BorderRadius.circular(16)),
        child:Column(children:[
          const ListTile(leading:Icon(Icons.visibility_outlined),title:Text('Listing views'),subtitle:Text('View counts are not available yet.'),trailing:Text('—')),
          const Divider(height:1,indent:16,endIndent:16),
          ListTile(key:const ValueKey('community-owner-messages'),leading:const Icon(Icons.chat_bubble_outline),
            title:const Text('Messages'),subtitle:const Text('My Teyza conversations · Item enquiries are not connected yet.'),
            trailing:const Icon(Icons.chevron_right),onTap:current?openMessages:null),
          const Divider(height:1,indent:16,endIndent:16),
          ListTile(
            key:const ValueKey('community-owner-get-paid'),leading:const Icon(Icons.account_balance_outlined),
            title:const Text('Get paid'),subtitle:Text(!communityPaymentQa?'Banking is not enabled for this build':profileApproved?'Banking details · Manual Admin review':'Available after profile approval'),
            trailing:const Icon(Icons.chevron_right),onTap:profileApproved&&communityPaymentQa&&current?openBanking:null),
        ])),
      const SizedBox(height:14),
      Row(children:[
        const Expanded(child:Text('My listings',style:TextStyle(fontWeight:FontWeight.w800,fontSize:18))),
        TextButton.icon(onPressed:current&&!draftChecking&&!profileLoading?()async{await refresh();await loadDrafts();}:null,icon:const Icon(Icons.refresh,size:18),label:const Text('Refresh')),
      ]),
      if(draftChecking)const LinearProgressIndicator(),
      if(!draftChecking&&!draftsLoaded)const Text('Saved listings could not be loaded. Refresh to try again.'),
      if(draftsLoaded&&savedDrafts.isEmpty)const Card(elevation:0,child:Padding(padding:EdgeInsets.all(16),child:Text('No saved items yet. Use Add item to get started.'))),
      if(result.isNotEmpty)Padding(padding:const EdgeInsets.only(bottom:10),child:Text(result)),
      for(final d in savedDrafts)dashboardItem(d),
      if(communitySession!=null)TextButton(
        onPressed:current?()=>Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityOwnerInvitePage(session:communitySession!))):null,
        child:const Text('Have a private owner invitation?')),
    ];
  }
  @override Widget build(BuildContext context)=>(accountChanged||uid!=communitySession?.userId)?Scaffold(appBar:AppBar(title:const Text('Account changed')),body:const Center(child:Text('Sign in again before opening a saved review.'))):Scaffold(backgroundColor:Colors.white,
    appBar:AppBar(title:Text(showDashboard?(lend?'Lender dashboard':'Seller dashboard'):(lend?'Lend an item':'Sell one item')),
      leading:ownerDashboard&&(review||showAddForm)?IconButton(icon:const Icon(Icons.arrow_back),onPressed:sending?null:returnToDashboard):
        review?IconButton(icon:const Icon(Icons.arrow_back),onPressed:sending?null:reviewedDraftMode&&itemCaseId!=null?()=>Navigator.pop(context):()=>setState(()=>review=false)):null),
    body:SafeArea(child:ListView(controller:listScroll,padding:const EdgeInsets.all(20),children:[
      if(showDashboard)...dashboard(context)else...[
      if(!ownerDashboard||!profileLoaded||!onboardingComplete)TrustEntry(role,refresh:refresh),
      if(communityPaymentQa&&communitySession!=null&&profileApproved)
        OutlinedButton.icon(onPressed:()=>Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityPayoutPage(session:communitySession!,role:role))),icon:const Icon(Icons.account_balance_outlined),label:const Text('Get paid · Banking details')),
      if(communityOwnEvidenceQa&&communitySession!=null)TextButton(onPressed:()=>Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityOwnerInvitePage(session:communitySession!))),child:const Text('Have a private owner invitation?')),
      Text(lend?'Earn from items you already own':'Give an unused item a new home',style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:8),
      Text(result.isEmpty?'Your verified neighbourhood will appear on Near You.':result),
      const SizedBox(height:16),
      if(reviewedDraftMode&&!review&&!ownerDashboard)...[
        Row(children:[const Expanded(child:Text('Your saved review drafts',style:TextStyle(fontWeight:FontWeight.w700))),TextButton(onPressed:draftChecking?null:loadDrafts,child:const Text('Refresh'))]),
        if(draftChecking)const LinearProgressIndicator(),
        for(final d in savedDrafts)...[
          ListTile(title:Text(d['title'] as String),subtitle:Text((d['publicState']=='published'?'Published item · ':d['reviewState']=='approved_for_publication'?'Approved, not public · ':'Private draft · ')+communityMoney(d['cents'] as int)),trailing:const Icon(Icons.chevron_right),onTap:draftChecking?null:()=>checkDraft(d['itemCaseId'] as String)),
          if(communityPublicBrowseQa&&d['publicState']=='not_submitted'&&communitySession!=null)
            OutlinedButton.icon(onPressed:()async{
              final confirmed=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Show your previously saved item?'),content:const Text('This item was saved before automatic public listing was introduced. I consent to showing its approved title, description, price, product photos and approximate pickup area on the map and Near You. My exact address, ID and bank details stay private.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Not now')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Confirm visibility'))]));
              if(confirmed==true&&mounted){try{final out=await reviewedCall('publication-auto-consent',{'itemCaseId':d['itemCaseId'],'consent':true,'consentVersion':'public-item-browse-auto-v1'});if(out['state']=='pending_public_review'&&mounted)setState(()=>result='Visibility consent saved. Admin will approve the public item.');if(mounted)await loadDrafts();}catch(e){if(mounted)setState(()=>result=reviewedError(e));}}
            },icon:const Icon(Icons.visibility_outlined),label:const Text('Confirm visibility for saved item')),
          if(communityPublicBrowseQa&&['pending_public_review','approved_browse_locked','published'].contains(d['publicState']))...[
            Text(switch(d['publicState']){'pending_public_review'=>'Awaiting Admin approval · Automatically visible after approval','approved_browse_locked'=>'Approved · Public browse not yet enabled','published'=>'Live on the map and Near You',_=>''}),
            TextButton(onPressed:()async{final confirmed=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Withdraw this public listing?'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Withdraw'))]));if(confirmed==true&&mounted){try{await reviewedCall('publication-withdraw',{'itemCaseId':d['itemCaseId']});if(mounted)await loadDrafts();}catch(e){if(mounted)setState(()=>result=reviewedError(e));}}},child:const Text('Withdraw public listing')),
          ],
          if(communityPaymentQa&&d['reviewState']=='approved_for_publication'&&communitySession!=null)
            OutlinedButton.icon(onPressed:()=>Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityPaymentPage(session:communitySession!,itemId:d['itemCaseId'] as String,purpose:'listing',title:d['title'] as String))),icon:const Icon(Icons.payments_outlined),label:const Text('Review listing payment · R15')),
          CommunityPromotionPanel(listing:d),
        ],
      ],
      if(!review) Form(key:form,child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        ItemPhotos(shots:shots,picker:widget.pickPhoto,changed:()=>setState(()=>owns=false)),
        const SizedBox(height:12),
        DropdownButtonFormField<String>(key:const ValueKey('community-listing-category'),initialValue:category,isExpanded:true,
          decoration:const InputDecoration(labelText:'Item category'),items:[
          for(final c in (controlledTest?controlledItemCategories:communityCategories))DropdownMenuItem(value:c,child:Text(c,overflow:TextOverflow.ellipsis)),
          ],validator:(v)=>v==null?'Choose a category':null,onChanged:(v)=>setState(()=>category=v)),
        if(category!=null&&communityNeedsExtraReview(category!))const Text('Vehicles and machinery require additional ownership, condition, insurance and safety review before booking.'),
        if(controlledTest)const Text('Controlled test: use a fictional item with a TEST title. No ownership documents are required.'),
        TextFormField(controller:title,decoration:InputDecoration(labelText:'Item name',hintText:controlledTest?'TEST Drill':null),validator:(v)=>requiredText(v,100)??(controlledTest&&!controlledItemTitle(v??'')?'Start the fictional title with TEST':null)),
        TextFormField(controller:description,decoration:const InputDecoration(labelText:'Description and condition details'),maxLines:3,validator:(v)=>requiredText(v,500)),
        const SizedBox(height:12),
        SegmentedButton<CommunityCondition>(segments:const [ButtonSegment(value:CommunityCondition.newItem,label:Text('New')),ButtonSegment(value:CommunityCondition.used,label:Text('Used'))],selected:{condition},onSelectionChanged:(v)=>setState(()=>condition=v.first)),
        if(communityOnboardingQa&&widget.pickPhoto==null&&!privateAddressSaved)OutlinedButton.icon(onPressed:sending?null:()async{await Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>TrustPage(role)));if(mounted)await refresh();},icon:const Icon(Icons.location_on_outlined),label:const Text('Add or update address and mobile number')),
        if(communityOnboardingQa&&widget.pickPhoto==null&&!verifiedAreaReady)ListTile(contentPadding:EdgeInsets.zero,leading:const Icon(Icons.lock_outline),title:Text(privateAddressSaved?'Private address saved':'Address not saved yet'),subtitle:Text(privateAddressSaved?'Automatically reused from your profile. Only the reviewed neighbourhood will be displayed publicly.':'Complete your profile to save your private address.'))else TextFormField(key:const ValueKey('community-listing-area'),controller:area,readOnly:widget.pickPhoto==null,decoration:InputDecoration(labelText:'Neighbourhood / town (not street address)',helperText:verifiedAreaReady?'Automatically filled from your verified profile':'Saved account area, if available. Verification required.'),validator:(v)=>widget.pickPhoto!=null?requiredText(v,80):null),
        TextFormField(controller:price,decoration:InputDecoration(labelText:lend?'Daily rental price (R)':'Selling price (R)',helperText:lend?'Borrowers see this as R X / day. The booking is this rate times the number of days.':null),keyboardType:const TextInputType.numberWithOptions(decimal:true),validator:(v)=>communityPriceCents(v??'')==null?'Enter a valid amount above R0':controlledTest&&!controlledItemValue(communityPriceCents(v??''))?'Use a fictional amount below R5,000':null),
        if(lend)TextFormField(controller:lateFee,decoration:const InputDecoration(labelText:'Late return fee per day (R)',helperText:'Leave blank to use the daily rental rate.'),keyboardType:const TextInputType.numberWithOptions(decimal:true),validator:(v)=>v==null||v.trim().isEmpty||v.trim()=='0'||communityPriceCents(v)!=null?null:'Enter a late fee, or leave blank'),
        if(lend)TextFormField(controller:deliveryPrice,decoration:const InputDecoration(labelText:'Delivery price (R)',helperText:'Leave blank for collection only. Delivery is charged once, not again on an extension.'),keyboardType:const TextInputType.numberWithOptions(decimal:true),validator:(v)=>v==null||v.trim().isEmpty||v.trim()=='0'||communityPriceCents(v)!=null?null:'Enter a delivery price, or leave blank'),
        const SizedBox(height:8),
        CheckboxListTile(contentPadding:EdgeInsets.zero,value:owns,onChanged:(v)=>setState(()=>owns=v??false),title:const Text('All three photos show the same item. I own it or have permission to list it.')),
        if(communityPublicBrowseQa&&!controlledTest)CheckboxListTile(contentPadding:EdgeInsets.zero,value:publicConsent,onChanged:(v)=>setState(()=>publicConsent=v??false),title:const Text('After Admin approval, show this item, price, photos and approximate pickup area on the map and Near You.'),subtitle:const Text('Your private home address, phone, identity and banking documents will not be displayed.')),
        Text(lend?'Free to list. R15 once from your first completed rental.':'Free to list. R15 from your completed sale.'),
        const SizedBox(height:12),
        FilledButton(key:const ValueKey('community-review'),onPressed:sending?null:next,child:Text(sending?'Preparing photos…':communityOnboardingQa&&widget.pickPhoto==null&&!onboardingComplete?'Complete profile first':'Review item'))
      ]))else...[
        ItemPhotos(shots:shots,review:true,changed:(){}),
        Text(title.text,style:Theme.of(context).textTheme.titleLarge),
        Text('${condition==CommunityCondition.newItem?'New':'Used'} · ${lend?'For rent':'For sale'} · ${area.text}'),
        Text(category!),
        Text(description.text),
        if(communityNeedsExtraReview(category!))const Text('Additional checks required before publication.'),
        ListTile(contentPadding:EdgeInsets.zero,title:Text(lend?'Your rental rate':'Your sale price'),trailing:Text(lend?communityDailyPrice(communityPriceCents(price.text)!):communityMoney(communityPriceCents(price.text)!))),
        if(lend)Text('Listed at ${communityDailyPrice(communityPriceCents(price.text)!)}. Borrowers pay the daily rate times the number of days, plus a 12% transaction fee. The R15 acceptance fee comes from your payout once per booking.'),
        const Divider(),
        ListTile(contentPadding:EdgeInsets.zero,title:const Text('Once-off success fee'),trailing:Text(communityMoney(communityListingFeeCents),style:const TextStyle(fontWeight:FontWeight.bold,color:TeyzaDesign.forest))),
        const Text('No upfront payment. The fee comes from the first completed transaction. Identity and item checks apply.'),
        const SizedBox(height:12),
        if(reviewedDraftMode)...[
          FilledButton(onPressed:sending||draftChecking||itemCaseId==null?null:draftSaved?()=>checkDraft(itemCaseId!):saveReviewedDraft,child:Text(sending?'Saving private draft…':draftSaved?'Check review status':'Save private draft')),
          if(!draftSaved)TextButton(onPressed:draftChecking?null:loadDrafts,child:const Text('Refresh saved drafts first')),
          TextButton(onPressed:sending?null:ownerDashboard?returnToDashboard:()=>Navigator.pop(context),child:Text(ownerDashboard?'Back to dashboard':'Continue later')),
        ]else...[
          FilledButton(onPressed:allowed&&!sending&&uid==communitySession?.userId?publish:null,child:Text(sending?'Publishing…':'Publish')),
          TextButton(onPressed:sending?null:()=>setState(()=>review=false),child:const Text('Edit item')),
        ],
      ]
      ],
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


class CommunityPublicMapPage extends StatefulWidget{
 final LatLng point;final int radius;final String area;final bool nativeMap;final String? initialItemId;final Future<bool> Function()? signIn;final VoidCallback? onVerifyBorrower;
 const CommunityPublicMapPage({super.key,required this.point,required this.radius,required this.area,this.nativeMap=false,this.initialItemId,this.signIn,this.onVerifyBorrower});
 @override State<CommunityPublicMapPage> createState()=>_CommunityPublicMapState();
}
class _CommunityPublicMapState extends State<CommunityPublicMapPage>{
 late Future<List<Data187>> data=publicNearby(widget.point,widget.radius);
 @override Widget build(BuildContext context)=>FutureBuilder<List<Data187>>(future:data,builder:(context,s){
   if(s.hasError)return Scaffold(appBar:AppBar(title:const Text('Items near you')),body:Center(child:FilledButton(onPressed:()=>setState(()=>data=publicNearby(widget.point,widget.radius)),child:const Text('Items unavailable · Retry'))));
   if(!s.hasData)return Scaffold(appBar:AppBar(title:const Text('Items near you')),body:const Center(child:CircularProgressIndicator()));
   return CommunityBorrowPage(point:widget.point,area:widget.area,radius:widget.radius,nativeMap:widget.nativeMap,initialItemId:widget.initialItemId,signIn:widget.signIn,onVerifyBorrower:widget.onVerifyBorrower,approvedOffers:[for(final r in s.data!)CommunityRentalOffer(id:r['id'] as String,title:r['title'] as String,area:r['area'] as String,category:r['category'] as String,dailyCents:r['cents'] as int,approximatePoint:LatLng((r['lat'] as num).toDouble(),(r['lng'] as num).toDouble()),condition:r['condition']=='new'?CommunityCondition.newItem:CommunityCondition.used,kind:r['kind']=='sell'?CommunityListingKind.sell:CommunityListingKind.lend,publicBrowse:true)]);
 });
}
