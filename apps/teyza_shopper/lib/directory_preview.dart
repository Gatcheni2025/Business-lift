import 'local_feed.dart';
import 'community_public_browse.dart';
import 'community_items.dart' show CommunityPublicMapPage;

// Explicitly limited internal-testing entrypoint. The production main.dart
// and all seller/account/payment authorization remain unchanged.
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'listing_chat.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'business_categories.dart';
import 'directory_profile_info.dart';
import 'directory_location.dart';
import 'local_benefits_area.dart';
import 'map_shopping.dart';
import 'nearby_marketplace.dart';
import 'nearby_offer_sheet.dart';
import 'premium_discovery_ui.dart';
import 'shop_directions.dart';
import 'shopper_design.dart';
import 'shopper_splash.dart';
import 'shopper_discovery.dart';
import 'teyza_native_map.dart';
import 'verified_business_directory.dart';
import 'public_discovery_card.dart';
import 'premium_product_tile.dart';
import 'local_sponsored_discovery.dart';
import 'shopper_home.dart' show Shop,rand;
import 'supplier_storefront.dart';

typedef DirectoryMerchantLookup=Future<Shop?> Function(String id,LatLng point);
typedef DirectoryShopProducts=void Function(String id,String name,LatLng point);

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  configureTeyzaMapbox();
  runApp(const TeyzaDirectoryPreview());
}

class TeyzaDirectoryPreview extends StatelessWidget {
  final LatLng? initialPoint;
  final NearbyDirectoryLoader? loader;
  final bool nativeMap;
  final Duration requestSpacing;
  const TeyzaDirectoryPreview({super.key, this.initialPoint, this.loader,
    this.nativeMap = true, this.requestSpacing = const Duration(milliseconds: 850)});
  @override
  Widget build(BuildContext context) => MaterialApp(
    debugShowCheckedModeBanner: false, theme: TeyzaDesign.theme(),
    title: 'Teyza Internal Preview',
    home: TeyzaDirectoryScreen(initialPoint: initialPoint, loader: loader,
      nativeMap: nativeMap && teyzaMapboxEnabled, requestSpacing: requestSpacing));
}

// Every record in this lane is discovery-only, regardless of provider metadata.
// No authentication token, private merchant record, contact lookup, booking,
// chat, order, catalogue refresh or payment callback exists in this entrypoint.
bool claimableDirectoryId(String id)=>RegExp(r'^ovt_[a-f0-9]{64}$').hasMatch(id);
String verifiedOverview(OnlineShop item){
  final profile=item.publicDetails.aboutBusiness.trim();
  if(!item.verifiedListing||item.origin!='teyza_verified')return '';
  return profile.isNotEmpty?profile:item.name+' is a Teyza Verified business'+(item.area.isEmpty?'':' in '+item.area)+'. Contact the business to confirm current offerings and prices.';
}
List<NearbyMapBusiness> composeDirectoryPreview(List<OnlineShop> records, {
  required void Function(OnlineShop, String, String, LatLng) show,
  required void Function(OnlineShop, LatLng) directions,
  void Function(OnlineShop)? claim,
}) {
  final result = <NearbyMapBusiness>[];
  final owned=records.where((r)=>r.origin=='teyza_verified'&&r.verifiedListing&&validNearbyPoint(r.lat,r.lng)&&r.placeId.isNotEmpty).map((r)=>r.placeId).toSet();
  final ids = <String>{};
  for (final item in records) {
    if(item.origin=='overture_maps'&&owned.contains(item.id))continue;
    if ((item.origin != 'overture_maps' && !(item.origin == 'teyza_verified' && item.verifiedListing)) || item.id.trim().isEmpty ||
        item.name.trim().isEmpty || !validNearbyPoint(item.lat, item.lng) ||
        !ids.add(item.id)) continue;
    final category = teyzaDiscoveryClassification(shopCategory: item.shopCategory,
      businessType: item.businessType, placeTypes: item.types, name: item.name);
    final label = teyzaDiscoveryCategoryLabel(category.$2);
    final point = LatLng(item.lat!, item.lng!);
    void open() => show(item, category.$1, label, point);
    result.add(NearbyMapBusiness(id: 'directory-' + item.id, name: item.name,
      category: category.$1, description: label, address: item.address,
      point: point, photo:item.verifiedListing?item.publicDetails.logoUrl:'',verified: item.verifiedListing && item.origin == 'teyza_verified',publicDetails:item.verifiedListing?item.publicDetails:const PublicCardDetails(),rating:item.verifiedListing?item.rating:null,ratingCount:item.verifiedListing?(item.ratingCount??0):0,onProfile: open, onOffers: open, onOpenDetails: open,
      onDirections: () => directions(item, point),
      onClaim:!item.verifiedListing&&item.origin=='overture_maps'&&claim!=null&&claimableDirectoryId(item.id)?()=>claim(item):null,
      offerLabel: 'View business'));
  }
  return result;
}

class TeyzaDirectoryScreen extends StatefulWidget {
  final LatLng? initialPoint;
  final NearbyDirectoryLoader? loader;
  final bool nativeMap;
  final Duration requestSpacing;
  final Widget? accountHeader, accountAction;
  final VoidCallback? onAccount,onGrow,onUpdateBusiness,onWork,onCommunitySell,onCommunityBorrow;
  final Future<bool> Function()? onRewardSignIn;
  final VoidCallback? onOpenReferrals;
  final ValueChanged<String>? onClaimBusiness;
  final LocalCommerceAction? onLocalProducts,onLocalCart,onBusinessServices,onCommunityLend;
  final Widget Function(LatLng,int,String)? nearbyShopBuilder;
  final MapShopping? shopping;
  final SupplierStore? supplierStore;
  final VoidCallback? onLocalOrders;
  final int basketCount;
  final String basketLabel;
  final DirectoryMerchantLookup? merchantLookup;
  final DirectoryShopProducts? onShopProducts;
  final LocalSponsoredLoader? sponsoredLoader;
  final ValueChanged<String>? onVerifiedListings;
  final VerifiedBusinessSearch? verifiedSearch;
  final Future<DirectoryLocation> Function()? locationCapture,refreshLocation;
  final bool showPreviewBanner,showLaunchIntro;
  final bool initiallyShop;
  final String? initialSupplierProductId;
  const TeyzaDirectoryScreen({super.key, this.initialPoint, this.loader, required this.nativeMap,
    required this.requestSpacing, this.accountHeader, this.accountAction, this.onAccount, this.onWork, this.onGrow, this.onUpdateBusiness,this.onClaimBusiness,this.onRewardSignIn,this.onOpenReferrals, this.onLocalProducts,this.onLocalCart,this.onBusinessServices,this.onCommunityLend,this.onCommunitySell,this.onCommunityBorrow,this.nearbyShopBuilder,this.shopping,this.supplierStore,this.onLocalOrders,this.sponsoredLoader,this.onVerifiedListings,
    this.locationCapture,this.refreshLocation,this.verifiedSearch,this.showPreviewBanner=true,this.showLaunchIntro=false,this.basketCount=0,this.basketLabel='',this.merchantLookup,this.onShopProducts,
    this.initiallyShop=false,this.initialSupplierProductId});
  @override
  State<TeyzaDirectoryScreen> createState() => _DirectoryScreenState();
}

class _DirectoryScreenState extends State<TeyzaDirectoryScreen> {
  LatLng? _point;
  String? _linkedProductId;
  int _locationGeneration = 0;
  bool _launching=false,_launchClockStarted=false,_minimumElapsed=false,_startupResolved=false,_promptAfterLaunch=false;
  Timer? _launchMinimum,_launchMaximum;
  bool get _premium => !widget.showPreviewBanner;
  String _label = 'Choose your location';
  List<String> _verifiedAreas=const [];
  bool _gps = false, _locating = false, _choosing = false, _offerOpen = false;
  static const _areas = <String, LatLng>{
    'Durban': LatLng(-29.8587, 31.0218),
    'KwaMashu': LatLng(-29.7402, 30.9920),
    'Umlazi': LatLng(-29.9733, 30.8789),
    'Pinetown': LatLng(-29.8145, 30.8597),
    'Pietermaritzburg': LatLng(-29.6006, 30.3794),
    'Johannesburg': LatLng(-26.2041, 28.0473),
    'Soweto': LatLng(-26.2678, 27.8585),
    'Pretoria': LatLng(-25.7479, 28.2293),
    'Cape Town': LatLng(-33.9249, 18.4241),
    'Gqeberha': LatLng(-33.9608, 25.6022),
    'East London': LatLng(-33.0153, 27.9116),
    'Bloemfontein': LatLng(-29.0852, 26.1596),
    'Kimberley': LatLng(-28.7282, 24.7499),
    'Polokwane': LatLng(-23.9045, 29.4689),
    'Mbombela': LatLng(-25.4745, 30.9703),
    'Mahikeng': LatLng(-25.8652, 25.6442),
  };

  @override
  void initState() {
    super.initState();
    _linkedProductId=widget.initialSupplierProductId;
    _launching=widget.showLaunchIntro&&_premium;
    _point = widget.initialPoint;
    if (_point != null) {
      _label = 'Selected area';_startupResolved=true;
    } else WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_premium ? _restoreLocation(confirmMissing:!widget.initiallyShop) : _choose());
    });
  }

  @override
  void didChangeDependencies(){
    super.didChangeDependencies();
    if(!_launching||_launchClockStarted)return;
    _launchClockStarted=true;
    // Short intro, with a bounded wait for location. Never block on a slow
    // network, sign-in or reverse geocoder. Reduced motion skips the delay.
    final reduced=MediaQuery.disableAnimationsOf(context);
    _launchMinimum=Timer(reduced?Duration.zero:const Duration(milliseconds:2900),(){
      _minimumElapsed=true;_finishLaunch();
    });
    _launchMaximum=Timer(const Duration(seconds:7),()=>_finishLaunch(force:true));
  }
  void _finishLaunch({bool force=false}){
    if(!mounted||!_launching||(!force&&(!_minimumElapsed||!_startupResolved)))return;
    _launchMinimum?.cancel();_launchMaximum?.cancel();
    setState(()=>_launching=false);
    if(_promptAfterLaunch)_scheduleConfirmation();
  }
  void _scheduleConfirmation(){
    _promptAfterLaunch=false;
    WidgetsBinding.instance.addPostFrameCallback((_){
      if(mounted&&_point==null&&ModalRoute.of(context)?.isCurrent!=false)unawaited(_choose());
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }
  void _markStartupReady({bool confirm=false}){
    if(!mounted)return;
    _startupResolved=true;
    if(confirm)_promptAfterLaunch=true;
    if(_launching)_finishLaunch();
    else if(_promptAfterLaunch)_scheduleConfirmation();
  }
  @override
  void dispose(){
    ++_locationGeneration;
    _launchMinimum?.cancel();_launchMaximum?.cancel();
    super.dispose();
  }
  void _applyLocation(DirectoryLocation location,{bool live=true}) {
    setState(() { _point = location.point; _label = location.displayAddress;
      _verifiedAreas=location.verifiedAreas; _gps = live; });
  }

  Future<void> _restoreLocation({bool confirmMissing=true}) async {
    final generation = ++_locationGeneration;
    final saved = await restoreDirectoryLocation();
    bool current()=>mounted&&generation==_locationGeneration;
    if (!current()) return;
    if (saved == null) { _markStartupReady(confirm:confirmMissing); return; }
    // A cached point is not a live GPS reading. Label it as the saved area.
    _applyLocation(saved,live:false);
    if (widget.locationCapture != null&&widget.refreshLocation==null) {
      _markStartupReady();return;
    }
    DirectoryLocation merge(DirectoryLocation fresh){
      final close=nearbyDistanceKm(saved.point,fresh.point)<.05;
      return DirectoryLocation(fresh.point,
        fresh.address.isNotEmpty?fresh.address:close?saved.address:'',
        locality:fresh.locality.isNotEmpty?fresh.locality:close?saved.locality:'',
        subLocality:fresh.subLocality.isNotEmpty?fresh.subLocality:close?saved.subLocality:'');
    }
    try {
      final fresh = await (widget.refreshLocation?.call()??captureDirectoryLocation(
        requestPermission:false,onFix:(point){
          if(!current())return;
          _applyLocation(merge(DirectoryLocation(point,'')));
          _markStartupReady();
        }));
      if (!current()) return;
      // Always keep the fresh coordinate, even if movement is under 50m.
      final updated=merge(fresh);
      _applyLocation(updated);
      _markStartupReady();
      unawaited(saveDirectoryLocation(updated));
    } catch (_) {
      // GPS permission, service or a fix may be unavailable; saved area is
      // still usable but must not be represented as a current GPS fix.
      if(current())_markStartupReady();
    }
  }

  (LatLng,String,List<String>,bool)? _home;
  bool _exploring=false;
  int _browseKm=3;
  Future<void> _browse() async {
    ++_locationGeneration;
    final chosen=await Navigator.of(context).push<Object>(MaterialPageRoute(builder:(_)=>LocalAreaPicker(presets:_areas,allowReturn:_home!=null,
      currentArea:_point==null?null:_areaTitle,radius:_browseKm,radii:nearbyMapRadii)));
    if(!mounted||chosen==null)return;
    if(chosen is int&&nearbyMapRadii.contains(chosen)){
      setState(()=>_browseKm=chosen);
      return;
    }
    if(chosen=='gps'){await _confirmGps();return;}
    if(chosen=='home'&&_home!=null){
      final saved=_home!;
      setState((){_point=saved.$1;_label=saved.$2;_verifiedAreas=saved.$3;_gps=saved.$4;_home=null;_exploring=false;});
    }else if(chosen is DirectoryLocation){
      if(!_exploring&&_point!=null)_home=(_point!,_label,_verifiedAreas,_gps);
      _exploring=true;
      _applyLocation(chosen,live:false);
    }
  }
  Future<void> _confirmGps() async {
    bool chooseArea=false;
    ++_locationGeneration;
    final location = await showModalBottomSheet<DirectoryLocation>(context: context,
      useSafeArea: true, isScrollControlled: true, showDragHandle: true,
      backgroundColor: Colors.white,
      builder: (sheet) => DirectoryLocationConfirmation(browse:(){chooseArea=true;Navigator.pop(sheet);},
        capture: widget.locationCapture ?? () => captureDirectoryLocation()));
    if (!mounted) return;
    if(chooseArea){await _browse();return;}
    if(location==null)return;
    _exploring=false;_home=null;
    _applyLocation(location);
    final saved = await saveDirectoryLocation(location);
    if (!saved && mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
      content: Text('Location confirmed for this session. It could not be saved on this device.')));
  }

  Future<void> _choose() async {
    if (_choosing || _locating) return;
    _choosing = true;
    try {
      if (_premium) { await _confirmGps(); return; }
      final selected = await showModalBottomSheet<String>(context: context,
        isScrollControlled: true, useSafeArea: true,
        builder: (ctx) => FractionallySizedBox(heightFactor: .7,
          child: ListView(children: [
            const Padding(padding: EdgeInsets.all(18),
              child: Text('Confirm your location', style: TextStyle(
                fontSize: 21, fontWeight: FontWeight.w800))),
            ListTile(leading: const Icon(Icons.my_location),
              title: const Text('Use my current location'),
              subtitle: const Text('Permission is requested only when selected.'),
              onTap: () => Navigator.pop(ctx, 'gps')),
            for (final area in _areas.keys) ListTile(
              leading: const Icon(Icons.location_on_outlined),
              title: Text(area), onTap: () => Navigator.pop(ctx, area)),
          ])));
      if (!mounted || selected == null) return;
      if (selected == 'gps') {
        await _locate();
      } else if (_areas.containsKey(selected)) {
        setState(() { _point = _areas[selected]; _label = selected; _gps = false; });
      }
    } finally { _choosing = false; }
  }

  Future<void> _locate() async {
    setState(() => _locating = true);
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        throw StateError('Location is disabled');
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission != LocationPermission.always &&
          permission != LocationPermission.whileInUse) {
        throw StateError('Location permission not granted');
      }
      final current = await Geolocator.getCurrentPosition(locationSettings:
        const LocationSettings(accuracy: LocationAccuracy.medium,
          timeLimit: Duration(seconds: 15)));
      if (!validNearbyPoint(current.latitude, current.longitude)) {
        throw StateError('Invalid position');
      }
      if (!mounted) return;
      setState(() {
        _point = LatLng(current.latitude, current.longitude);
        _label = 'My current area'; _gps = true;
      });
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
        content: Text('Location unavailable. Please choose your area manually.')));
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  Future<void> _directions(OnlineShop item, LatLng point) async {
    try {
      final uri = shopDirectionsUri(name: item.name, address: item.address,
        latitude: point.latitude, longitude: point.longitude);
      if (uri == null || !await launchUrl(uri, mode: LaunchMode.externalApplication)) {
        throw StateError('Maps unavailable');
      }
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Directions could not be opened.')));
    }
  }

  Future<void> _openAdBusiness(Map<String,dynamic> ad) async {
    if(widget.showPreviewBanner||!validVpsAd(ad,DateTime.now()))return;
    final id=ad['shopId'];if(id is! String)return;
    try{
      final rows=await (widget.verifiedSearch??findVerifiedBusinesses)(id);
      if(!mounted)return;
      final matches=rows.where((x)=>x.id==id);
      if(matches.isEmpty)throw StateError('Business unavailable');
      final business=matches.first,lat=ad['latitude'],lon=ad['longitude'];
      if(!business.mapPending&&lat is num&&lon is num&&validNearbyPoint(lat.toDouble(),lon.toDouble())){
        final point=LatLng(lat.toDouble(),lon.toDouble());
        final kind=business.category=='retail'?'variety':business.category;
        final item=OnlineShop(id,business.name,business.area,business.address,'https://teyza.co.za','teyza_verified','',point.latitude,point.longitude,shopCategory:kind,verifiedListing:true,categorizationVerified:true,businessType:business.type,publicDetails:business.details);
        final group=teyzaDiscoveryClassification(shopCategory:kind,businessType:business.type,placeTypes:const [],name:business.name);
        await _show(item,group.$1,teyzaDiscoveryCategoryLabel(group.$2),point);return;
      }
      openVerifiedBusinessProfile(context,business);
    }catch(_){if(mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('The advertised business is currently unavailable.')));}
  }

  Future<void> _show(OnlineShop item, String group, String label, LatLng point) async {
    if (!mounted || _offerOpen) return;
    _offerOpen = true;
    try {
      final service = !nearbyProductBusiness(group);
      await showNearbyOffers(context, item.name, () async {
        Shop? merchant;
        if(!widget.showPreviewBanner&&item.verifiedListing&&widget.merchantLookup!=null){
          try{merchant=await widget.merchantLookup!(item.id,point);}catch(_){/* Keep the verified profile accessible. */}
        }
        final selling=merchant!=null&&merchant.id==item.id&&merchant.canShop&&merchant.identityVerified&&widget.onShopProducts!=null;
        final independent = !item.verifiedListing && item.origin=='overture_maps';
        final info = independent?DirectoryProfileInfo.describe(name:item.name,area:item.area,categoryLabel:label,group:group,photo:item.directoryPhoto):null;
        return NearbyOfferData(
        directoryInfo:info,
        heading: service ? 'Services & offerings' : 'Products & offerings',
        description: label, address: item.verifiedListing?verifiedPublicAddress(item.address,[item.area]):item.address, accent: teyzaMapCategoryColor(group),
        overview:verifiedOverview(item),
        distance: _point == null ? '' : '${nearbyDistanceKm(_point!, point).toStringAsFixed(1)} km away',
        businessImage: independent?DirectoryProfileArtwork(photo:info?.photo,fallback:ExploreCategoryArt(category:group,light:true)):PublicBusinessArtwork(details:item.publicDetails,verified:item.verifiedListing,fallback:ExploreCategoryArt(category:group,light:true)),
        service: service&&!selling, canBuy: selling,
        shop:selling?()=>widget.onShopProducts!(item.id,item.name,point):null,
        offers:selling?[for(final p in merchant.products.where((p)=>p.inStock&&p.stock>0&&p.priceCents>0))NearbyOffer(id:p.id,name:p.name,price:rand(p.priceCents),availability:'In stock',image:PremiumPublishedProductImage(p.picture))]:const [],
        unavailable: selling?'':widget.showPreviewBanner ? 'Directory preview only. Live merchant services are not connected.' : independent?'Online orders are not available for this independent listing yet.':'This business has no verified online offerings available yet.',
        online: selling?'Cash checkout available':'Online orders not available',
        delivery:selling&&merchant.delivery?'R37 local delivery':'Delivery not enabled', collection:selling&&merchant.pickup?'Free collection':'Collection not enabled',
        verified:item.verifiedListing,payment:item.verifiedListing&&(item.publicDetails.cashAccepted||item.publicDetails.onlinePaymentsAccepted)?item.publicDetails.paymentLabel:'',
        chat:widget.showPreviewBanner?null:businessChatAction(context,verified:item.verifiedListing,onChat:ListingChat.forBusiness(context,item.id,item.name)),
        call:widget.showPreviewBanner?null:businessCallAction(context,verified:item.verifiedListing,phone:item.publicDetails.phone),
        empty: service?'No published services or prices yet.':'No products on sale at this business yet.',
        mapPreview: widget.nativeMap ? TeyzaNativeMap(
          center: point, origin: point, radius: 1, confirmed: true,
          preview: true, cameraRevision: 0, topInset: 0, bottomInset: 0,
          businesses: [TeyzaMapPoint('selected-business', point, group, item.verifiedListing, name: item.name)],
          selected: 'selected-business', focus: point,
          onSelect: (_) {}, onCenterChanged: (_) {}, onPan: () {}) : null,
        directions: () => unawaited(_directions(item, point)));
      }, premium: _premium);
    } finally { _offerOpen = false; }
  }

  String get _areaTitle=>_exploring?_label:_verifiedAreas.isNotEmpty?_verifiedAreas.toSet().join(', '):_label;
  void _openBag151(){
    final action=widget.onLocalCart;
    if(action==null)return;
    // A saved local basket can open regardless of the current map radius.
    if(widget.basketCount>0){action(_point??const LatLng(-28.5,25),_browseKm,_label);return;}
    if(_point==null){unawaited(_choose());return;}
    action(_point!,_browseKm,_label);
  }
  void _openServices158(){if(_point==null){unawaited(_choose());return;}widget.onBusinessServices?.call(_point!,_browseKm,_label);}
  void _openCommunityMap(){
    if(_point==null){unawaited(_choose());return;}
    Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityPublicMapPage(point:_point!,radius:_browseKm.clamp(1,20).toInt(),area:_areaTitle,nativeMap:widget.nativeMap,signIn:widget.shopping?.signIn)));
  }
  Widget _shop151()=>SupplierShopPage(store:widget.supplierStore!,location:_point==null?'Choose location':_areaTitle,
    linkedProductId:_linkedProductId,onLinkedProductConsumed:()=>_linkedProductId=null,
    onLocation:()=>unawaited(_browse()),onBag:_openBag151,basketCount:widget.basketCount,
    onBorrow:widget.onCommunityBorrow,
    onCommunityMap:communityPublicBrowseQa?_openCommunityMap:null,
    localFeed:widget.onCommunityLend==null||_point==null?null:LocalFeed(_point!.latitude,_point!.longitude,_browseKm.clamp(1,20).toInt(),onBorrow:widget.onCommunityBorrow,onOpenItem:communityPublicBrowseQa?(id)=>Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityPublicMapPage(point:_point!,radius:_browseKm.clamp(1,20).toInt(),area:_areaTitle,nativeMap:widget.nativeMap,initialItemId:id,signIn:widget.shopping?.signIn))):null),
    nearbyBuilder:widget.nearbyShopBuilder==null?null:()=>_point==null?Center(child:Padding(padding:const EdgeInsets.all(24),child:Column(mainAxisSize:MainAxisSize.min,children:[
      const Icon(Icons.location_on_outlined,size:46,color:TeyzaDesign.marketplaceBlue),
      const SizedBox(height:10),const Text('Choose your location to discover shops near you.',textAlign:TextAlign.center),
      const SizedBox(height:12),FilledButton.icon(onPressed:()=>unawaited(_choose()),icon:const Icon(Icons.my_location),label:const Text('Choose location')),
    ]))):widget.nearbyShopBuilder!(_point!,_browseKm.clamp(1,20).toInt(),_areaTitle),
    onServices:widget.onBusinessServices==null?null:_openServices158,
    onNearby:(){
      if(_point==null){unawaited(_choose());return;}
      widget.onLocalProducts?.call(_point!,_browseKm,_label);
    });
  Widget _premiumHeader(VoidCallback onPrices,bool comparing) => widget.supplierStore!=null?
    MarketplaceHeader(location:_point==null?'Choose location':_areaTitle,onLocation:()=>unawaited(_browse()),
      onBag:_openBag151,basketCount:widget.basketCount,
      footer:widget.onBusinessServices==null&&!communityPublicBrowseQa?null:Wrap(children:[
      if(communityPublicBrowseQa)TextButton.icon(key:const ValueKey('home-community-items-map'),onPressed:_openCommunityMap,icon:const Icon(Icons.map_outlined),label:const Text('Buy / Borrow nearby')),
      if(widget.onBusinessServices!=null)TextButton.icon(key:const ValueKey('home-business-services-158'),style:TextButton.styleFrom(foregroundColor:TeyzaDesign.leaf,visualDensity:VisualDensity.compact),onPressed:_openServices158,icon:const Icon(Icons.home_repair_service_outlined),label:const Text('Services near you · Request a quote')),
    ])):Container(
    decoration: BoxDecoration(borderRadius: BorderRadius.circular(20),
      gradient: TeyzaDesign.brandGradient, boxShadow: TeyzaDesign.floatingShadows),
    child: Material(color: Colors.transparent, borderRadius: BorderRadius.circular(20),
      child: Padding(padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Row(children: [
            const Expanded(child: Align(alignment: Alignment.centerLeft,
              child: FittedBox(fit: BoxFit.scaleDown,
                child: TeyzaWordmark(width: 112, darkSurface: true)))),
            const SizedBox(width: 10),
            if(widget.shopping != null) Flexible(flex: 2, child: FittedBox(fit: BoxFit.scaleDown, child: TextButton.icon(
              key: const ValueKey('price-check'), onPressed: onPrices,
              style: TextButton.styleFrom(foregroundColor: TeyzaDesign.gold,
                minimumSize: const Size(48, 48),
                padding: const EdgeInsets.symmetric(horizontal: 12),
                side: const BorderSide(color: TeyzaDesign.gold, width: 1.2),
                shape: const StadiumBorder()),
              icon: Icon(comparing ? Icons.storefront_outlined : Icons.sell_outlined, size: 18),
              label: Text(comparing ? 'Shops' : 'Price check',
                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14))))),
            if(widget.accountAction != null) ...[
              const SizedBox(width: 8), ConstrainedBox(constraints: const BoxConstraints(maxWidth: 92), child: FittedBox(fit: BoxFit.scaleDown, child: widget.accountAction!)),
            ],
          ]),
          const SizedBox(height: 8),
          Material(color: Colors.white, borderRadius: BorderRadius.circular(16),
            child: InkWell(key: const ValueKey('directory-header-location'),
              onTap: () => unawaited(_browse()), borderRadius: BorderRadius.circular(16),
              child: Padding(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                child: Row(children: [
                  const Icon(Icons.place_outlined, color: TeyzaDesign.forest, size: 21),
                  const SizedBox(width: 7),
                  Expanded(child: Text(_point == null ? 'Choose location' : _areaTitle,
                    maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700,
                      color: TeyzaDesign.ink))),
                  const SizedBox(width: 8),
                  const Flexible(child: Text('Search another area', textAlign: TextAlign.right, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(color: TeyzaDesign.forest, fontSize: 12, fontWeight: FontWeight.w700))),
                  const Icon(Icons.expand_more_rounded, color: TeyzaDesign.forest, size: 23),
                ])))),
        ]))));

  @override
  Widget build(BuildContext context) => _launching?const ShopperLaunchScreen(showBenefits:true,message:'Finding your neighbourhood…'):AnnotatedRegion<SystemUiOverlayStyle>(
    value:SystemUiOverlayStyle.dark.copyWith(statusBarColor:Colors.white,systemNavigationBarColor:Colors.white,systemNavigationBarIconBrightness:Brightness.dark),
    child:Scaffold(backgroundColor:TeyzaDesign.ivory,
    body: DecoratedBox(decoration:BoxDecoration(color:widget.supplierStore==null?TeyzaDesign.ivory:Colors.white),child:SafeArea(child:ColoredBox(color:widget.supplierStore==null?TeyzaDesign.ivory:Colors.white,child:Column(children: [
      if (!_premium && widget.accountHeader!=null) widget.accountHeader!,
      if(widget.showPreviewBanner) Container(key: const ValueKey('internal-preview-banner'),
        width: double.infinity, color: const Color(0xFFFFE9BC),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: const Text('INTERNAL TEST · Directory only. Login, orders, chat and payments disabled.',
          textAlign: TextAlign.center, style: TextStyle(fontSize: 12,
            fontWeight: FontWeight.w700, color: Color(0xFF603B00)))),
      if (_locating) const LinearProgressIndicator(),
      if(widget.onBusinessServices!=null&&widget.supplierStore==null)TextButton.icon(key:const ValueKey('home-business-services-158'),onPressed:_openServices158,icon:const Icon(Icons.home_repair_service_outlined),label:const Text('Services near you · Request a quote')),
      Expanded(child: TeyzaNearbyMarketplace(
        origin: _point ?? const LatLng(-28.5, 25),
        locationLabel: _label, locationConfirmed: _point != null,
        originIsGps: _gps, nativeMap: widget.nativeMap,
        browsingArea:_exploring,requestedRadius:_browseKm,onRadiusChanged:(km)=>_browseKm=km,premiumDiscovery: _premium, shopping:_premium?widget.shopping:null,headerBuilder:_premium?_premiumHeader:null,
        supplierStore:widget.supplierStore,shopBuilder:widget.supplierStore==null?null:_shop151,initiallyShop:widget.initiallyShop,
        onAccount:widget.onAccount,onWork:widget.onWork,onGrow:widget.onGrow,onCommunityLend:widget.onCommunityLend,onCommunitySell:widget.onCommunitySell,onRegister:widget.showPreviewBanner?null:widget.onUpdateBusiness,onLocalProducts:widget.onLocalProducts,onLocalCart:widget.onLocalCart,onLocalOrders:widget.onLocalOrders,sponsoredLoader:widget.sponsoredLoader,onSponsoredBusiness:_openAdBusiness,onVerifiedListings:widget.onVerifiedListings,
        onCommunityItem:communityPublicBrowseQa&&!widget.showPreviewBanner?(id,point,radius)=>Navigator.push<void>(context,MaterialPageRoute(builder:(_)=>CommunityPublicMapPage(point:point,radius:radius.clamp(1,20).toInt(),area:_areaTitle,nativeMap:widget.nativeMap,initialItemId:id,signIn:widget.shopping?.signIn))):null,
        verifiedAreas:_verifiedAreas,verifiedSearch:widget.verifiedSearch,basketCount:widget.basketCount,basketLabel:widget.basketLabel,
        requestSpacing: widget.requestSpacing,
        onChooseLocation: () => unawaited(_choose()),
        loadApprovedDirectory:!widget.showPreviewBanner&&widget.supplierStore!=null&&widget.loader==null?
          (point,kind,radius)=>findApprovedNearbyShops(point.latitude,point.longitude,radius,kind):null,
        loadDirectory: widget.loader ?? (point, kind, radius) => findOnlineShops(
          latitude: point.latitude, longitude: point.longitude,
          category: kind, radiusKm: radius,includeApproved: widget.showPreviewBanner?approvedListingsReady:widget.supplierStore==null),
        compose: (rows) => composeDirectoryPreview(rows,
          show: (item, group, label, point) => unawaited(_show(item, group, label, point)),
          directions: (item, point) => unawaited(_directions(item, point))))),
    ]))))));
}



