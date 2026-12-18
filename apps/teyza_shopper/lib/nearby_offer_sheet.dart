import 'package:flutter/material.dart';
import 'shopper_splash.dart';
import 'directory_profile_info.dart';

const _forest = Color(0xFF005D4C);

/// Only an approved, published offering; never infer stock, prices or bookings.
class NearbyOffer {
  final String id, name, detail, price, availability;
  final Widget? image;
  final int quantity, stock;
  final Future<int> Function()? add, remove;
  final VoidCallback? enquire;
  const NearbyOffer({required this.id, required this.name, required this.price,
    this.detail = '', this.availability = '', this.image, this.quantity = 0,
    this.stock = 0, this.add, this.remove, this.enquire});
}

class NearbyOfferData {
  final String heading, description, online, delivery, collection, payment, empty;
  final String address, hours, unavailable, distance, overview, locationNotice;
  final bool verified, service, canBuy;
  final Color accent;
  final Widget? mapPreview, businessImage, businessCover;
  final List<NearbyOffer> offers;
  final VoidCallback? basket, chat, call, booking, directions, shop, onUpdateBusiness;
  final DirectoryProfileInfo? directoryInfo;
  final int Function()? cartCount;
  final String Function()? cartSummary;
  const NearbyOfferData({required this.heading, required this.description,
    required this.online, required this.delivery, required this.collection,
    required this.payment, required this.empty, this.verified = false,
    this.service = false, this.canBuy = false, this.address = '', this.distance = '',
    this.hours = '', this.unavailable = '', this.overview = '', this.locationNotice = '', this.accent = _forest,
    this.mapPreview, this.businessImage, this.businessCover, this.offers = const [],
    this.basket, this.chat, this.call, this.booking, this.directions,this.shop,
    this.cartCount, this.cartSummary,this.directoryInfo,this.onUpdateBusiness});
}

Future<void> showNearbyOffers(BuildContext context, String name,
    Future<NearbyOfferData> Function() load, {bool premium = false}) async {
  await showModalBottomSheet<void>(context: context, isScrollControlled: true,
    useSafeArea: true, backgroundColor: Colors.transparent,
    builder: (_) => FractionallySizedBox(heightFactor: .88,
      child: NearbyOfferSheet(name: name, load: load, premium: premium)));
}

class NearbyOfferSheet extends StatefulWidget {
  final String name;
  final Future<NearbyOfferData> Function() load;
  final bool premium;
  const NearbyOfferSheet({super.key, required this.name, required this.load, this.premium = false});
  @override
  State<NearbyOfferSheet> createState() => _NearbyOfferSheetState();
}

class _NearbyOfferSheetState extends State<NearbyOfferSheet> {
  late Future<NearbyOfferData> _data;
  final _counts = <String, int>{};
  final _productsKey = GlobalKey();
  bool _adding = false;
  int _section = 0;
  @override
  void initState() {
    super.initState();
    _data = widget.load();
  }
  void _closeThen(VoidCallback action) {
    Navigator.of(context).pop();
    action();
  }
  Future<void> _change(NearbyOffer item, {required bool add}) async {
    final change = add ? item.add : item.remove;
    if (_adding || change == null) return;
    setState(() => _adding = true);
    try {
      final quantity = await change();
      if (mounted) setState(() => _counts[item.id] = quantity);
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not update the basket. Check current availability.')));
    } finally {
      if (mounted) setState(() => _adding = false);
    }
  }

  Widget _pill(IconData icon, String text, Color accent) => Container(
    padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 10),
    decoration: BoxDecoration(color: accent.withValues(alpha: .08),
      borderRadius: BorderRadius.circular(14)),
    child: Row(mainAxisSize: MainAxisSize.min, children: [
      Icon(icon, size: 16, color: accent), const SizedBox(width: 6),
      Flexible(child: Text(text, style: TextStyle(fontSize: 11,
        color: accent, fontWeight: FontWeight.w700))),
    ]));

  Widget _offer(NearbyOffer item, NearbyOfferData data) {
    final count = _counts[item.id] ?? item.quantity;
    return Card(elevation: 0, color: Colors.white, margin: const EdgeInsets.only(bottom: 9),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(17),
        side: const BorderSide(color: Color(0xFFE1EAE4))),
      child: Padding(padding: const EdgeInsets.all(10),
        child: LayoutBuilder(builder: (context, constraints) {
          final compact = constraints.maxWidth < 220;
          final photo = ClipRRect(borderRadius: BorderRadius.circular(11),
            child: SizedBox(width: compact ? 48 : 68, height: compact ? 53 : 75,
              child: item.image ?? ColoredBox(color: data.accent.withValues(alpha: .1),
                child: Icon(data.service ? Icons.design_services_outlined : Icons.inventory_2_outlined,
                  color: data.accent))));
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              photo, const SizedBox(width: 8),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(item.name, style: TextStyle(fontSize: compact ? 13 : 16, fontWeight: FontWeight.w800)),
                if (item.detail.isNotEmpty) Text(item.detail, style: const TextStyle(fontSize: 11)),
                const SizedBox(height: 4),
                Text(item.price, style: TextStyle(color: data.accent, fontSize: 13, fontWeight: FontWeight.w800)),
              ])),
            ]),
            if (item.availability.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6),
              child: Text(item.availability, style: const TextStyle(fontSize: 11, color: Color(0xFF53675D)))),
            if (item.add != null || item.enquire != null) const SizedBox(height: 6),
            if (data.canBuy && (!widget.premium || data.verified) && item.add != null) Wrap(spacing: 5, runSpacing: 3, crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                if (count > 0 && item.remove != null)
                  IconButton(tooltip: 'Remove one', key: ValueKey('nearby-remove-' + item.id),
                    onPressed: _adding ? null : () => _change(item, add: false),
                    icon: const Icon(Icons.remove_circle_outline, size: 21), color: data.accent,
                    visualDensity: VisualDensity.compact),
                FilledButton.icon(key: ValueKey('nearby-add-' + item.id),
                  onPressed: _adding || count >= item.stock ? null : () => _change(item, add: true),
                  style: FilledButton.styleFrom(backgroundColor: data.accent, foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9)),
                  icon: const Icon(Icons.add_shopping_cart, size: 15),
                  label: Text(count >= item.stock ? 'Stock limit' :
                    count > 0 ? 'Add more ($count)' : 'Buy', style: const TextStyle(fontSize: 12))),
              ]),
            if (item.enquire != null) OutlinedButton(
              key: ValueKey('nearby-enquire-' + item.id),
              onPressed: () => _closeThen(item.enquire!),
              child: Text(data.service ? 'Request booking' : 'Enquire',
                style: const TextStyle(fontSize: 12))),
          ]);
        })));
  }

  Widget _location(NearbyOfferData data, {required bool compact,bool showAddress=true}) {
    return Container(key: const ValueKey('nearby-offer-location'),
      padding: const EdgeInsets.all(9),
      decoration: BoxDecoration(color: Colors.white,
        borderRadius: BorderRadius.circular(18), border: Border.all(color: const Color(0xFFE1EAE4))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Icon(Icons.location_on_outlined, color: data.accent, size: 18),
          const SizedBox(width: 4),
          Expanded(child: Text('Find us', style: TextStyle(fontSize: 14,
            color: data.accent, fontWeight: FontWeight.w800))),
        ]),
        const SizedBox(height: 8),
        if (data.mapPreview != null) ClipRRect(borderRadius: BorderRadius.circular(12),
          child: SizedBox(key: const ValueKey('nearby-offer-map'), height: compact ? 178 : 245,
            child: data.mapPreview)),
        if (showAddress && data.address.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8),
          child: Text(data.address, style: const TextStyle(fontSize: 12))),
        if(data.locationNotice.isNotEmpty) Padding(padding:const EdgeInsets.only(top:8),child:Text(data.locationNotice,style:const TextStyle(fontSize:12,color:Color(0xFF53675D)))),
        if (data.directions != null) Padding(padding: const EdgeInsets.only(top: 6),
          child: OutlinedButton.icon(
            key: const ValueKey('nearby-offer-directions'),
            style: OutlinedButton.styleFrom(foregroundColor: data.accent,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7)),
            onPressed: data.directions,
            icon: const Icon(Icons.directions_outlined, size: 17),
            label: const Text('Directions', style: TextStyle(fontSize: 11)))),
      ]));
  }

  Widget _directoryInfo(NearbyOfferData data,{required bool overview}) {
    final info=data.directoryInfo!;
    return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      if(overview)...[
        const Text('About this business',style:TextStyle(fontSize:19,fontWeight:FontWeight.w900)),
        const SizedBox(height:7),Text(info.overview),const SizedBox(height:15),
      ],
      const Text('Typical category offerings',style:TextStyle(fontSize:17,fontWeight:FontWeight.w800)),
      const SizedBox(height:6),
      if(info.categoryExamples.isNotEmpty) Wrap(spacing:6,runSpacing:6,children:[
        for(final example in info.categoryExamples) Chip(label:Text(example)),
      ]),
      Text(info.categoryExamples.isEmpty?'Specific services have not been confirmed.':'Category examples only. Individual products and services have not been confirmed by this business.',
        style:const TextStyle(fontSize:12,color:Color(0xFF53675D))),
      if(data.onUpdateBusiness!=null)...[
        const SizedBox(height:16),
        Card(color:const Color(0xFFE5F4EB),child:Padding(padding:const EdgeInsets.all(14),child:Column(
          crossAxisAlignment:CrossAxisAlignment.start,children:[
          const Text('Own this business?',style:TextStyle(fontWeight:FontWeight.w800)),
          const SizedBox(height:6),const Text(updateBusinessVoucher,style:TextStyle(fontSize:19,fontWeight:FontWeight.w900,color:_forest)),
          const SizedBox(height:6),const Text(updateBusinessBenefits),
          const SizedBox(height:6),const Text(updateBusinessTerms,style:TextStyle(fontSize:12)),
          const SizedBox(height:10),
          FilledButton.icon(key:const ValueKey('directory-update-business'),onPressed:()=>_closeThen(data.onUpdateBusiness!),
            icon:const Icon(Icons.storefront_outlined),label:const Text(updateBusinessTitle)),
        ]))),
      ],
    ]);
  }

  Widget _premiumContent(NearbyOfferData data) {
    final canBuy = data.verified && data.canBuy && (data.shop!=null||data.offers.any((item) => item.add != null));
    final hasLocation = data.mapPreview != null || data.address.isNotEmpty || data.directions != null;
    final tabs = ['Overview', data.directoryInfo!=null||data.service ? 'Services' : 'Products', 'Reviews', 'Info'];
    Widget offerings() => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(data.service ? 'Services & offerings' : 'Featured products', key: _productsKey,
        style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900)),
      const SizedBox(height: 9),
      if (data.offers.isEmpty) Text(data.empty, style: const TextStyle(color: Color(0xFF53675D)))
      else if (_section == 0) SingleChildScrollView(scrollDirection: Axis.horizontal,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (final item in data.offers.take(6)) SizedBox(width: 180, child: Padding(
            padding: const EdgeInsets.only(right: 8), child: _offer(item, data))),
        ]))
      else for (final item in data.offers) _offer(item, data),
    ]);
    return ListView(padding: const EdgeInsets.fromLTRB(14, 3, 14, 22), children: [
      Container(key:const ValueKey('premium-business-identity'),padding:const EdgeInsets.fromLTRB(16,16,16,14),
        decoration:BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(26),
          border:Border.all(color:const Color(0xFFE1EAE4))),
        child:Column(children:[
          if(data.verified)...[
            Container(width:96,height:96,padding:const EdgeInsets.all(4),
              decoration:BoxDecoration(shape:BoxShape.circle,border:Border.all(color:data.accent,width:2)),
              child:Stack(clipBehavior:Clip.none,children:[
                Positioned.fill(child:ClipOval(child:data.businessImage??ColoredBox(color:const Color(0xFFE5F4EB),child:Icon(Icons.storefront_outlined,size:43,color:data.accent)))),
                Positioned(right:-2,bottom:-2,child:Container(padding:const EdgeInsets.all(3),
                  decoration:const BoxDecoration(color:Colors.white,shape:BoxShape.circle),
                  child:Icon(Icons.verified_rounded,color:data.accent,size:24))),
              ])),
          ]else ClipRRect(borderRadius:BorderRadius.circular(20),child:SizedBox(height:128,width:double.infinity,
              child:data.businessImage??ColoredBox(color:data.accent.withValues(alpha:.10),child:Icon(Icons.storefront_outlined,size:44,color:data.accent)))),
          if(data.directoryInfo?.photo!=null)DirectoryPhotoCredit(photo:data.directoryInfo!.photo!),
          const SizedBox(height:12),
          Text(widget.name,textAlign:TextAlign.center,style:const TextStyle(fontSize:23,fontWeight:FontWeight.w800,color:Color(0xff123b37))),
          const SizedBox(height:4),
          Text(data.description,textAlign:TextAlign.center,style:const TextStyle(fontSize:14,color:Color(0xff60736c))),
          const SizedBox(height:7),
          if(data.verified) _pill(Icons.verified,'Teyza Verified',_forest)
          else const Text('Discover nearby',style:TextStyle(color:Color(0xff53675d),fontSize:12)),
          if(data.verified&&data.address.isNotEmpty)Padding(padding:const EdgeInsets.only(top:8),child:Text(data.address,textAlign:TextAlign.center,style:const TextStyle(fontSize:13,color:Color(0xff53675d)))),

          if(data.distance.isNotEmpty||data.hours.isNotEmpty)Padding(padding:const EdgeInsets.only(top:10),child:Wrap(alignment:WrapAlignment.center,spacing:7,runSpacing:5,children:[
            if(data.distance.isNotEmpty)_pill(Icons.location_on_outlined,data.distance,data.accent),
            if(data.hours.isNotEmpty)_pill(Icons.schedule,data.hours,data.accent),
          ])),
        ])),
      const SizedBox(height: 11),
      Wrap(alignment:WrapAlignment.center,spacing: 7, runSpacing: 7, children: [
        if (canBuy) FilledButton.icon(key: const ValueKey('nearby-primary-action'),
          onPressed: data.shop!=null?()=>_closeThen(data.shop!):() => setState(() => _section = 1),
          icon: const Icon(Icons.shopping_cart_outlined), label: const Text('Shop now')),
        if (data.service && data.verified && data.booking != null) FilledButton.icon(
          key: const ValueKey('nearby-primary-action'), onPressed: () => _closeThen(data.booking!),
          icon: const Icon(Icons.event_available_outlined), label: const Text('Enquire')),
        if (data.chat != null && (data.verified||data.directoryInfo!=null)) OutlinedButton.icon(key: const ValueKey('nearby-talk-to-us'),
          onPressed: data.verified?()=>_closeThen(data.chat!):data.chat, icon: const Icon(Icons.chat_bubble_outline),
          label: const Text('Chat')),
        if(data.call!=null&&(data.verified||data.directoryInfo!=null))OutlinedButton.icon(key:const ValueKey('nearby-profile-call'),onPressed:data.verified?()=>_closeThen(data.call!):data.call,icon:const Icon(Icons.call_outlined),label:const Text('Call')),
        if (data.directions != null) OutlinedButton.icon(key: const ValueKey('premium-profile-directions'),
          onPressed: data.directions, icon: const Icon(Icons.directions_outlined), label: const Text('Directions')),
      ]),
      if (data.unavailable.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12),
        child: Text(data.unavailable, key: const ValueKey('nearby-unavailable'),
          style: const TextStyle(color: Color(0xFF53675D), fontSize: 13))),
      const SizedBox(height: 12),
      SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
        for (var i = 0; i < tabs.length; i++) Padding(padding: const EdgeInsets.only(right: 7),
          child: ChoiceChip(key: ValueKey('premium-business-tab-' + i.toString()),
            label: Text(tabs[i]), selected: _section == i, showCheckmark: false,
            onSelected: (_) => setState(() => _section = i))),
      ])),
      const Divider(height: 20),
      if (_section == 0) ...[
        if (data.verified) Wrap(spacing: 6, runSpacing: 6, children: [
          if(data.canBuy)...[
           _pill(Icons.shopping_bag_outlined, data.online, data.accent),
           _pill(Icons.local_shipping_outlined, data.delivery, data.accent),
           _pill(Icons.storefront_outlined, data.collection, data.accent),
          ],
          if(data.payment.isNotEmpty&&data.payment!='Payment methods not listed')_pill(Icons.credit_card_outlined, data.payment, data.accent),
        ]),
        if(data.verified&&data.overview.isNotEmpty)...[
         const SizedBox(height:12),const Text('About this business',style:TextStyle(fontSize:19,fontWeight:FontWeight.w900)),
         const SizedBox(height:6),Text(data.overview),
        ],
        if(data.verified&&data.businessCover!=null)...[
          const SizedBox(height:14),
          ClipRRect(borderRadius:BorderRadius.circular(18),child:SizedBox(height:124,child:data.businessCover!)),
        ],
        const SizedBox(height: 14),
        if(data.directoryInfo!=null) _directoryInfo(data,overview:true) else offerings(),
        if (data.directoryInfo==null&&data.offers.length > 6) TextButton(onPressed: () => setState(() => _section = 1),
          child: const Text('View all offerings')),
        if (hasLocation) ...[const SizedBox(height: 14), _location(data, compact: false,showAddress:!data.verified)],
      ] else if (_section == 1) (data.directoryInfo!=null?_directoryInfo(data,overview:false):offerings())
      else if (_section == 2) const Padding(padding: EdgeInsets.symmetric(vertical: 16),
        child: Text('No verified reviews are available to display.'))
      else if (hasLocation) Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        if(data.overview.isNotEmpty)...[Text(data.overview),const SizedBox(height:12)],
        _location(data, compact: false,showAddress:!data.verified),
        if(data.verified&&data.payment.isNotEmpty)Padding(padding:const EdgeInsets.only(top:10),child:Text(data.payment)),
      ])
      else const Text('No additional business information has been published.'),
    ]);
  }

  Widget _content(NearbyOfferData data) {
    final hasLocation = data.mapPreview != null || data.address.isNotEmpty || data.directions != null;
    final canBuy = data.canBuy && (data.shop!=null||data.offers.any((item) => item.add != null));
    return ListView(padding: const EdgeInsets.fromLTRB(14, 4, 14, 18), children: [
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (data.businessImage != null) ...[
          ClipRRect(borderRadius: BorderRadius.circular(14),
            child: SizedBox(width: 66, height: 66, child: data.businessImage)),
          const SizedBox(width: 11),
        ],
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (data.verified) Row(children: [
            const Icon(Icons.verified, size: 16, color: _forest), const SizedBox(width: 5),
            const Expanded(child: Text('Teyza Verified', style: TextStyle(
              color: _forest, fontWeight: FontWeight.w800, fontSize: 12))),
          ]),
          if (data.description.isNotEmpty) Text(data.description,
            style: TextStyle(color: data.accent, fontSize: 14, fontWeight: FontWeight.w700)),
          if (data.hours.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4),
            child: Text(data.hours, style: const TextStyle(fontSize: 12))),
        ])),
      ]),
      const SizedBox(height: 12),
      Wrap(spacing: 8, runSpacing: 6, children: [
        FilledButton.icon(key: const ValueKey('nearby-primary-action'),
          style: FilledButton.styleFrom(backgroundColor: data.accent, foregroundColor: Colors.white),
          onPressed: data.service ? (data.booking == null ? null : () => _closeThen(data.booking!))
            : !canBuy ? null : data.shop!=null?()=>_closeThen(data.shop!):() {
              final target = _productsKey.currentContext;
              if (target != null) Scrollable.ensureVisible(target,
                duration: const Duration(milliseconds: 240), curve: Curves.easeOut);
            },
          icon: Icon(data.service ? Icons.event_available_outlined : Icons.shopping_bag_outlined, size: 18),
          label: Text(data.service ? 'Book us' : 'Buy here')),
        OutlinedButton.icon(key: const ValueKey('nearby-talk-to-us'),
          style: OutlinedButton.styleFrom(foregroundColor: data.accent),
          onPressed: data.chat == null ? null : () => _closeThen(data.chat!),
          icon: const Icon(Icons.chat_bubble_outline, size: 18), label: const Text('Talk to us')),
        if(data.verified&&data.call!=null)OutlinedButton.icon(key:const ValueKey('nearby-profile-call'),onPressed:()=>_closeThen(data.call!),icon:const Icon(Icons.call_outlined),label:const Text('Call')),
      ]),
      if (data.unavailable.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 10),
        child: Container(key: const ValueKey('nearby-unavailable'),
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(color: const Color(0xFFFFF3E2),
            borderRadius: BorderRadius.circular(14)),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Icon(Icons.info_outline, size: 20, color: Color(0xFF9A5B16)),
            const SizedBox(width: 8),
            Expanded(child: Text(data.unavailable, style: const TextStyle(
              color: Color(0xFF82501B), fontWeight: FontWeight.w700))),
          ]))),
      if (data.canBuy) Padding(padding: const EdgeInsets.only(top: 12),
        child: Wrap(spacing: 6, runSpacing: 6, children: [
          _pill(Icons.shopping_bag_outlined, data.online, data.accent),
          _pill(Icons.local_shipping_outlined, data.delivery, data.accent),
          _pill(Icons.storefront_outlined, data.collection, data.accent),
          if(data.payment.isNotEmpty&&data.payment!='Payment methods not listed')_pill(Icons.credit_card_outlined, data.payment, data.accent),
        ])),
      if (data.offers.isEmpty) ...[
        if (hasLocation) ...[const SizedBox(height: 16), _location(data, compact: false)],
        const SizedBox(height: 16),
        Text(data.heading, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
        const SizedBox(height: 7), Text(data.empty,
          style: const TextStyle(fontSize: 13, color: Color(0xFF53675D))),
      ] else ...[
        const SizedBox(height: 16),
        Text(data.heading, key: _productsKey,
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
        const SizedBox(height: 9),
        LayoutBuilder(builder: (context, size) {
          final products = Column(crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [for (final item in data.offers) _offer(item, data)]);
          if (!hasLocation) return products;
          // Product space is reserved on the left; the map is not an overlay.
          if (size.maxWidth >= 300) {
            return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: products), const SizedBox(width: 9),
              SizedBox(width: (size.maxWidth * .39).clamp(118.0, 310.0).toDouble(),
                child: _location(data, compact: true)),
            ]);
          }
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [products, const SizedBox(height: 8), _location(data, compact: false)]);
        }),
      ],
    ]);
  }

  @override
  Widget build(BuildContext context) => Material(
    key: const ValueKey('nearby-offer-sheet'), color: const Color(0xFFF6F9F6),
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
    clipBehavior: Clip.antiAlias, child: SafeArea(top: false, child: Column(children: [
      const SizedBox(height: 10),
      Container(width: 42, height: 4, decoration: BoxDecoration(
        color: const Color(0xFFBBC8C0), borderRadius: BorderRadius.circular(8))),
      Padding(padding: const EdgeInsets.fromLTRB(17, 6, 8, 4), child: Row(children: [
        Expanded(child: Text(widget.premium?'Business profile':widget.name, maxLines: 2, overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w900, color: _forest))),
        IconButton(tooltip: 'Close offerings', onPressed: () => Navigator.of(context).pop(),
          icon: const Icon(Icons.close_rounded)),
      ])),
      Expanded(child: FutureBuilder<NearbyOfferData>(future: _data, builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: TeyzaPreloader(message: 'Checking published offerings…'));
        }
        if (snapshot.hasError || !snapshot.hasData) {
          return Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
            const Text('The current catalogue could not be checked.'),
            TextButton(onPressed: () => setState(() { _counts.clear(); _data = widget.load(); }),
              child: const Text('Retry')),
          ]));
        }
        final data = snapshot.data!;
        final count = data.cartCount?.call() ??
          data.offers.fold<int>(0, (sum, o) => sum + (_counts[o.id] ?? o.quantity));
        return Column(children: [
          Expanded(child: widget.premium ? _premiumContent(data) : _content(data)),
          // A real, reserved footer: appearing after adding an item resizes the
          // scrollable content, never paints a cart over a product or its button.
          if (data.canBuy && (!widget.premium || data.verified) && data.basket != null && count > 0)
            Padding(padding: const EdgeInsets.fromLTRB(12, 4, 12, 10),
              child: Material(color: data.accent, borderRadius: BorderRadius.circular(20),
                elevation: 2, child: InkWell(key: const ValueKey('nearby-view-basket'),
                  borderRadius: BorderRadius.circular(20),
                  onTap: _adding ? null : () => _closeThen(data.basket!),
                  child: Padding(padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 13),
                    child: Row(children: [
                      const Icon(Icons.shopping_cart_outlined, color: Colors.white),
                      const SizedBox(width: 9),
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min, children: [
                          const Text('View cart', style: TextStyle(color: Colors.white,
                            fontSize: 15, fontWeight: FontWeight.w900)),
                          Text(data.cartSummary?.call() ?? '$count items',
                            style: const TextStyle(color: Colors.white, fontSize: 12)),
                        ])),
                      const Icon(Icons.chevron_right, color: Colors.white),
                    ]))))),
        ]);
      })),
    ])));
}
