import 'community_public_browse.dart';
import 'live_market_policy.dart';
import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'listing_chat.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'business_categories.dart';
import 'discover_businesses.dart';
import 'shopper_discovery.dart';
import 'shopper_design.dart';
import 'premium_market_widgets.dart';
import 'teyza_native_map.dart';
import 'shopper_splash.dart';
import 'premium_discovery_ui.dart';
import 'verified_business_directory.dart';
import 'public_discovery_card.dart';
import 'local_sponsored_discovery.dart';
import 'map_shopping.dart';
import 'local_benefits.dart';
import 'local_benefits_api.dart';
import 'profile_pictures.dart' show businessPictureChanges;
import 'supplier_storefront.dart';
import 'cash_actions.dart';
import 'lender_nearby.dart';
import 'shopper_auth.dart';
part 'map_shop_panel.dart';

const nearbyMapRadii = <int>[1, 3, 5, 10, 20];
const nearbyDefaultRadius = 3;

int? nextNearbyRadius(int radius) {
  for (final candidate in nearbyMapRadii) {
    if (candidate > radius) return candidate;
  }
  return null;
}
const _forest = TeyzaDesign.forest;
const _gold = TeyzaDesign.gold;

// Only an approved, first-party tile endpoint is accepted. Never fall back to
// Google Places or an unrestricted community tile service. No URL or secret
// is required for the coordinate-only development preview.
const _tileTemplate = String.fromEnvironment('TEYZA_NEARBY_TILE_URL');
const _tileCredit = String.fromEnvironment('TEYZA_NEARBY_TILE_ATTRIBUTION');
bool nearbyTilesAllowed(String url, String attribution) {
  final uri = Uri.tryParse(url.replaceAll('{z}', '10').replaceAll('{x}', '1')
      .replaceAll('{y}', '2'));
  return uri != null && uri.scheme == 'https' &&
      uri.host == 'api.teyza.co.za' && uri.port == 443 &&
      uri.userInfo.isEmpty && !uri.hasQuery && !uri.hasFragment &&
      uri.path.startsWith('/maps/') && !uri.path.contains('..') &&
      url.contains('{z}') && url.contains('{x}') && url.contains('{y}') &&
      attribution.trim().isNotEmpty;
}

bool validNearbyPoint(double? lat, double? lon) =>
    lat != null && lon != null && lat.isFinite && lon.isFinite &&
    lat.abs() <= 85 && lon.abs() <= 180 && !(lat == 0 && lon == 0);

double nearbyDistanceKm(LatLng a, LatLng b) {
  final p = math.pi / 180;
  final x = math.sin((b.latitude - a.latitude) * p / 2);
  final y = math.sin((b.longitude - a.longitude) * p / 2);
  final h = x * x + math.cos(a.latitude * p) * math.cos(b.latitude * p) * y * y;
  return 12742 * math.asin(math.sqrt(h.clamp(0.0, 1.0)));
}

String nearbyPhone(String raw) {
  final s = raw.trim().replaceAll(RegExp(r'[\s().-]'), '');
  return RegExp(r'^\+?[0-9]{7,15}$').hasMatch(s) ? s : '';
}

bool nearbyProductBusiness(String category) =>
    ['spaza', 'retail', 'food', 'manufacturing', 'wholesale'].contains(category);

// These discovery actions open information, not an order or confirmed booking.
// Purchase and booking permissions are checked in the business preview.
String nearbyOfferLabel(String category, {required bool canShop}) {
  if (category == 'wholesale') return 'Wholesale';
  if (canShop || nearbyProductBusiness(category)) return 'Buy here';
  return 'Book us';
}

class NearbyMapBusiness {
  final String id, name, category, description, address, photo, phone;
  final String? price;
  final LatLng point;
  final bool verified;
  final bool communityItem, lender;
  final PublicCardDetails publicDetails;
  final VoidCallback onProfile, onDirections;
  final VoidCallback? onChat, onShop, onOffers, onOpenDetails, onClaim;
  final String offerLabel, hoursLabel, tradingHours;
  final double? rating;
  final int ratingCount;
  final Future<String> Function()? resolvePhone;
  const NearbyMapBusiness({required this.id, required this.name, this.price,
    required this.category, required this.description, required this.point,
    required this.onProfile, required this.onDirections, this.address = '',
    this.photo = '', this.phone = '', this.verified = false, this.communityItem=false, this.lender=false, this.publicDetails=const PublicCardDetails(),this.onChat,
    this.onShop, this.onOffers, this.onOpenDetails, this.onClaim, this.resolvePhone, this.offerLabel = 'View business',
    this.hoursLabel = '', this.tradingHours = '', this.rating, this.ratingCount = 0});
}

List<NearbyMapBusiness> communityHomeMapItems(List<Map<String,dynamic>> rows,ValueChanged<String> open){
  return <NearbyMapBusiness>[for(final r in rows.where(publicRowValid)) NearbyMapBusiness(
      id:'community-'+(r['id'] as String),name:r['title'] as String,category:'retail',communityItem:true,
      description:"${r['kind']=='lend'?'For rent':'For sale'} · ${r['condition']=='new'?'New':'Used'} · ${r['area']}",
      price:'R'+((r['cents'] as int)/100).toStringAsFixed(2)+(r['kind']=='lend'?' / day':''),
      address:r['area'] as String,point:LatLng((r['lat'] as num).toDouble(),(r['lng'] as num).toDouble()),
      onProfile:()=>open(r['id'] as String),
      onOffers:()=>open(r['id'] as String),
      onOpenDetails:()=>open(r['id'] as String),onDirections:(){},offerLabel:'View item')];
}

/// Both marker and card layers consume this exact list. Coordinate-less
/// records are excluded; a shared city name is not evidence of proximity.
/// Keep every business as its own category pin. Pins that would sit on top of
/// each other are nudged apart so both icons stay visible and tappable.
Map<String, LatLng> spreadNearbyPinPoints(List<NearbyMapBusiness> items, double zoom, LatLng center) {
  final placed = <String, LatLng>{};
  final ordered = [...items]..sort((a, b) => a.id.compareTo(b.id));
  final metersPerPixel = 156543.03392 * math.cos(center.latitude * math.pi / 180) / math.pow(2, zoom);
  final minMeters = math.max(18.0, 28 * metersPerPixel);
  const distance = Distance();
  for (final item in ordered) {
    var point = item.point;
    for (var attempt = 0; attempt < 8; attempt++) {
      final clash = placed.values.any((other) => distance.as(LengthUnit.Meter, point, other) < minMeters);
      if (!clash) break;
      final angle = (placed.length + attempt) * 2.2;
      final north = math.cos(angle) * minMeters * (attempt + 1) / 111195;
      final east = math.sin(angle) * minMeters * (attempt + 1) /
          (111195 * math.max(.2, math.cos(item.point.latitude * math.pi / 180)));
      point = LatLng(item.point.latitude + north, item.point.longitude + east);
    }
    placed[item.id] = point;
  }
  return placed;
}

List<NearbyMapBusiness> filterNearbyMapBusinesses(
    Iterable<NearbyMapBusiness> items, LatLng center, int radius,
    {String category = 'all', String query = ''}) {
  final words = query.toLowerCase().trim().split(RegExp(r'\s+'))
      .where((word) => word.isNotEmpty);
  final unique = <String, NearbyMapBusiness>{};
  for (final item in items) {
    if (marketFixture(item.name,item.publicDetails.aboutBusiness) || item.id.isEmpty || item.name.trim().isEmpty ||
        !validNearbyPoint(item.point.latitude, item.point.longitude) ||
        nearbyDistanceKm(center, item.point) > radius ||
        (category != 'all' && item.category != category)) continue;
    final haystack = '${item.name} ${item.description} ${item.address} '
        '${teyzaDiscoveryCategoryLabel(item.category)}'.toLowerCase();
    if (!words.every(haystack.contains)) continue;
    unique.putIfAbsent(item.id, () => item);
  }
  return unique.values.toList()..sort((a, b) {
    final d = nearbyDistanceKm(center, a.point)
        .compareTo(nearbyDistanceKm(center, b.point));
    return d == 0 ? a.id.compareTo(b.id) : d;
  });
}

typedef NearbyDirectoryLoader = Future<List<OnlineShop>> Function(
    LatLng center, String category, int radius);
typedef LocalCommerceAction = void Function(LatLng point,int radius,String area);
typedef NearbyBusinessComposer = List<NearbyMapBusiness> Function(
    List<OnlineShop> directory);

class TeyzaNearbyMarketplace extends StatefulWidget {
  final LatLng origin;
  final String locationLabel;
  final bool locationConfirmed, originIsGps,browsingArea;
  final ValueChanged<int>? onRadiusChanged;
  final bool nativeMap, premiumDiscovery;
  final Widget? premiumHeader;
  final SupplierStore? supplierStore;
  final Widget Function()? shopBuilder;
  final bool initiallyShop, initiallyNearby;
  final MapShopping? shopping;
  final Widget Function(VoidCallback,bool)? headerBuilder;
  final VoidCallback? onNotifications,onAccount,onGrow,onRegister,onWork,onCommunitySell;
  final LocalCommerceAction? onCommunityLend;
  final int? requestedRadius;
  final LocalCommerceAction? onLocalProducts,onLocalCart;
  final VoidCallback? onLocalOrders;
  final int basketCount;
  final String basketLabel;
  final LocalSponsoredLoader? sponsoredLoader;
  final Future<void> Function(Map<String,dynamic>)? onSponsoredBusiness;
  final ValueChanged<String>? onVerifiedListings;
  final List<String> verifiedAreas;
  final VerifiedBusinessSearch? verifiedSearch;
  final NearbyDirectoryLoader loadDirectory;
  final NearbyDirectoryLoader? loadApprovedDirectory;
  final NearbyBusinessComposer compose;
  final void Function(String,LatLng,int)? onCommunityItem;
  final Future<List<Map<String,dynamic>>> Function(LatLng point,int radiusKm)? lenderLoader;
  final ShopperSession? session;
  final VoidCallback onChooseLocation;
  final Future<bool> Function(Uri)? externalLauncher;
  final Duration requestSpacing;
  final Future<void> Function()? onRefreshMerchants;
  const TeyzaNearbyMarketplace({super.key, required this.origin,
    required this.locationLabel, required this.loadDirectory,
    required this.compose, required this.onChooseLocation,
    this.externalLauncher, this.onRefreshMerchants,this.loadApprovedDirectory,
    this.locationConfirmed = true, this.originIsGps = false,this.browsingArea=false,this.onRadiusChanged, this.nativeMap = false,
    this.onNotifications, this.onAccount, this.onWork, this.onGrow,this.onRegister,this.onCommunityLend,this.onCommunitySell,this.requestedRadius, this.onLocalProducts,this.onLocalCart,this.onLocalOrders,this.sponsoredLoader,this.onSponsoredBusiness,this.onVerifiedListings,this.verifiedAreas=const [],this.verifiedSearch, this.premiumDiscovery = false, this.premiumHeader,this.shopping,this.headerBuilder,this.supplierStore,this.shopBuilder,
    this.basketCount=0,this.basketLabel='',this.requestSpacing = const Duration(milliseconds: 850),this.initiallyShop=false,this.initiallyNearby=false,this.onCommunityItem,this.lenderLoader,this.session});
  @override
  State<TeyzaNearbyMarketplace> createState() => _TeyzaNearbyMarketplaceState();
}

class _TeyzaNearbyMarketplaceState extends State<TeyzaNearbyMarketplace> with WidgetsBindingObserver, SingleTickerProviderStateMixin {
  final _map = MapController();
  late final AnimationController _cameraMotion = AnimationController(vsync: this, duration: const Duration(milliseconds: 420));
  LatLng? _cameraFrom, _cameraTo;
  double _zoomFrom = 0, _zoomTo = 0;
  final _shop = _MapPanelState();
  void _edit(VoidCallback action){if(mounted)setState(action);}
  bool get _shopping=>_shop.mode.isNotEmpty && widget.shopping!=null;
  bool get _pricing=>_shop.mode=='Prices';
  void _accountUpdated(){
    if(!mounted||!_shopping||widget.shopping?.signedIn==true&&widget.shopping?.session.userId==_shop.uid)return;
    if(_shop.uid!=null)_closeShopping();
  }

  final _sheet = DraggableScrollableController();
  double? _premiumHeight;
  bool _draggingPremiumSheet = false;
  bool _premiumCollapsed = false;
  bool get _reduceMotion => MediaQuery.disableAnimationsOf(context);
  double get _premiumMaxHeight {
    final available = math.max(1.0, _mapHeight - _navInset);
    return math.min(available, math.max(128.0, available - _topInset - 56));
  }
  double get _premiumMinHeight => math.min(_premiumMaxHeight,
      _shopping ? _premiumPanelHeight : 128 + _textGrowth * 40);
  double get _premiumSheetHeight => (_premiumHeight ?? _premiumPanelHeight)
      .clamp(_premiumMinHeight, _premiumMaxHeight).toDouble();
  void _resetPremiumSheet() {
    _premiumHeight = null;
    _premiumCollapsed = false;
    _draggingPremiumSheet = false;
  }
  void _resizePremiumSheet(double height, {bool collapsed = false}) {
    setState(() {
      _premiumHeight = height.clamp(_premiumMinHeight, _premiumMaxHeight).toDouble();
      _premiumCollapsed = collapsed;
      _draggingPremiumSheet = false;
      _cameraRevision++;
    });
    if (!widget.nativeMap) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        final focus = _nativeFocus;
        if (focus != null) _focusFallback(focus); else _fitRadius();
      });
    }
  }
  void _expandPremiumSheet() => _resizePremiumSheet(_premiumMaxHeight);
  Widget _premiumHandle() => Semantics(
    button: true,
    label: 'Resize nearby results',
    hint: 'Drag up for more space or down to see more of the map',
    onIncrease: _expandPremiumSheet,
    onDecrease: () => _resizePremiumSheet(_premiumMinHeight, collapsed: true),
    child: GestureDetector(
      key: const ValueKey('nearby-sheet-handle'),
      behavior: HitTestBehavior.opaque,
      onTap: () => _resizePremiumSheet(_premiumSheetHeight >= _premiumMaxHeight - 8
          ? _premiumPanelHeight : _premiumMaxHeight),
      onVerticalDragStart: (_) => setState(() {
        _premiumHeight = _premiumSheetHeight;
        _draggingPremiumSheet = true;
      }),
      onVerticalDragUpdate: (details) => setState(() {
        _premiumHeight = (_premiumSheetHeight - details.delta.dy)
            .clamp(_premiumMinHeight, _premiumMaxHeight).toDouble();
        _premiumCollapsed = _premiumHeight! < _premiumPanelHeight * .7;
      }),
      onVerticalDragEnd: (details) {
        final stops = [_premiumMinHeight,
          _premiumPanelHeight.clamp(_premiumMinHeight, _premiumMaxHeight).toDouble(),
          _premiumMaxHeight];
        final current = _premiumSheetHeight;
        final velocity = details.primaryVelocity ?? 0;
        final target = velocity < -350 ? stops.last : velocity > 350 ? stops.first
            : stops.reduce((a, b) => (a - current).abs() < (b - current).abs() ? a : b);
        _resizePremiumSheet(target, collapsed: target == stops.first);
      },
      onVerticalDragCancel: () => _resizePremiumSheet(_premiumPanelHeight),
      child: const SizedBox(height: 28, child: Center(child: PremiumSheetHandle())),
    ));
  final _carouselScroll=ScrollController();
  List<String?> _carouselIds=const [];
  double _carouselWidth=1;
  bool _carouselDragged=false;
  String? _carouselCandidate;
  int _carouselIntent=0;
  ScrollController? _list;
  double _mapHeight = 0, _mapWidth = 0;
  // Reserve only the compact card and header space. Keep accessible text room.
  double get _textGrowth => math.max(0.0,MediaQuery.textScalerOf(context).scale(14)/14-1);
  bool get _market151=>widget.supplierStore!=null&&widget.shopBuilder!=null;
  late bool _nearYouMap=widget.initiallyNearby;
  bool get _retailHome=>_market151&&!_nearYouMap&&(_tab==0||_tab==1);
  bool get _shelfVisible=>false;
  double get _shelfHeight=>_mapHeight<540?104:146;
  double get _carouselHeight=>_market151?(_mapHeight>=680?120:112)+_textGrowth*85:illustratedBusinessCardHeight(context);
  double get _premiumPanelHeight {
    if(_shopping)return math.min((_pricing?433.0:381.0)+_textGrowth*65,math.max(168.0,(_mapHeight-_navInset)*.58));
    if(_market151)return _carouselHeight+28;
    final stackedHeader=_mapWidth-22<340||MediaQuery.textScalerOf(context).scale(17)>21;
    return _carouselHeight+(stackedHeader?146.0:122.0)+_textGrowth*54;
  }
  double get _initialSheet {
    if(!widget.premiumDiscovery||_mapHeight<=0)return .44;
    return (_premiumPanelHeight/math.max(1.0,_mapHeight-_navInset)).clamp(.25,.72).toDouble();
  }
  double get _topInset => _market151 ? (_shopping?196.0:(_mapHeight>=680?284.0:260.0))+_textGrowth*22+(_shopping?0:(_legendOpen?84.0:38.0)) : widget.premiumDiscovery ? (widget.premiumHeader == null && widget.headerBuilder==null ? 112.0 : 242.0 + _textGrowth * 24) : 194.0;
  bool get _hasFloatingBasket=>!_market151&&widget.premiumDiscovery&&widget.basketCount>0&&widget.onLocalCart!=null;
  double get _navInset => widget.premiumDiscovery ? (_hasFloatingBasket?132.0:64.0)+(_shelfVisible?_shelfHeight:0) : 0.0;
  // The compact marketplace starts at its advertised radius so verified
  // businesses are visible. Legacy discovery retains the street-first view.
  late bool _closeUserView = !_market151 && _radius==nearbyDefaultRadius && !widget.browsingArea;
  final _searchController = TextEditingController();
  int _tab = 0;
  int _cameraRevision = 0;
  LatLng? _nativeCenter, _nativeFocus;
  final _favorites = <String>{};
  bool _favoritesOnly = false;
  late bool _verifiedFirst=widget.premiumDiscovery;
  List<Map<String,dynamic>> _localAds=[];
  int _adGeneration=0;
  Timer? _adRefresh;
  Future<void> _loadLocalAds()async{
    final loader=widget.sponsoredLoader, generation=++_adGeneration;
    if(loader==null||!widget.locationConfirmed){if(mounted)setState(()=>_localAds=[]);return;}
    final origin=widget.origin;
    try{final ads=await loader(origin);if(mounted&&generation==_adGeneration&&widget.origin==origin)setState(()=>_localAds=ads.where((ad)=>
      !hiddenMarketRow(ad)&&!marketFixture(ad['businessName']??ad['shopName'],ad['message'])).toList());}
    catch(_){if(mounted&&generation==_adGeneration)setState(()=>_localAds=[]);}
  }
  static const _favoritesKey = 'teyza_nearby_favorites_v1';
  final _cache = <String, (DateTime, List<OnlineShop>)>{};
  late LatLng _center;
  bool _mapReady = false, _busy = false, _mapMoved = false, _directoryReady=false;
  bool get _waitingForFirstRows=>widget.locationConfirmed&&(!_directoryReady||_approvedPending||
    (widget.verifiedSearch!=null&&widget.onVerifiedListings!=null&&_currentAddressScope.isNotEmpty&&_addressScope!=_currentAddressScope));
  late int _radius = nearbyMapRadii.contains(widget.requestedRadius)
      ? widget.requestedRadius! : nearbyDefaultRadius;
  int _request = 0;
  VoidCallback? _cancelDirectoryWait;
  String _category = 'all', _query = '';
  bool _legendOpen = false;
  String? _selected;
  List<OnlineShop> _directory = [];
  List<Map<String,dynamic>> _communityRows=[];
  List<Map<String,dynamic>> _lenderRows=[];
  List<OnlineShop> _approvedDirectory = [];
  bool _approvedPending=false, _approvedFailed=false;
  List<VerifiedBusinessListing> _addressRows=[];
  String _addressScope='';
  int _addressRefresh=0;
  List<String> get _verifiedAreas=>widget.locationConfirmed&&_center==widget.origin?widget.verifiedAreas:const [];
  String get _currentAddressScope=>verifiedLookupScope(_query,_verifiedAreas);
  List<String> _failed = [];
  bool get _tiles => nearbyTilesAllowed(_tileTemplate, _tileCredit);
  List<NearbyMapBusiness> get _results {
    if (!widget.locationConfirmed) return [];
    final merged={for(final row in _directory)row.id:row,for(final row in _approvedDirectory)row.id:row};
    if(_addressScope==_currentAddressScope){
      for(final a in _addressRows){
        final lat=a.latitude,lon=a.longitude;
        if(a.mapPending||a.id.isEmpty||lat==null||lon==null||!validNearbyPoint(lat,lon))continue;
        merged.putIfAbsent(a.id,()=>OnlineShop(a.id,a.name,a.area,a.address,'https://teyza.co.za','teyza_verified','',lat,lon,
          shopCategory:a.category=='retail'?'variety':a.category,verifiedListing:true,categorizationVerified:true,businessType:a.type,publicDetails:a.details));
      }
    }
    final community=widget.onCommunityItem==null?<NearbyMapBusiness>[]:communityHomeMapItems(_communityRows,(id)=>widget.onCommunityItem!(id,_center,_radius));
    final lenders=_category=='all'||_category=='lender'
      ? lenderMapItems(_lenderRows,_center,_radius,onOpen:(_){})
      : <NearbyMapBusiness>[];
    final matches = filterNearbyMapBusinesses([...widget.compose(merged.values.toList()),...community], _center, _radius,
      category: _category, query: _query);
    if (_category == 'all' || _category == 'lender') {
      matches.addAll(lenders);
      matches.sort((a, b) {
        final promo = (b.lender && b.offerLabel == 'Sponsored' ? 1 : 0) - (a.lender && a.offerLabel == 'Sponsored' ? 1 : 0);
        return promo;
      });
    }
    final result = matches.where((b) => !_favoritesOnly || _favorites.contains(b.id)).toList();
    if (_verifiedFirst) result.sort((a, b) {
      final verified = (b.verified ? 1 : 0).compareTo(a.verified ? 1 : 0);
      if (verified != 0) return verified;
      final d = nearbyDistanceKm(_center, a.point).compareTo(nearbyDistanceKm(_center, b.point));
      return d != 0 ? d : a.id.compareTo(b.id);
    });
    return result;
  }

  Future<void> _loadFavorites() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (mounted) setState(() => _favorites.addAll(prefs.getStringList(_favoritesKey) ?? []));
    } catch (_) { /* Nearby browsing remains usable. */ }
  }

  Future<void> _toggleFavorite(String id) async {
    setState(() {
      if (!_favorites.remove(id)) _favorites.add(id);
      else if (_favoritesOnly && _selected == id) _selected = null;
    });
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setStringList(_favoritesKey, _favorites.toList()..sort());
    } catch (_) { /* Session favorites still work. */ }
  }
  String _cacheKey(LatLng point, int radius) =>
      '${point.latitude.toStringAsFixed(5)},${point.longitude.toStringAsFixed(5)},$radius';
  double get _zoom => widget.premiumDiscovery && _closeUserView && widget.locationConfirmed
      ? teyzaShopperStreetZoom : 11.5 - math.log(_radius / 5) / math.ln2;

  void _pictureChanged() {
    if (!mounted) return;
    _cache.clear();
    if (widget.locationConfirmed) unawaited(_refreshAll());
  }

  @override
  void initState() {
    super.initState();
    if(widget.initiallyShop&&widget.premiumDiscovery&&_market151)_tab=1;
    businessPictureChanges.addListener(_pictureChanged);
    widget.shopping?.session.addListener(_accountUpdated);
    WidgetsBinding.instance.addObserver(this);
    _center = widget.origin;
    unawaited(_loadFavorites());
    if(widget.sponsoredLoader!=null){
      _adRefresh=Timer.periodic(teyzaDiscoveryAdRefresh,(_){if(mounted)unawaited(_loadLocalAds());});
      WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)unawaited(_loadLocalAds());});
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_refresh());
    });
  }
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if(state==AppLifecycleState.resumed&&mounted){
      if(_pricing)_reloadShopping();
      if(widget.premiumDiscovery&&widget.locationConfirmed)unawaited(_refreshAll());
      else if(widget.sponsoredLoader!=null)unawaited(_loadLocalAds());
    }
  }
  @override
  void didUpdateWidget(covariant TeyzaNearbyMarketplace oldWidget) {
    super.didUpdateWidget(oldWidget);
    if(oldWidget.shopping?.session!=widget.shopping?.session){
      oldWidget.shopping?.session.removeListener(_accountUpdated);
      widget.shopping?.session.addListener(_accountUpdated);
      _shop.reset();
    }
    final requested=widget.requestedRadius;
    if(requested!=oldWidget.requestedRadius && requested!=_radius && nearbyMapRadii.contains(requested)){
      WidgetsBinding.instance.addPostFrameCallback((_){
        if(mounted&&widget.requestedRadius==requested&&_radius!=requested)_changeRadius(requested);
      });
    }
    if (oldWidget.origin != widget.origin ||
        oldWidget.locationConfirmed != widget.locationConfirmed || oldWidget.browsingArea!=widget.browsingArea) {
      _center = widget.origin;
      _shop.invalidate();
      _adGeneration++;_localAds=[];
      if(widget.sponsoredLoader!=null)WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)unawaited(_loadLocalAds());});
      _directory = [];_approvedDirectory=[];_approvedPending=false;_approvedFailed=false;_directoryReady=false;_addressRows=[];_addressScope='';_addressRefresh++;
      _selected = null;
      ++_request;
      _cancelDirectoryWait?.call();
      _busy = false;
      _mapMoved = false;
      _closeUserView = !_market151 && !widget.browsingArea && _radius==nearbyDefaultRadius;
      _resetCarousel();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        _fitRadius();
        _scrollTop();
        if(_shopping)_reloadShopping();
        unawaited(_refresh());
      });
    }
  }
  @override
  void dispose() {
    ++_request;
    businessPictureChanges.removeListener(_pictureChanged);
    WidgetsBinding.instance.removeObserver(this);
    _adGeneration++;_adRefresh?.cancel();
    _cancelDirectoryWait?.call();
    widget.shopping?.session.removeListener(_accountUpdated);
    _shop.dispose();
    _searchController.dispose();
    _cameraMotion.dispose();
    _carouselScroll.dispose(); _sheet.dispose(); _map.dispose();
    super.dispose();
  }

  /// Each refresh owns one cancellable wait at a time. A retired search cannot
  /// schedule another request, leave a pacing/timeout timer behind, or update
  /// the UI when its already-started network response eventually arrives.
  Future<T?> _awaitDirectory<T>(Duration duration, {
    Future<T> Function()? operation, T? elapsedValue,
  }) {
    final result = Completer<T?>();
    late final Timer timer;
    void finish(T? value) {
      if (result.isCompleted) return;
      timer.cancel();
      result.complete(value);
    }
    void fail(Object error, StackTrace stack) {
      if (result.isCompleted) return;
      timer.cancel();
      result.completeError(error, stack);
    }
    void cancel() => finish(null);
    timer = Timer(duration, () {
      if (operation == null) {
        finish(elapsedValue);
      } else {
        fail(TimeoutException('Nearby directory request timed out', duration),
          StackTrace.current);
      }
    });
    _cancelDirectoryWait = cancel;
    if (operation != null) {
      // A cancelled HTTP call may still finish. Consume its result or error
      // without starting another request or retaining the local timeout.
      unawaited(Future<T>.sync(operation).then<void>(
        (value) => finish(value), onError: (Object error, StackTrace stack) {
          fail(error, stack);
        }));
    }
    return result.future.whenComplete(() {
      if (identical(_cancelDirectoryWait, cancel)) _cancelDirectoryWait = null;
    });
  }

  Future<void> _refreshApproved(int serial,LatLng point,int radius) async {
    final loader=widget.loadApprovedDirectory;
    if(loader==null)return;
    final rows=<String,OnlineShop>{};
    bool failed=false;
    // Keep the approved feed independent of the slow Overture lookup, but
    // respect the approved-listings service's small concurrent request budget.
    for(final kind in ['variety','spaza','wholesale']){
      if(!mounted||serial!=_request)return;
      try{
        final incoming=await loader(point,kind,radius).timeout(const Duration(seconds:12));
        if(!mounted||serial!=_request)return;
        for(final p in incoming){
          if(p.origin=='teyza_verified'&&p.verifiedListing&&p.id.isNotEmpty&&
              validNearbyPoint(p.lat,p.lng)&&teyzaMatchesShopCategory(p,kind))rows[p.id]=p;
        }
        setState(()=>_approvedDirectory=rows.values.toList());
      }catch(_){failed=true;}
    }
    if(mounted&&serial==_request)setState((){_approvedPending=false;_approvedFailed=failed;});
  }

  Future<void> _refresh({bool force = false}) async {
    if (!mounted || !widget.locationConfirmed) return;
    final serial = ++_request, point = _center, radius = _radius;
    _cancelDirectoryWait?.call();
    if(widget.onCommunityItem!=null){
      setState(()=>_communityRows=[]);
      unawaited(publicNearby(point,radius.clamp(1,20).toInt()).then((rows){
        if(mounted&&serial==_request)setState(()=>_communityRows=rows);
      }).catchError((Object _){if(mounted&&serial==_request)setState(()=>_communityRows=[]);}));
    }
    if(widget.lenderLoader!=null){
      unawaited(widget.lenderLoader!(point,radius.clamp(1,20).toInt()).then((rows){
        if(mounted&&serial==_request)setState(()=>_lenderRows=rows);
      }).catchError((Object _){if(mounted&&serial==_request)setState(()=>_lenderRows=[]);}));
    }
    if(widget.loadApprovedDirectory!=null){
      setState((){_approvedDirectory=[];_approvedPending=true;_approvedFailed=false;});
      unawaited(_refreshApproved(serial,point,radius));
    }
    final key = _cacheKey(point, radius);
    final cached = _cache[key];
    if (!force && cached != null && DateTime.now().difference(cached.$1) < const Duration(minutes: 5)) {
      setState(() { _directory = cached.$2; _busy = false; _failed = [];_directoryReady=true; });
      return;
    }
    setState(() { _busy = true; _failed = []; if (!force) { _directory = [];_directoryReady=false; } });
    final results = <OnlineShop>[], failed = <String>[];
    const types = ['spaza', 'variety', 'wholesale'];
    for (var i = 0; i < types.length; i++) {
      // Keep the new requests sequential, not a three-request burst.
      if (widget.requestSpacing != Duration.zero) {
        final elapsed = await _awaitDirectory<bool>(
          widget.requestSpacing, elapsedValue: true);
        if (elapsed != true) return;
      }
      if (!mounted || serial != _request) return;
      final type = types[i];
      try {
        final rows = await _awaitDirectory<List<OnlineShop>>(
          const Duration(seconds: 25),
          operation: () => widget.loadDirectory(point, type, radius));
        if (rows == null || !mounted || serial != _request) return;
        results.addAll(rows.where((p) => (p.origin == 'overture_maps' || (p.origin == 'teyza_verified' && p.verifiedListing)) &&
            p.id.isNotEmpty && teyzaMatchesShopCategory(p, type) &&
            validNearbyPoint(p.lat, p.lng)));
      } catch (_) { failed.add(type); }
      if (!mounted || serial != _request) return;
      // Premium home publishes one complete snapshot, not three moving partial lists.
      if(_market151&&widget.loadApprovedDirectory==null){
        final approved=<String,OnlineShop>{for(final p in results)if(p.origin=='teyza_verified'&&p.verifiedListing)p.id:p};
        setState(()=>_directory=approved.values.toList());
      }
      if(!widget.premiumDiscovery){
        final partial = <String, OnlineShop>{for (final p in results) p.id: p};
        setState(() { _directory = partial.values.toList(); _failed = [...failed]; });
      }
    }
    if (!mounted || serial != _request) return;
    final complete=<String,OnlineShop>{for(final p in results)p.id:p}.values.toList();
    if (failed.isEmpty) {
      if (_cache.length >= 8) _cache.remove(_cache.keys.first);
      _cache[key] = (DateTime.now(), List.of(complete));
    }
    // A failed same-area refresh must not replace an already loaded shop list
    // with an empty list. Partial success is honest and remains discoverable.
    setState(() {
      if(force&&failed.isNotEmpty&&_directoryReady){
        final retained=_directory.where((row)=>row.origin=='overture_maps'&&!row.verifiedListing&&failed.any((type)=>teyzaMatchesShopCategory(row,type)));
        _directory=<String,OnlineShop>{for(final row in retained)row.id:row,for(final row in complete)row.id:row}.values.toList();
      }else{_directory=complete;}
      _failed=[...failed];_busy=false;_directoryReady=true;
    });
  }

  double get _bottomInset => math.min(_navInset + (widget.premiumDiscovery ? _premiumSheetHeight : math.max(0.0, _mapHeight - _navInset) * (_sheet.isAttached?_sheet.size:_initialSheet)),
      math.max(0.0, _mapHeight - _topInset - 100));
  EdgeInsets get _cameraPadding => EdgeInsets.fromLTRB(24, _topInset + 12, 24,
    _bottomInset + 12);

  void _onCameraTick() {
    if (!_mapReady || _cameraFrom == null || _cameraTo == null) return;
    final t = Curves.easeInOutCubic.transform(_cameraMotion.value);
    final from = _cameraFrom!, to = _cameraTo!;
    _map.move(
      LatLng(from.latitude + (to.latitude - from.latitude) * t,
        from.longitude + (to.longitude - from.longitude) * t),
      _zoomFrom + (_zoomTo - _zoomFrom) * t,
    );
  }

  void _moveCamera(LatLng center, double zoom, {required bool animate}) {
    _cameraMotion.stop();
    _cameraMotion.removeListener(_onCameraTick);
    if (!animate || _reduceMotion || (_map.camera.center == center && (_map.camera.zoom - zoom).abs() < .01)) {
      _map.move(center, zoom);
      return;
    }
    _cameraFrom = _map.camera.center;
    _cameraTo = center;
    _zoomFrom = _map.camera.zoom;
    _zoomTo = zoom;
    _cameraMotion
      ..value = 0
      ..addListener(_onCameraTick)
      ..forward();
  }

  void _fitRadius() {
    if (widget.nativeMap) {
      if (mounted) setState(() { _nativeFocus = null; _cameraRevision++; });
      return;
    }
    _nativeFocus=null;
    if (!_mapReady || _mapHeight < _topInset + 110 || !widget.locationConfirmed) return;
    final street=widget.premiumDiscovery&&_closeUserView;
    final fitKm = street ? .12 : _radius.toDouble();
    final lat = fitKm / 111.195;
    final lon = lat / math.max(.15, math.cos(_center.latitude * math.pi / 180));
    final fitted = CameraFit.bounds(bounds: LatLngBounds(
      LatLng((_center.latitude - lat).clamp(-85.0, 85.0).toDouble(),
        (_center.longitude - lon).clamp(-180.0, 180.0).toDouble()),
      LatLng((_center.latitude + lat).clamp(-85.0, 85.0).toDouble(),
        (_center.longitude + lon).clamp(-180.0, 180.0).toDouble())),
      padding: _cameraPadding, minZoom: street?teyzaShopperStreetZoom:3,
      maxZoom: street?teyzaShopperStreetZoom:17).fit(_map.camera);
    // Keep the radius inside the visible map window. The fitted centre sits
    // slightly off the raw coordinate when the header and sheet cover the map.
    _moveCamera(fitted.center, fitted.zoom, animate: true);
  }

  void _scrollTop() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _list?.hasClients == true) _list!.jumpTo(0);
    });
  }

  void _resetCarousel(){
    _carouselDragged=false;_carouselCandidate=null;
    final intent=++_carouselIntent;
    WidgetsBinding.instance.addPostFrameCallback((_){
      if(mounted&&intent==_carouselIntent&&_carouselScroll.hasClients)_carouselScroll.jumpTo(0);
    });
  }

  void _changeCenter(LatLng center, {bool closeUser = false}) {
    if (!widget.locationConfirmed) { widget.onChooseLocation(); return; }
    if (!validNearbyPoint(center.latitude, center.longitude)) return;
    setState(() { _resetPremiumSheet(); _center = center; _selected = null; _mapMoved = false;
      _closeUserView = closeUser&&!_market151; _directory = []; _approvedDirectory=[];_approvedPending=false;_approvedFailed=false;_failed = [];_directoryReady=false;_addressRows=[];_addressScope='';_addressRefresh++; });
    if (_sheet.isAttached) _sheet.jumpTo(_initialSheet);
    if(_shopping)_reloadShopping();
    _scrollTop(); _resetCarousel(); _fitRadius(); unawaited(_refresh());
  }

  void _changeRadius(int? value) {
    if (value == null || !nearbyMapRadii.contains(value)) return;
    final changed = _radius != value;
    setState(() { _resetPremiumSheet(); _radius = value; _selected = null; _mapMoved = false;
      _closeUserView = false;
      if (changed) { _directory = []; _approvedDirectory=[];_approvedPending=false;_approvedFailed=false;_failed = [];_directoryReady=false; }
    });
    if (_sheet.isAttached) _sheet.jumpTo(_initialSheet);
    _scrollTop(); _resetCarousel();
    WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) _fitRadius(); });
    if (changed) {widget.onRadiusChanged?.call(value);if(_shopping)_reloadShopping();unawaited(_refresh());}
  }

  void _changeFilter(String category, String query, {bool? favorites}) {
    setState(() {
      _category = category; _query = query; _selected = null; _nativeFocus=null;
      if (favorites != null) _favoritesOnly = favorites;
    });
    _scrollTop(); _resetCarousel();
  }

  void _focusFallback(LatLng point) {
    if (!_mapReady || _mapHeight < _topInset + 110) return;
    _map.fitCamera(CameraFit.bounds(bounds: LatLngBounds(
      LatLng(point.latitude - .001, point.longitude - .001),
      LatLng(point.latitude + .001, point.longitude + .001)),
      padding: _cameraPadding, maxZoom: 16, minZoom: 13));
  }

  void _select(NearbyMapBusiness item,{bool fromCarousel=false}) {
    if(!mounted)return;
    if(_shopping){_focusShop(item);return;}
    if(!fromCarousel){_carouselDragged=false;_carouselCandidate=null;++_carouselIntent;}
    if (_sheet.isAttached && _sheet.size > _initialSheet) _sheet.jumpTo(_initialSheet);
    setState(() { if(_premiumCollapsed)_resetPremiumSheet(); _selected = item.id; _mapMoved = false;_closeUserView=false;
      _nativeFocus = item.point; _cameraRevision++; });
    if(!widget.nativeMap)_focusFallback(item.point);
    if(!fromCarousel&&widget.premiumDiscovery&&_carouselScroll.hasClients){
      final index=_carouselIds.indexOf(item.id);
      if(index>=0){
        final target=(index*_carouselWidth).clamp(0.0,_carouselScroll.position.maxScrollExtent).toDouble();
        if (_reduceMotion) _carouselScroll.jumpTo(target);
        else unawaited(_carouselScroll.animateTo(target,duration:const Duration(milliseconds:220),curve:Curves.easeOut));
      }
    }
    if(!fromCarousel)_scrollTop();
  }

  Future<void> _refreshAll() async {
    if(mounted)setState((){_addressRefresh++;if(!widget.premiumDiscovery||_market151){_addressRows=[];_addressScope='';}});
    await Future.wait<void>([
      _refresh(force: true),
      if (widget.onRefreshMerchants != null) widget.onRefreshMerchants!(),
      if(widget.sponsoredLoader!=null)_loadLocalAds(),
    ]);
  }

  String _distance(NearbyMapBusiness item) {
    final km = nearbyDistanceKm(_center, item.point);
    return km < 1 ? '${(km * 1000).round()} m away' : '${km.toStringAsFixed(1)} km away';
  }
  Widget _businessImage(NearbyMapBusiness item,{bool minimal=false}) {
    if(item.communityItem)return PublicItemPicture(item.id.substring('community-'.length),0,key:ValueKey(item.id));
    final accent = teyzaMapCategoryColor(item.category);
    final fallback = minimal ? ColoredBox(color:const Color(0xFFE2F3E9),child:Center(child:Icon(teyzaDiscoveryIcon(item.category),size:37,color:TeyzaDesign.leaf))) : widget.premiumDiscovery ? ExploreCategoryArt(category: item.category, light: true)
      : ColoredBox(color: accent.withValues(alpha: .11),
        child: Center(child: Icon(teyzaDiscoveryIcon(item.category), size: 40,
            color: accent)));
    final uri = Uri.tryParse(item.photo);
    if (!item.verified || uri == null || uri.scheme != 'https' ||
        uri.host.isEmpty || uri.userInfo.isNotEmpty) return fallback;
    return Image.network(item.photo, fit: BoxFit.cover, width: double.infinity,
        errorBuilder: (_, __, ___) => fallback);
  }
  Color _categoryColor(String category) => teyzaMapCategoryColor(category);

  Widget _categoryBadge(String category) {
    final accent = _categoryColor(category);
    return Container(
      key: ValueKey('nearby-category-badge-$category'),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: accent.withValues(alpha: .12),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(teyzaDiscoveryIcon(category), size: 12, color: accent),
        const SizedBox(width: 3),
        Flexible(child: Text(teyzaDiscoveryCategoryLabel(category),
          maxLines: 1, overflow: TextOverflow.ellipsis,
          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: accent))),
      ]),
    );
  }

  Widget _businessNearbyBar() => Padding(
    padding: const EdgeInsets.fromLTRB(12, 2, 12, 6),
    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Align(alignment: Alignment.centerLeft, child: Material(
        color: Colors.white, elevation: 1, shadowColor: const Color(0x2207382D),
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          key: const ValueKey('nearby-legend-toggle'),
          borderRadius: BorderRadius.circular(18),
          onTap: () => setState(() => _legendOpen = !_legendOpen),
          child: Padding(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              const Icon(Icons.storefront_rounded, size: 14, color: TeyzaDesign.forest),
              const SizedBox(width: 4),
              const Flexible(child: Text('Business nearby', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontFamily: 'PT Sans', fontSize: 12, fontWeight: FontWeight.w800, color: TeyzaDesign.forest))),
              const SizedBox(width: 8),
              Container(width: 8, height: 8, decoration: BoxDecoration(color: lenderPinColor, borderRadius: BorderRadius.circular(3))),
              const SizedBox(width: 4),
              const Text('Lender nearby', style: TextStyle(fontFamily: 'PT Sans', fontSize: 12, fontWeight: FontWeight.w800, color: TeyzaDesign.forest)),
              const SizedBox(width: 4),
              Icon(_legendOpen ? Icons.expand_less : Icons.expand_more, size: 16, color: TeyzaDesign.forest),
            ])),
        ),
      )),
      Padding(
        padding: const EdgeInsets.only(top: 6),
        child: SizedBox(height: 36, child: ListView(scrollDirection: Axis.horizontal, children: [
          _filterChip('all', 'All', Icons.apps_rounded),
          for (final id in const ['spaza', 'retail', 'wholesale', 'home', 'services', 'logistics',
            'food', 'beauty', 'auto', 'professional', 'manufacturing', 'events'])
            _filterChip(id, id == 'home' ? 'Repairs' : id == 'services' ? 'Health' :
              id == 'logistics' ? 'Courier' : id == 'wholesale' ? 'Wholesale' :
              id == 'retail' ? 'Shops' : id == 'spaza' ? 'Spaza' :
              teyzaDiscoveryCategoryLabel(id), teyzaDiscoveryIcon(id)),
        ])),
      ),
    ]),
  );

  void _clearMapSelection() {
    _carouselCandidate = null;
    _carouselDragged = false;
    ++_carouselIntent;
    if (_selected == null) return;
    setState(() { _selected = null; _nativeFocus = null; });
  }

  Marker _marker(NearbyMapBusiness item, bool selected, {bool labelled = false, LatLng? at}) => item.lender
    ? Marker(point: at ?? item.point, width: labelled || selected ? 148 : 34, height: labelled || selected ? 62 : 34,
        child: GestureDetector(key: ValueKey('nearby-marker-' + item.id), onTap: () => _select(item),
          child: Column(children: [
            Container(width: selected ? 32 : 28, height: selected ? 32 : 28,
              decoration: BoxDecoration(color: lenderPinColor, borderRadius: BorderRadius.circular(8),
                border: Border.all(color: Colors.white, width: selected ? 2.5 : 1.5)),
              child: const Icon(Icons.key_rounded, color: Colors.white, size: 15)),
            if (labelled || selected) Text(item.name, maxLines: 1, overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
          ])))
    : item.price!=null&&!selected ? _priceMarker(item, at: at) : widget.premiumDiscovery ? Marker(
    point: at ?? item.point, width: labelled || selected ? 148 : 36,
    height: labelled || selected ? 62 : 36,
    child: Semantics(button: true,
      label: item.verified ? '${item.name}, Teyza verified' : item.name, selected: selected,
      child: GestureDetector(key: ValueKey('nearby-marker-' + item.id), onTap: () => _select(item),
        child: Stack(alignment: Alignment.topCenter, children: [
          AnimatedContainer(duration: _reduceMotion ? Duration.zero : const Duration(milliseconds: 180),
            width: selected ? 34 : 28, height: selected ? 34 : 28,
            decoration: BoxDecoration(shape: BoxShape.circle,
              color: _categoryColor(item.category),
              border: Border.all(color: Colors.white, width: selected ? 2.5 : 1.5),
              boxShadow: [BoxShadow(color: selected ? const Color(0x330A4D3C) : const Color(0x22000000), blurRadius: selected ? 8 : 4, offset: const Offset(0, 1))]),
            child: Icon(teyzaDiscoveryIcon(item.category), color: Colors.white, size: selected ? 16 : 14)),
          if (item.verified) Positioned(right: labelled || selected ? 54 : 0, top: 0,
            child: Container(key: ValueKey('nearby-verified-pin-' + item.id), width: 11, height: 11,
              decoration: BoxDecoration(color: _gold, shape: BoxShape.circle,
                border: Border.all(color: Colors.white, width: 1)),
              child: const Icon(Icons.check_rounded, size: 8, color: _forest))),
          if (labelled || selected) Positioned(left: 0, right: 0, bottom: 0,
            child: Center(child: Material(color: Colors.white.withValues(alpha: .96),
              borderRadius: BorderRadius.circular(7),
              child: Padding(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                child: Text(item.name, maxLines: 1,
                  textAlign: TextAlign.center, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 11, color: TeyzaDesign.ink,
                    fontWeight: FontWeight.w700)))))),
        ])))) : Marker(
    point: at ?? item.point, width: selected ? 50 : 36, height: selected ? 50 : 36,
    child: Semantics(button: true, label: item.name, selected: selected,
      child: GestureDetector(key: ValueKey('nearby-marker-' + item.id),
        onTap: () => _select(item),
        child: DecoratedBox(decoration: BoxDecoration(
          shape: BoxShape.circle, color: _categoryColor(item.category),
          border: Border.all(color: item.verified ? _gold : Colors.white, width: selected ? 4 : 2),
          boxShadow: const [BoxShadow(color: Color(0x40000000), blurRadius: 7)]),
          child: Icon(teyzaDiscoveryIcon(item.category), color: Colors.white,
            size: selected ? 26 : 19)))));

  void _onPan() {
    if (mounted && widget.locationConfirmed && !_mapMoved) setState(() => _mapMoved = true);
  }

  Widget _mapView(List<NearbyMapBusiness> items, NearbyMapBusiness? selected) => Stack(children: [
    if (widget.nativeMap)
      Positioned.fill(child: TeyzaNativeMap(
        closeUserView: widget.premiumDiscovery && _closeUserView,
        center: _center, origin: widget.origin, radius: _radius,
        confirmed: widget.locationConfirmed, originIsGps: widget.originIsGps, browsingArea:widget.browsingArea,
        cameraRevision: _cameraRevision, namedPins: widget.premiumDiscovery,
        topInset: _topInset, bottomInset: _bottomInset,
        businesses: [for (final item in items)
          TeyzaMapPoint(item.id, item.point, item.category, item.verified, name: item.name, price: item.price)],
        selected: selected?.id, focus: selected == null ? null : _nativeFocus,
        onClearSelection: widget.premiumDiscovery && !_shopping ? _clearMapSelection : null,
        onSelect: (id) {
          for (final item in items) {
            if (item.id == id) { _select(item); break; }
          }
        },
        onCenterChanged: (point) => _nativeCenter = point,
        onPan: _onPan,
      ))
    else Positioned.fill(child: FlutterMap(mapController: _map,
      options: MapOptions(initialCenter: _center, initialZoom: _zoom,
        minZoom: 3, maxZoom: 18, backgroundColor: const Color(0xFFE1EDE4),
        onTap: widget.premiumDiscovery && !_shopping ? (_, _) => _clearMapSelection() : null,
        onMapReady: () {
          _mapReady = true;
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted)return;
            final focus=_nativeFocus;
            if(_selected!=null&&focus!=null)_focusFallback(focus);else _fitRadius();
          });
        },
        onPositionChanged: (_, hasGesture) {
          if (hasGesture && !_mapMoved && mounted) setState(() => _mapMoved = true);
        }),
      children: [
        if (_tiles) TileLayer(urlTemplate: _tileTemplate,
          userAgentPackageName: 'com.asiyedriver.asiye', maxNativeZoom: 18)
        else OverlayImageLayer(overlayImages: [
          OverlayImage(
            bounds: LatLngBounds(
              const LatLng(-30.145127183376108, 30.673828125),
              const LatLng(-29.535229562948455, 31.376953125)),
            imageProvider: const AssetImage('assets/images/durban-radius-map.jpg'),
            filterQuality: FilterQuality.medium),
          OverlayImage(
            bounds: LatLngBounds(
              const LatLng(-29.850173125689896, 30.95947265625),
              const LatLng(-29.764377375163114, 31.058349609375)),
            imageProvider: const AssetImage('assets/images/avoca-neighbourhood-map.jpg'),
            filterQuality: FilterQuality.medium),
        ]),
        if (widget.locationConfirmed&&!(widget.premiumDiscovery&&_closeUserView)) CircleLayer(
          key: ValueKey('nearby-radius-circle-$_radius'),
          circles: [CircleMarker(point: _center,
          radius: _radius * 1000.0, useRadiusInMeter: true,
          color: const Color(0x26008063), borderColor: const Color(0xAA008063), borderStrokeWidth: 2)]),
        if (widget.locationConfirmed) MarkerLayer(markers: [Marker(point: widget.origin,
          width: 104, height: 88, child: Stack(
            key: const ValueKey('nearby-origin-marker'),
            alignment: Alignment.center, children: [
              // Keep the dot at the geographic coordinate, with a separate
              // constrained label below it rather than an overflowing Column.
              const Icon(Icons.my_location, color: Color(0xFF2868CC), size: 24),
              Positioned(left: 4, right: 4, top: 59, bottom: 0,
                child: Center(child: FittedBox(fit: BoxFit.scaleDown,
                  child: Material(color: Colors.white, borderRadius: BorderRadius.circular(8),
                    child: Padding(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      child: Text(widget.originIsGps ? 'You' : widget.browsingArea ? 'Search area' : 'Your area',
                        maxLines: 1, style: const TextStyle(fontSize: 11,
                          fontWeight: FontWeight.w800, color: Color(0xFF164C93))))))),
              ),
            ]))]),
        Builder(builder: (context) {
          final zoom = MapCamera.of(context).zoom;
          final nearestId = items.isEmpty ? null : items.first.id;
          final spread = spreadNearbyPinPoints(items, zoom, _center);
          return MarkerLayer(markers: [
            for (final item in items.where((item) => item.id != selected?.id))
              _marker(item, false, labelled: selected == null && item.id == nearestId, at: spread[item.id]),
            if (selected != null) _marker(selected, true, labelled: true, at: spread[selected.id]),
          ]);
        }),      ])),
    if (!widget.nativeMap) Positioned(top: _topInset + 8, left: 12, right: 64, child: Align(alignment: Alignment.topLeft,
      child: Material(color: Colors.white, borderRadius: BorderRadius.circular(13),
        child: Padding(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
          child: Text(_tiles ? _tileCredit : '© OpenStreetMap contributors',
            maxLines: 2, overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 10, color: Color(0xFF365D50))))))),
    if (selected != null && !widget.premiumDiscovery) Positioned(top: _topInset + 42, left: 12, right: 64,
      child: Align(alignment: Alignment.topCenter, child: Material(
        color: Colors.white, borderRadius: BorderRadius.circular(16), elevation: 2,
        child: Padding(padding: const EdgeInsets.all(9), child: Text(
          selected.name + ' · ' + _distance(selected),
          textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12)))))),
    if (_mapMoved) Positioned(top: _topInset + 8, left: 10, right: 64,
      child: Center(child: FilledButton.tonalIcon(
        key: const ValueKey('nearby-search-map-area'),
        onPressed: () {
          if (widget.nativeMap && _nativeCenter != null) _changeCenter(_nativeCenter!);
          else if (_mapReady) _changeCenter(_map.camera.center);
        },
        style:FilledButton.styleFrom(visualDensity:VisualDensity.compact,padding:const EdgeInsets.symmetric(horizontal:12,vertical:4)),icon: const Icon(Icons.search,size:16), label: const Text('Search this area',style:TextStyle(fontSize:12))))),
    Positioned(top: _topInset + 36, right: 12, child: Material(color: Colors.white,
      shape: const CircleBorder(), elevation: 2, child: IconButton(
        tooltip: 'Return to confirmed area', onPressed: () => _changeCenter(widget.origin,closeUser:widget.premiumDiscovery),
        icon: const Icon(Icons.my_location, color: _forest)))),
    Positioned(top: _topInset + 89, right: 12, child: Material(color: Colors.white,
      shape: const CircleBorder(), elevation: 2, child: IconButton(
        tooltip: 'Fit search radius', onPressed: () {
          _clearMapSelection();
          setState(() { _mapMoved = false; _closeUserView = false; });
          if (_sheet.isAttached) _sheet.jumpTo(_initialSheet);
          _fitRadius();
        }, icon: const Icon(Icons.zoom_out_map, color: _forest)))),
  ]);

  Widget _offerAction(NearbyMapBusiness item) => FilledButton.icon(
    key: ValueKey('nearby-offers-' + item.id),
    style: FilledButton.styleFrom(backgroundColor: _categoryColor(item.category),
      foregroundColor: Colors.white),
    onPressed: item.onShop ?? item.onOffers ?? item.onProfile,
    icon: Icon(nearbyProductBusiness(item.category) || item.onShop != null
      ? Icons.shopping_bag_outlined : Icons.event_available_outlined, size: 18),
    label: Text(item.communityItem?'View item':widget.premiumDiscovery ? (item.verified && item.onShop != null ? 'Shop now' : 'View business')
      : item.onShop != null ? 'Buy here' : item.offerLabel));

  Widget _unifiedCard(Object entry,{bool compact=false}){
    if(entry is VerifiedBusinessListing){
      final group=teyzaDiscoveryClassification(shopCategory:entry.category=='retail'?'variety':entry.category,
        businessType:entry.type,placeTypes:const [],name:entry.name).$1;
      return PublicDiscoveryCard(key:ValueKey('verified-card-'+entry.id),name:entry.name,
        description:entry.details.aboutBusiness.isNotEmpty?entry.details.aboutBusiness:teyzaDiscoveryCategoryLabel(group),location:verifiedPublicAddress(entry.address,[entry.area,entry.city]),
        verified:true,details:entry.details,compact:compact,businessCard:compact&&widget.premiumDiscovery,artwork:ExploreCategoryArt(category:group,light:true),
        onChat:ListingChat.forBusiness(context,entry.id,entry.name),
        onOpen:()=>openVerifiedBusinessProfile(context,entry));
    }
    final item=entry as NearbyMapBusiness;
    if(item.communityItem)return _communityCard(item);
    return PublicDiscoveryCard(key:ValueKey((compact?'explore-carousel-':'nearby-card-')+item.id),
      name:item.name,description:item.verified&&item.publicDetails.aboutBusiness.isNotEmpty?item.publicDetails.aboutBusiness:item.description,location:item.address.trim().isNotEmpty?item.address.trim()+' · '+_distance(item):_distance(item),verified:item.verified,selected:item.id==_selected,hours:item.hoursLabel,
      details:item.publicDetails,rating:item.rating,ratingCount:item.ratingCount,compact:compact,businessCard:compact&&widget.premiumDiscovery,
      artwork:item.publicDetails.logoUrl.isEmpty?_businessImage(item):ExploreCategoryArt(category:item.category,light:true),shopEnabled:item.verified&&item.onShop!=null,
      onChat:(item.verified&&item.id.startsWith('directory-')?ListingChat.forBusiness(context,item.id.substring('directory-'.length),item.name):null)??item.onChat,
      onOpen:(){_select(item);(item.onShop??item.onOpenDetails??item.onProfile)();},
      onFavorite:()=>unawaited(_toggleFavorite(item.id)),favorite:_favorites.contains(item.id));
  }
  Widget _communityCard(NearbyMapBusiness item)=>Card(child:ListTile(
    leading:SizedBox(width:64,height:64,child:PublicItemPicture(item.id.substring('community-'.length),0,key:ValueKey(item.id))),
    title:Text(item.name,maxLines:1,overflow:TextOverflow.ellipsis),
    subtitle:Text(item.description+' · '+(item.price??''),maxLines:2,overflow:TextOverflow.ellipsis),
    trailing:const Icon(Icons.chevron_right),onTap:(){_select(item);item.onProfile();}));
  Widget _card(NearbyMapBusiness item) => item.communityItem?_communityCard(item):Card(
    elevation: 0, margin: const EdgeInsets.fromLTRB(12, 0, 12, 9), color: Colors.white,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18),
      side: BorderSide(color: item.id == _selected ? _forest : const Color(0xFFE1EAE4),
        width: item.id == _selected ? 1.7 : 1)),
    clipBehavior: Clip.antiAlias,
    child: Padding(padding: const EdgeInsets.all(11), child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        InkWell(key: ValueKey('nearby-card-' + item.id), onTap: () {
          _select(item);
          item.onOpenDetails?.call();
        },
          borderRadius: BorderRadius.circular(12), child: Row(
            crossAxisAlignment: CrossAxisAlignment.start, children: [
              ClipRRect(borderRadius: BorderRadius.circular(13),
                child: SizedBox(width: 83, height: 86, child: _businessImage(item))),
              const SizedBox(width: 11),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (item.verified) const Text('✓ Teyza Verified',
                  style: TextStyle(fontSize: 11, color: _forest, fontWeight: FontWeight.w800)),
                Text(item.name, maxLines: 2, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: Color(0xFF142720))),
                Text(item.description, maxLines: 2, overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: _categoryColor(item.category),
                    fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                Wrap(spacing: 8, runSpacing: 3, children: [
                  Text(_distance(item), style: const TextStyle(fontWeight: FontWeight.w700,
                    color: _forest, fontSize: 12)),
                  if (item.hoursLabel.isNotEmpty) Text(item.hoursLabel,
                    style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700,
                      color: item.hoursLabel.startsWith('Open now')
                        ? const Color(0xFF14743A) : item.hoursLabel.startsWith('Closed')
                        ? const Color(0xFFAD392E) : const Color(0xFF695D54))),
                  if (item.rating != null && item.rating!.isFinite &&
                      item.rating! >= 0 && item.rating! <= 5 && item.ratingCount > 0)
                    Text('★ ' + item.rating!.toStringAsFixed(1) + ' (' + item.ratingCount.toString() + ')',
                      style: const TextStyle(fontSize: 11, color: Color(0xFF98661E)))
                  else if(!item.verified)const Text('Discover nearby',style:TextStyle(fontSize:11,color:_forest)),
                ]),
                if (item.tradingHours.isNotEmpty && item.tradingHours != item.hoursLabel)
                  Text(item.tradingHours,
                    style: const TextStyle(fontSize: 11, color: Color(0xFF53675D))),
              ])),
              const Icon(Icons.chevron_right_rounded, color: _forest, size: 20),
            ])),
        const SizedBox(height: 6),
        Wrap(spacing: 7, runSpacing: 4, alignment: WrapAlignment.end,
          crossAxisAlignment: WrapCrossAlignment.center, children: [
          IconButton(tooltip: _favorites.contains(item.id) ? 'Remove from favorites' : 'Save to favorites',
            key: ValueKey('nearby-favorite-' + item.id),
            onPressed: () => unawaited(_toggleFavorite(item.id)),
            icon: Icon(_favorites.contains(item.id) ? Icons.favorite : Icons.favorite_border, color: _forest)),
          if (item.onChat != null) OutlinedButton.icon(
            key: ValueKey('nearby-card-chat-' + item.id), onPressed: item.onChat,
            icon: const Icon(Icons.chat_bubble_outline, size: 17), label: const Text('Talk to us')),
          _offerAction(item),
        ]),
      ])));

  Widget _details(NearbyMapBusiness item) => Container(
    key: ValueKey('nearby-details-' + item.id),
    margin: const EdgeInsets.fromLTRB(0, 0, 0, 10),
    decoration: BoxDecoration(color: const Color(0xFFE9F5ED), borderRadius: BorderRadius.circular(18)),
    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(padding: const EdgeInsets.fromLTRB(14, 3, 7, 0), child: Row(children: [
        const Icon(Icons.location_on_outlined, color: _forest, size: 18),
        const SizedBox(width: 5),
        Expanded(child: Text(item.communityItem?'Selected item':'Selected business', style: const TextStyle(
          color: _forest, fontSize: 13, fontWeight: FontWeight.w800))),
        IconButton(tooltip: 'Close business details', onPressed: () => setState(() {
          _selected = null; _nativeFocus = null;
        }), icon: const Icon(Icons.close, size: 20)),
      ])),
      _card(item),
      Padding(padding: const EdgeInsets.fromLTRB(15, 0, 15, 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (item.address.trim().isNotEmpty) Text(item.address, style: const TextStyle(fontSize: 12)),
          Wrap(spacing: 7, runSpacing: 4, children: [
            if(!item.communityItem)OutlinedButton.icon(key: const ValueKey('nearby-directions'), onPressed: item.onDirections,
              icon: const Icon(Icons.directions_outlined, size: 18), label: const Text('Directions')),
            TextButton(onPressed: item.onOpenDetails ?? item.onProfile, child: Text(item.communityItem?'Item details':'Business details')),
          ]),
        ])),
    ]));

  Widget _header151()=>Column(mainAxisSize:MainAxisSize.min,children:[
    widget.headerBuilder?.call(()=>_startShopping(_pricing?'':'Prices'),_pricing)??widget.premiumHeader??const SizedBox.shrink(),
    ColoredBox(color:Colors.white,child:Padding(padding:const EdgeInsets.fromLTRB(12,5,12,8),child:Material(
      key:const ValueKey('home-search-white-v2'),color:Colors.white,elevation:2,shadowColor:const Color(0x1A142F29),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(19),side:const BorderSide(color:Color(0xFFE5EBE8))),clipBehavior:Clip.antiAlias,child:Row(children:[
        if(_pricing)Expanded(child:_priceSearch())else Expanded(child:TextField(
          key:const ValueKey('nearby-business-search'),controller:_searchController,
          onChanged:(s){if(_shopping)_closeShopping();_changeFilter(_category,s);},
          textInputAction:TextInputAction.search,
          onSubmitted:widget.onVerifiedListings==null?null:(s){if(s.trim().length>=2)widget.onVerifiedListings!(s.trim());},
          decoration:InputDecoration(hintText:widget.onCommunityItem==null?'Search shops & services':'Search shops, products & services',prefixIcon:const Icon(Icons.search_rounded,color:_forest),
            filled:false,isDense:true,border:InputBorder.none,contentPadding:const EdgeInsets.symmetric(vertical:10)))),
        PopupMenuButton<String>(key:const ValueKey('marketplace-quick-actions'),tooltip:'Search and quick actions',
          icon:Container(padding:const EdgeInsets.all(8),decoration:BoxDecoration(color:const Color(0xFFE0F5E9),borderRadius:BorderRadius.circular(14)),child:const Icon(Icons.tune_rounded,color:_forest)),
          onSelected:(a){
            if(a=='shop'){_navigate(1);return;}
            if(a=='refresh'){unawaited(_refreshAll());return;}
            if(a=='sort'){setState((){_verifiedFirst=!_verifiedFirst;_selected=null;_nativeFocus=null;});_resetCarousel();return;}
            if(a=='register'){widget.onRegister?.call();return;}
            if(a=='location'){widget.onChooseLocation();return;}
            _startShopping(a);
          },itemBuilder:(_)=>[
            const PopupMenuItem(value:'shop',child:Text('Search products')),
            const PopupMenuItem(value:'location',child:Text('Use another location')),
            const PopupMenuItem(value:'refresh',child:Text('Refresh nearby')),
            PopupMenuItem(value:'sort',child:Text(_verifiedFirst?'Sort by nearest':'Sort verified first')),
            if(widget.shopping!=null)...[
             const PopupMenuItem(value:'Prices',child:Text('Price check')),
             for(final action in _actions)PopupMenuItem(value:action.$1,child:Text(action.$2)),
            ],
            if(widget.onRegister!=null)const PopupMenuItem(value:'register',child:Text('Register a business')),
          ]),
      ])))),
  ]);
  Widget _radius151()=>ColoredBox(color:Colors.white,child:Padding(padding:const EdgeInsets.fromLTRB(10,7,10,8),child:SizedBox(height:38,child:ListView(
    scrollDirection:Axis.horizontal,children:[
     for(final r in nearbyMapRadii)Padding(padding:const EdgeInsets.only(right:7),child:ChoiceChip(
       key:ValueKey('nearby-radius-$r'),label:Text('$r km',style:TextStyle(fontFamily:'PT Sans',fontSize:12,fontWeight:FontWeight.w700,color:_radius==r?Colors.white:_forest)),
       showCheckmark:false,selected:_radius==r,selectedColor:_forest,backgroundColor:Colors.white,
       side:BorderSide(color:_radius==r?const Color(0xFF79C1A4):TeyzaDesign.border,width:_radius==r?1.5:1),
       shape:const StadiumBorder(),visualDensity:VisualDensity.compact,materialTapTargetSize:MaterialTapTargetSize.shrinkWrap,onSelected:(_)=>_changeRadius(r))),
    ]))));
  Widget _compactRow151(_DiscoveryCarouselEntry row){
    if(row.ad!=null){
      final ad=row.ad!;
      final title=(ad['title']??ad['name']??'Local promotion').toString();
      return Padding(padding:const EdgeInsets.symmetric(horizontal:7,vertical:3),child:Card(
        color:const Color(0xFFEEDDB6),child:ListTile(title:Text(title,maxLines:2,overflow:TextOverflow.ellipsis),
         subtitle:const Text('Sponsored'),leading:const Icon(Icons.local_offer_outlined,color:_forest),
         onTap:validVpsAd(ad,DateTime.now())&&ad['destinationType']!='advertisement'?()=>unawaited(_openSponsoredBusiness(ad)):null)));
    }
    final entry=row.business!;
    final mapped=entry is NearbyMapBusiness?entry:null;
    if(mapped?.lender==true){
      final lenderItems=_lenderRows.where((row)=>row['kind']=='lend'&&(row['lenderId']==mapped!.id.substring(7)||row['id']==mapped.id.substring(7))).toList();
      final featured=lenderItems.isEmpty?null:lenderItems.first;
      final photo=lenderPreviewPhoto(featured==null?mapped!.description:'${featured['title']}');
      return Padding(padding:const EdgeInsets.symmetric(horizontal:7,vertical:3),child:Material(
        color:Colors.white,elevation:2,shadowColor:const Color(0x18142F29),borderRadius:BorderRadius.circular(22),clipBehavior:Clip.antiAlias,
        child:InkWell(key:ValueKey('marketplace-compact-${mapped!.id}'),onTap:()=>_select(mapped),child:Row(children:[
          SizedBox(width:96,height:double.infinity,child:Padding(padding:const EdgeInsets.all(9),child:ClipRRect(borderRadius:BorderRadius.circular(15),
            child:Image.asset(photo,fit:BoxFit.cover)))),
          Expanded(child:Padding(padding:const EdgeInsets.fromLTRB(1,5,7,5),child:Column(mainAxisAlignment:MainAxisAlignment.center,crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text(mapped.name,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800,color:TeyzaDesign.ink)),
            Text('${lenderDistanceLabel(_center, mapped.point)} · Lender nearby',maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:12,color:TeyzaDesign.muted)),
            Align(alignment:Alignment.centerLeft,child:FilledButton(onPressed:()=>_select(mapped),style:FilledButton.styleFrom(backgroundColor:lenderPinColor,shape:const StadiumBorder(),visualDensity:VisualDensity.compact,padding:const EdgeInsets.symmetric(horizontal:12)),child:const Text('View'))),
          ]))),
        ]))));
    }
    if(mapped?.communityItem==true)return _communityCard(mapped!);
    final address=entry is VerifiedBusinessListing?entry:null;
    final name=mapped?.name??address!.name;
    final verified=mapped?.verified??true;
    final details=mapped?.publicDetails??address!.details;
    final group=mapped?.category??teyzaDiscoveryClassification(shopCategory:address!.category=='retail'?'variety':address.category,
      businessType:address.type,placeTypes:const [],name:address.name).$1;
    final distance=mapped==null?'Address-based listing':_distance(mapped);
    final chat=mapped==null?ListingChat.forBusiness(context,address!.id,address.name):
      (mapped.verified&&mapped.id.startsWith('directory-')?ListingChat.forBusiness(context,mapped.id.substring('directory-'.length),mapped.name):mapped.onChat);
    void open(){if(mapped==null){openVerifiedBusinessProfile(context,address!);return;}_select(mapped);(mapped.onShop??mapped.onOpenDetails??mapped.onProfile)();}
    return Padding(padding:const EdgeInsets.symmetric(horizontal:7,vertical:3),child:Material(
     color:Colors.white,elevation:2,shadowColor:const Color(0x18142F29),borderRadius:BorderRadius.circular(22),clipBehavior:Clip.antiAlias,
     child:InkWell(key:ValueKey('marketplace-compact-${mapped?.id??address!.id}'),onTap:open,child:Row(children:[
      SizedBox(width:96,height:double.infinity,child:Padding(padding:const EdgeInsets.all(9),child:ClipRRect(borderRadius:BorderRadius.circular(15),
       child:PublicBusinessArtwork(details:details,verified:verified,fallback:mapped==null?ColoredBox(color:const Color(0xFFE2F3E9),child:Center(child:Icon(teyzaDiscoveryIcon(group),size:37,color:TeyzaDesign.leaf))):_businessImage(mapped,minimal:true))))),
      Expanded(child:Padding(padding:const EdgeInsets.fromLTRB(1,5,7,5),child:Column(mainAxisAlignment:MainAxisAlignment.center,crossAxisAlignment:CrossAxisAlignment.start,children:[
       Row(children:[Expanded(child:Text(name,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800,color:TeyzaDesign.ink))),
        if(verified)const PremiumVerifiedBadge(compact:true)]),
       Row(children:[
        Flexible(child:Text(distance,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:12,color:TeyzaDesign.muted))),
        const SizedBox(width:6),
        Flexible(child:_categoryBadge(group)),
       ]),
       if(mapped!=null&&mapped.tradingHours.isNotEmpty)Text(mapped.tradingHours,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11,color:_forest)),
       Flexible(child:Row(children:[
        IconButton(tooltip:'Chat',visualDensity:VisualDensity.compact,onPressed:businessChatAction(context,verified:verified,onChat:chat),
          style:IconButton.styleFrom(backgroundColor:const Color(0xFFF2F7F4)),icon:const Icon(Icons.chat_bubble_outline,color:_forest,size:19)),
        IconButton(tooltip:'Call',visualDensity:VisualDensity.compact,onPressed:businessCallAction(context,verified:verified,phone:details.phone),
          style:IconButton.styleFrom(backgroundColor:const Color(0xFFF2F7F4)),icon:const Icon(Icons.call_outlined,color:_forest,size:19)),
        Expanded(child:FilledButton(onPressed:open,style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.leaf,shape:const StadiumBorder(),visualDensity:VisualDensity.compact,padding:const EdgeInsets.symmetric(horizontal:4)),child:Text(mapped?.onShop!=null?'Shop':'View',maxLines:1,overflow:TextOverflow.ellipsis))),
       ])),
      ]))),
     ]))));
  }
  Widget _compactResults151(List<_DiscoveryCarouselEntry> rows)=>Material(
    key:const ValueKey('nearby-results-sheet'),color:Colors.white,child:LayoutBuilder(builder:(context,limits){
     if(limits.maxHeight<50)return const SizedBox.shrink();
     return ClipRect(child:Column(children:[
      SizedBox(height:28,child:_premiumHandle()),
      Expanded(child:rows.isNotEmpty&&widget.locationConfirmed
        ? FittedBox(fit:BoxFit.scaleDown,alignment:Alignment.topCenter,child:SizedBox(width:limits.maxWidth,height:_carouselHeight,child:_carousel(rows)))
        : Align(alignment:Alignment.bottomCenter,child:Card(color:TeyzaDesign.shopLemon,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20)),margin:const EdgeInsets.symmetric(horizontal:12,vertical:3),child:ListTile(
           title:Text(!widget.locationConfirmed?'Choose your location':_waitingForFirstRows?'Finding nearby businesses…':_approvedFailed?'Verified shops could not refresh':'No matches within $_radius km',maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontWeight:FontWeight.w700)),
           leading:const Icon(Icons.location_on_outlined,color:_forest),
           trailing:!widget.locationConfirmed?TextButton(onPressed:widget.onChooseLocation,child:const Text('Choose')):
            _waitingForFirstRows?null:_approvedFailed?TextButton(onPressed:()=>unawaited(_refreshAll()),child:const Text('Retry')):nextNearbyRadius(_radius)!=null?TextButton(onPressed:()=>_changeRadius(_emptyExpansionRadius),child:const Text('Expand')):
             TextButton(onPressed:()=>_navigate(1),child:const Text('Shop')),
        )))),
     ]));
    }));

  Widget _floatingControls() => Column(mainAxisSize: MainAxisSize.min, children: [
    if(_market151&&!_nearYouMap) _header151()
    else if(widget.premiumDiscovery && (widget.headerBuilder!=null||widget.premiumHeader!=null))
      Padding(padding:const EdgeInsets.fromLTRB(8,4,8,0),
        child:widget.headerBuilder?.call(()=>_startShopping(_pricing?'':'Prices'),_pricing)??widget.premiumHeader!),
    if (!widget.premiumDiscovery) Padding(padding: const EdgeInsets.fromLTRB(14, 7, 10, 5),
      child: Row(children: [
        Material(color: Colors.white.withValues(alpha: .96), borderRadius: BorderRadius.circular(18),
          elevation: 1, child: const Padding(padding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            child: TeyzaWordmark(width: 98))),
        const Spacer(),
        if (widget.onNotifications != null) Material(color: Colors.white, elevation: 1,
          shape: const CircleBorder(), child: IconButton(
            tooltip: 'Notifications', onPressed: widget.onNotifications,
            icon: const Icon(Icons.notifications_none_rounded, color: _forest))),
        const SizedBox(width: 8),
        if (widget.onAccount != null) Material(color: Colors.white, elevation: 1,
          shape: const CircleBorder(), child: IconButton(
            tooltip: 'Account', onPressed: widget.onAccount,
            icon: const Icon(Icons.person_outline_rounded, color: _forest))),
      ])),
    if (_market151) _radius151(),
    if (_market151 && !_shopping) _businessNearbyBar()
    else if (widget.premiumDiscovery) Padding(padding:const EdgeInsets.fromLTRB(12,9,12,5),
      child:Container(height:52,decoration:BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(28),
        border:Border.all(color:TeyzaDesign.border),
        boxShadow:const [BoxShadow(color:Color(0x090A4D3C),blurRadius:3,offset:Offset(0,1)),BoxShadow(color:Color(0x100A4D3C),blurRadius:18,offset:Offset(0,6))]),
        child:Row(children:[
          if(_pricing)Expanded(child:_priceSearch()) else
          Expanded(child:TextField(key:const ValueKey('nearby-business-search'),controller:_searchController,
            onChanged:(s){if(_shopping)_closeShopping();_changeFilter(_category,s);},textInputAction:TextInputAction.search,
            onSubmitted:widget.onVerifiedListings==null?null:(s){if(s.trim().length>=2)widget.onVerifiedListings!(s.trim());},
            decoration:const InputDecoration(hintText:'Find shops & services',prefixIcon:Icon(Icons.search_rounded,color:_forest),filled:false,isDense:true,border:InputBorder.none,contentPadding:EdgeInsets.symmetric(vertical:12)))),
          Container(width:82,margin:const EdgeInsets.all(4),padding:const EdgeInsets.symmetric(horizontal:8),
            decoration:BoxDecoration(color:TeyzaDesign.softMint,borderRadius:BorderRadius.circular(14)),
            child:DropdownButton<int>(icon:const Icon(Icons.expand_more,color:_forest),
            key:const ValueKey('nearby-radius'),value:_radius,isExpanded:true,underline:const SizedBox.shrink(),
            items:nearbyMapRadii.map((r)=>DropdownMenuItem(value:r,child:Text('$r km',maxLines:1,style:const TextStyle(color:_forest,fontWeight:FontWeight.w700,fontSize:14)))).toList(),onChanged:_changeRadius)),
        ]))) else Padding(padding: const EdgeInsets.fromLTRB(12, 2, 12, 5),
      child: Material(color: Colors.white, borderRadius: BorderRadius.circular(30),
        elevation: 2, child: TextField(
          key: const ValueKey('nearby-business-search'), controller: _searchController,
          onChanged: (s) => _changeFilter(_category, s),
          decoration: const InputDecoration(hintText: 'Find stores, shops, services',
            prefixIcon: Icon(Icons.search_rounded, color: _forest),
            filled: false, isDense: true, border: InputBorder.none,
            contentPadding: EdgeInsets.symmetric(vertical: 14))))),
    if (!widget.premiumDiscovery) Padding(padding: const EdgeInsets.fromLTRB(12, 2, 12, 3), child: Row(children: [
      Expanded(child: Material(color: Colors.white, elevation: 1, borderRadius: BorderRadius.circular(25),
        child: InkWell(key: const ValueKey('nearby-choose-location'), onTap: widget.onChooseLocation,
          borderRadius: BorderRadius.circular(25),
          child: Padding(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
            child: Row(children: [
              const Icon(Icons.location_on_outlined, color: _forest, size: 19),
              const SizedBox(width: 4),
              Expanded(child: Text(!widget.locationConfirmed ? 'Choose location' :
                _center == widget.origin ? widget.locationLabel : 'Browsing map area',
                maxLines: 1, overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13))),
              const Icon(Icons.expand_more, size: 18, color: _forest),
            ]))))),
      const SizedBox(width: 7),
      Material(color: Colors.white, elevation: 1, borderRadius: BorderRadius.circular(25),
        child: Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: DropdownButton<int>(
          key: const ValueKey('nearby-radius'), value: _radius, isDense: true,
          underline: const SizedBox.shrink(),
          items: nearbyMapRadii.map((r) => DropdownMenuItem(value: r,
            child: Padding(padding: const EdgeInsets.symmetric(vertical: 9),
              child: Text('$r km', style: const TextStyle(fontWeight: FontWeight.w700))))).toList(),
          onChanged: _changeRadius))),
    ])),
    if(!_market151||_shopping)SizedBox(height: 42, child: ListView(scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 12), children: [
        if(widget.shopping!=null)..._shoppingActions(),
        _filterChip('all', widget.browsingArea?'All shops':'Nearby', Icons.near_me_outlined),
        _filterChip('favorites', 'Favorites', Icons.favorite_border),
        for (final id in ['spaza', 'food', 'beauty', 'services', 'retail', 'wholesale',
          'manufacturing', 'home', 'auto', 'professional', 'logistics', 'events'])
          _filterChip(id, id == 'spaza' ? 'Spaza' : id == 'food' ? 'Food' :
            id == 'beauty' ? 'Beauty' : id == 'services' ? 'Services' :
            id == 'retail' ? 'Shops' : id == 'wholesale' ? 'Wholesale' :
            teyzaDiscoveryCategoryLabel(id), teyzaDiscoveryIcon(id)),
      ])),
  ]);

  Widget _filterChip(String id, String label, IconData icon) {
    final active = !_shopping&&(id == 'favorites' ? _favoritesOnly : _category == id && !_favoritesOnly);
    final accent = id == 'all' ? _forest : id == 'favorites'
      ? const Color(0xFFB13266) : _categoryColor(id);
    return Padding(padding: const EdgeInsets.only(right: 7),
      child: ChoiceChip(key: ValueKey('nearby-filter-' + id),
        label: Text(label, style: TextStyle(fontFamily:'PT Sans',color: active ? Colors.white : accent,
          fontWeight: FontWeight.w700, fontSize: 12)),
        avatar: Icon(icon, size: 16, color: active ? Colors.white : accent),
        selected: active, selectedColor: accent, backgroundColor: Colors.white,
        showCheckmark: false, side: BorderSide(color: active ? accent : TeyzaDesign.border), elevation: active ? 1 : 0,
        shape: const StadiumBorder(),
        onSelected: (_) {
          if(_shopping)_closeShopping();
          _changeFilter(id == 'favorites' ? 'all' : id, _query,
          favorites: id == 'favorites' && !_favoritesOnly);
        }));
  }

  int? get _emptyExpansionRadius => widget.premiumDiscovery && _radius < 10 ? 10 : nextNearbyRadius(_radius);
  void _openNationwide() {
    if(_market151){_navigate(1);return;}
    // This opens the existing business directory. It does not imply that a
    // nearby seller offers nationwide fulfilment or stock.
    widget.onVerifiedListings?.call(_query.trim());
  }
  Widget _emptyResults() {
    final next = _emptyExpansionRadius;
    final hasFilters = _category != 'all' || _query.isNotEmpty || _favoritesOnly;
    if (widget.premiumDiscovery) {
      return Padding(padding: const EdgeInsets.fromLTRB(22, 0, 22, 12),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Center(child: PremiumEmptyIllustration(size: 64)),
          const SizedBox(height: 6),
          Text(_failed.isNotEmpty ? 'Let’s try that search again' : _favoritesOnly
            ? 'No saved places nearby' : 'No matches within $_radius km',
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 20, height: 1.15, color: TeyzaDesign.ink, fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text(_failed.isNotEmpty ? 'Some businesses could not load. Refresh or widen your search.'
            : 'Discover more shops and services with a wider search.',
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 13, height: 1.25, color: TeyzaDesign.muted)),
          const SizedBox(height: 12),
          if (next != null) FilledButton.icon(
            key: const ValueKey('nearby-increase-radius'),
            onPressed: () => _changeRadius(next),
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48),
              backgroundColor: TeyzaDesign.forest,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
            icon: const Icon(Icons.zoom_out_map_rounded, size: 18),
            label: Text('Expand to $next km'))
          else if (hasFilters) OutlinedButton(
            key: const ValueKey('nearby-clear-filters'),
            onPressed: () { _searchController.clear(); _changeFilter('all', '', favorites: false); },
            child: const Text('Clear filters'))
          else FilledButton(onPressed: () => unawaited(_refreshAll()), child: const Text('Search again')),
          if (widget.onVerifiedListings != null) TextButton(
            key: const ValueKey('nearby-shop-nationwide'), onPressed: _openNationwide,
            child: const Text('Shop nationwide', style: TextStyle(decoration: TextDecoration.underline))),
        ]));
    }
    return Padding(padding: const EdgeInsets.fromLTRB(14, 2, 14, 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(_failed.isNotEmpty ? 'Search incomplete. Some businesses may not be displayed.'
          : _favoritesOnly ? 'No saved businesses within this radius.'
          : 'No matching businesses within this radius.',
          style: const TextStyle(fontSize: 12, color: TeyzaDesign.muted)),
        const SizedBox(height: 7),
        if (next != null) FilledButton.icon(
          key: const ValueKey('nearby-increase-radius'),
          onPressed: () => _changeRadius(next),
          icon: const Icon(Icons.zoom_out_map, size: 17),
          label: Text('Increase radius to $next km'))
        else ...[
          const Text('Maximum search radius: 20 km.', style: TextStyle(fontSize: 11)),
          if (hasFilters) OutlinedButton(
            key: const ValueKey('nearby-clear-filters'),
            onPressed: () { _searchController.clear(); _changeFilter('all', '', favorites: false); },
            child: const Text('Clear filters'))
          else TextButton(onPressed: () => unawaited(_refreshAll()), child: const Text('Search again')),
        ],
      ]));
  }

  Widget _resultsHeader(int count) => Padding(
    padding: const EdgeInsets.fromLTRB(14, 0, 8, 2),
    child: LayoutBuilder(builder: (context, constraints) {
      final compact = constraints.maxWidth < 340 ||
        MediaQuery.textScalerOf(context).scale(17) > 21;
      final heading = Text(widget.browsingArea?'In '+widget.locationLabel:widget.premiumDiscovery?'Nearby':'$count businesses near you',
        key:const ValueKey('nearby-results-title'),
        maxLines: compact ? 3 : 2, overflow: TextOverflow.ellipsis,
        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900,
          color: Color(0xFF142720)));
      // Constrain the dropdown itself, including the width of its longest
      // alternative; the menu can be wider than the closed control.
      final sort = DropdownButton<bool>(
        key: const ValueKey('nearby-sort'), value: _verifiedFirst,
        isDense: true, isExpanded: true, underline: const SizedBox.shrink(),
        menuWidth: math.max(176.0, math.min(300.0, constraints.maxWidth)),
        selectedItemBuilder: (_) => const [
          Align(alignment: Alignment.centerLeft,
            child: Text('Nearest', maxLines: 1, overflow: TextOverflow.ellipsis)),
          Align(alignment: Alignment.centerLeft,
            child: Text('Verified first', maxLines: 1, overflow: TextOverflow.ellipsis)),
        ],
        items: const [
          DropdownMenuItem(value: false, child: Text('Nearest')),
          DropdownMenuItem(value: true, child: Text('Verified first')),
        ],
        onChanged: (v) { if (v != null) {setState(() {_verifiedFirst=v;_selected=null;_nativeFocus=null;});_resetCarousel();} });
      final refresh = IconButton(tooltip: 'Refresh nearby',
        visualDensity: VisualDensity.compact,
        onPressed: _busy ? null : () => unawaited(_refreshAll()),
        icon: const Icon(Icons.refresh, color: _forest, size: 19));
      if (compact) {
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          heading,
          Row(children: [Expanded(child: sort), refresh]),
        ]);
      }
      return Row(children: [
        Expanded(child: heading), const SizedBox(width: 8),
        SizedBox(width: 128, child: sort), refresh,
      ]);
    }));

  Future<void> _openSponsoredBusiness(Map<String,dynamic> ad) async {
    final id=ad['shopId'];if(id is! String||!validVpsAd(ad,DateTime.now()))return;
    final exact=widget.compose(_directory).where((x)=>x.verified&&(x.id=='directory-'+id||x.id=='teyza-'+id));
    if(exact.isNotEmpty){final row=exact.first;_select(row);(row.onShop??row.onOpenDetails??row.onProfile)();return;}
    if(widget.onSponsoredBusiness!=null){await widget.onSponsoredBusiness!(ad);return;}
    final search=widget.verifiedSearch;if(search==null)return;
    try{final rows=await search(id);if(!mounted)return;final matches=rows.where((x)=>x.id==id);if(matches.isNotEmpty){openVerifiedBusinessProfile(context,matches.first);return;}}catch(_){}
    if(mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Business unavailable. Refresh advertisements and try again.')));
  }

  List<_DiscoveryCarouselEntry> _discoveryRows(List<Object> items) {
    final ordered=<_DiscoveryCarouselEntry>[];
    final homeBrowse=widget.locationConfirmed&&_center==widget.origin&&!_favoritesOnly&&_query.trim().isEmpty;
    final ads=homeBrowse&&_category=='all'?eligibleDiscoveryAds(_localAds,DateTime.now()):<Map<String,dynamic>>[];
    var nextAd=0;
    for(var i=0;i<items.length;i++){
      ordered.add(_DiscoveryCarouselEntry(business:items[i]));
      if((i+1)%3==0&&nextAd<ads.length)ordered.add(_DiscoveryCarouselEntry(ad:ads[nextAd++]));
    }
    while(nextAd<ads.length)ordered.add(_DiscoveryCarouselEntry(ad:ads[nextAd++]));
    return ordered;
  }

  Widget _discoveryRow(_DiscoveryCarouselEntry row) {
    if(_market151)return _compactRow151(row);
    if(row.ad!=null)return Padding(padding:const EdgeInsets.symmetric(horizontal:10,vertical:3),
      child:LocalSponsoredCard(ad:row.ad!,onOpenBusiness:validVpsAd(row.ad!,DateTime.now())&&row.ad!['destinationType']!='advertisement'?()=>unawaited(_openSponsoredBusiness(row.ad!)):null));
    return _unifiedCard(row.business!,compact:true);
  }

  Widget _carousel(List<_DiscoveryCarouselEntry> ordered){
    if(ordered.isEmpty)return const SizedBox.shrink();
    return LayoutBuilder(builder:(context,size){
      final width=math.min(size.maxWidth-16,340.0).clamp(1.0,340.0).toDouble();
      // Symmetric end padding makes first and last card centers reachable.
      final side=math.max(0.0,(size.maxWidth-width)/2);
      _carouselIds=[for(final row in ordered)row.business is NearbyMapBusiness?(row.business as NearbyMapBusiness).id:null];
      _carouselWidth=width;
      return SizedBox(height:_carouselHeight,child:NotificationListener<ScrollNotification>(
        onNotification:(n){
          if(n.metrics.axis!=Axis.horizontal||n.depth!=0||_carouselIds.isEmpty)return false;
          if((n is ScrollStartNotification&&n.dragDetails!=null)||
             (n is ScrollUpdateNotification&&n.dragDetails!=null&&!_carouselDragged)){
            _carouselDragged=true;_carouselCandidate=null;
            ++_carouselIntent;
          }
          if(!_carouselDragged)return false;
          if(n is! ScrollUpdateNotification&&n is! ScrollEndNotification)return false;
          if(n is ScrollEndNotification)_carouselDragged=false;
          final index=(n.metrics.pixels/width).round().clamp(0,_carouselIds.length-1).toInt();
          final id=_carouselIds[index];
          // Track the centered card continuously, not just at gesture end.
          // A sponsor or address-only card has no pin of its own.
          if (id == _carouselCandidate && id == _selected && !_mapMoved) return false;
          _carouselCandidate=id;
          final intent=++_carouselIntent;
          WidgetsBinding.instance.addPostFrameCallback((_){
            if(!mounted||intent!=_carouselIntent||_shopping)return;
            if (id == null) {
              if (_selected != null) setState(() { _selected = null; _nativeFocus = null; });
              return;
            }
            for(final item in _results){
              if(item.id==id){if(id!=_selected||_mapMoved)_select(item,fromCarousel:true);break;}
            }
          });
          WidgetsBinding.instance.ensureVisualUpdate();
          return false;
        },
        child:ListView.builder(controller:_carouselScroll,key:const ValueKey('explore-business-carousel'),
          scrollDirection:Axis.horizontal,padding:EdgeInsets.symmetric(horizontal:side),itemCount:ordered.length,
          itemBuilder:(_,i)=>SizedBox(width:width,child:Align(alignment:Alignment.topCenter,child:SizedBox(height:_carouselHeight,child:_discoveryRow(ordered[i])))))));
    });
  }

  Widget _premiumResults(List<Object> combined,List<_DiscoveryCarouselEntry> discoveryRows,int addressCount){
    if(_market151)return _compactResults151(discoveryRows);
    final loading=_waitingForFirstRows;
    final range=addressCount==0?'Within $_radius km · straight-line distance':'Mapped within $_radius km · $addressCount address-based listings';
    final hasCards=discoveryRows.isNotEmpty;
    return DecoratedBox(decoration: const BoxDecoration(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      boxShadow: [BoxShadow(color: Color(0x0C0A4D3C), blurRadius: 6, offset: Offset(0, -2)),
        BoxShadow(color: Color(0x140A4D3C), blurRadius: 28, offset: Offset(0, -8))]),
      child: Material(key:const ValueKey('nearby-results-sheet'),color:TeyzaDesign.ivory,
       shape:const RoundedRectangleBorder(borderRadius:BorderRadius.vertical(top:Radius.circular(24))),
       clipBehavior:Clip.antiAlias,
       child:LayoutBuilder(builder:(context,limits){
        final collapsed = _premiumCollapsed;
        final contentHeight = collapsed ? _premiumMinHeight : _premiumPanelHeight;
        // The handle changes sheet height. The business cards keep their
        // horizontal scroll and equal size, including after a map selection.
        return FittedBox(fit:BoxFit.scaleDown,alignment:Alignment.topCenter,child:SizedBox(
         width:limits.maxWidth,height:math.max(contentHeight, limits.maxHeight),
         child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          _premiumHandle(),
          if (collapsed) ...[
            _resultsHeader(loading ? 0 : combined.length),
            Expanded(child: Center(child: TextButton.icon(
              key: const ValueKey('nearby-expand-sheet'), onPressed: _expandPremiumSheet,
              icon: const Icon(Icons.keyboard_arrow_up_rounded), label: const Text('Show nearby businesses')))),
          ] else if(!widget.locationConfirmed)Expanded(child:Padding(padding:const EdgeInsets.all(20),child:Column(
           mainAxisAlignment:MainAxisAlignment.center,children:[
            const PremiumEmptyIllustration(size: 76),
            const SizedBox(height:12),
            const Text('Discover your neighbourhood',style:TextStyle(fontSize:22,fontWeight:FontWeight.w800,color:_forest)),
            const SizedBox(height:8),const Text('Confirm your location to see shops and services nearby.',textAlign:TextAlign.center),
            const SizedBox(height:16),FilledButton.icon(key:const ValueKey('home-choose-area'),onPressed:widget.onChooseLocation,icon:const Icon(Icons.my_location),label:const Text('Choose location')),
           ])))
          else...[
           _resultsHeader(loading?0:combined.length),
           Padding(padding:const EdgeInsets.symmetric(horizontal:16),child:Text(
             loading?'Loading shops and services near you…':_busy?'Refreshing nearby businesses…':_failed.isNotEmpty?'Some categories could not refresh · Tap refresh to retry':range,
             maxLines:1,overflow:TextOverflow.ellipsis,
             style:const TextStyle(fontSize:11,color:TeyzaDesign.muted))),
           const SizedBox(height:8),
           if(loading)const Expanded(child:Center(child:TeyzaPreloader(key:ValueKey('nearby-initial-preloader'),message:'Finding nearby businesses…')))
           else if(!hasCards)Expanded(child:LayoutBuilder(builder:(context,limits)=>Center(child:FittedBox(fit:BoxFit.scaleDown,child:SizedBox(width:limits.maxWidth,child:_emptyResults())))))
           else Expanded(child:Align(alignment:Alignment.topCenter,child:_carousel(discoveryRows))),
          ],
         ])));
       })));
  }

  void _openCategory(String id, {bool favorites = false}) {
    _searchController.clear();
    FocusScope.of(context).unfocus();
    setState(() { _resetPremiumSheet(); _tab = 0; _category = id; _query = ''; _favoritesOnly = favorites;
      _selected = null; _nativeFocus = null; });
    _scrollTop(); _resetCarousel();
    if (_sheet.isAttached) _sheet.jumpTo(_initialSheet);
  }

  void _navigate(int index) {
    if (index == 4) { widget.onAccount?.call(); return; }
    if(_shopping&&(index==0||index==5))_closeShopping();
    if(index==1&&_market151){if(_shopping)_closeShopping();FocusScope.of(context).unfocus();setState((){_tab=1;_nearYouMap=false;});return;}
    if(index==0&&_market151){FocusScope.of(context).unfocus();setState((){_tab=0;_nearYouMap=false;});return;}
    if(index==1&&widget.onLocalCart!=null){_openLocal(widget.onLocalCart!);return;}
    if(index==3&&widget.onLocalOrders!=null){widget.onLocalOrders!();return;}
    FocusScope.of(context).unfocus();
    setState(() => _tab = index);
    if (index == 0 && _sheet.isAttached) _sheet.jumpTo(_initialSheet);
  }

  void _openLocal(LocalCommerceAction action){
    if(!widget.locationConfirmed){widget.onChooseLocation();return;}
    action(_center,_radius,widget.locationLabel);
  }
  @override
  Widget build(BuildContext context) {
    final items = _shopping?_shoppingPins():widget.premiumDiscovery&&!_market151&&_waitingForFirstRows?<NearbyMapBusiness>[]:_results;
    final matching = items.where((b) => b.id == _selected);
    final selected = matching.isEmpty ? null : matching.first;
    final other = selected == null ? items : items.where((b) => b.id != selected.id).toList();
    final addressRows=_addressScope==_currentAddressScope?_addressRows.where((a){
      if(items.any((b)=>b.id=='directory-'+a.id))return false;
      if(_query.trim().isEmpty&&!a.mapPending)return false;
      if(_favoritesOnly)return false;
      final group=teyzaDiscoveryClassification(shopCategory:a.category=='retail'?'variety':a.category,
        businessType:a.type,placeTypes:const [],name:a.name).$1;
      return _category=='all'||group==_category;
    }).toList():<VerifiedBusinessListing>[];
    final mixed=<Object>[...items,...addressRows];
    final combined=_verifiedFirst?verifiedBusinessPriority(mixed):mixed;
    final listEntries=widget.premiumDiscovery?combined:<Object>[...other,...addressRows];
    final discoveryRows=!_shopping&&widget.premiumDiscovery&&(!_waitingForFirstRows||_market151&&combined.isNotEmpty)?_discoveryRows(combined):const <_DiscoveryCarouselEntry>[];
    final content = ColoredBox(key: const ValueKey('teyza-nearby-marketplace'),
      color: _market151?Colors.white:const Color(0xFFF6F9F6), child: LayoutBuilder(builder: (context, constraints) {
        _mapHeight = constraints.maxHeight; _mapWidth=constraints.maxWidth;
        return Stack(children: [
          if(!_retailHome)Positioned.fill(child: _market151&&!_shopping
            ? ClipPath(key:const ValueKey('home-map-frame-white-v2'),
                clipper:_WhiteHomeMapFrame(top:_topInset,bottom:_navInset+_premiumSheetHeight),child:_mapView(items, selected))
            : _mapView(items, selected)),
          if(widget.premiumDiscovery&&(!_market151||_shopping)) Positioned(left:0,right:0,
            bottom:_navInset+_premiumSheetHeight-1,
            height:math.min(96.0,math.max(0.0,_mapHeight-_navInset-_premiumSheetHeight-_topInset-32)),
            child:const IgnorePointer(child:DecoratedBox(key:ValueKey('nearby-map-gradient'),
              decoration:BoxDecoration(gradient:LinearGradient(begin:Alignment.topCenter,end:Alignment.bottomCenter,
                colors:[Color(0x00F8F9FA),Color(0xE6F8F9FA)]))))),
          if(_nearYouMap&&_market151)Positioned(top:0,left:0,right:0,child:ShopModeHeader(nearby:true,onNationwide:()=>setState(()=>_nearYouMap=false),onNearby:(){})),
          if(!_retailHome)Positioned(top: _nearYouMap&&_market151?52:0, left: 0, right: 0, child: _floatingControls()),
          if(selected?.lender==true) Positioned(
            left:12,right:12,bottom:_navInset+(widget.premiumDiscovery?_premiumSheetHeight:12)+8,
            child: LenderNearbyCard(
              lender:selected!,center:_center,session:widget.session,
              items:_lenderRows.where((row)=>row['kind']=='lend'&&(row['lenderId']==selected.id.substring(7)||row['id']==selected.id.substring(7))).toList())),
          if(widget.premiumDiscovery&&!_retailHome)...[
            if(widget.verifiedSearch!=null&&widget.onVerifiedListings!=null)
              Positioned(left:0,top:0,width:0,height:0,child:VerifiedBusinessResultsPanel(
                key:ValueKey('verified-load-$_addressRefresh'),query:_query,areas:_verifiedAreas,
                search:widget.verifiedSearch!,onViewAll:widget.onVerifiedListings!,
                onResults:(scope,rows){
                  if(mounted&&scope==_currentAddressScope)setState((){_addressScope=scope;_addressRows=rows;});
                })),
            Positioned(left:0,right:0,bottom:_navInset,
              child:AnimatedContainer(key:const ValueKey('nearby-premium-dock'),
                height:_premiumSheetHeight,
                duration:_draggingPremiumSheet||_reduceMotion?Duration.zero:const Duration(milliseconds:240),
                curve:Curves.easeOutCubic,
                child:_shopping?_shopPanel():_premiumResults(combined,discoveryRows,addressRows.length))),
          ]else Positioned.fill(left: 0, right: 0,
            bottom: _navInset, child: DraggableScrollableSheet(controller: _sheet, initialChildSize: _initialSheet,
            minChildSize: widget.premiumDiscovery ? .25 : .22, maxChildSize: widget.premiumDiscovery ? .88 : .92,
            builder: (context, scroll) {
              _list = scroll;
              return Material(key:const ValueKey('nearby-results-sheet'),color: Colors.white, elevation: 3,shadowColor:const Color(0x10000000),
                shape: const RoundedRectangleBorder(borderRadius:BorderRadius.vertical(top:Radius.circular(24))),
                clipBehavior: Clip.antiAlias, child: CustomScrollView(controller: scroll, slivers: [
                  SliverToBoxAdapter(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    GestureDetector(behavior: HitTestBehavior.opaque,
                      onTap: () {
                        if (_sheet.isAttached) _sheet.animateTo(_sheet.size > .6 ? _initialSheet : .88,
                          duration: const Duration(milliseconds: 240), curve: Curves.easeOut);
                      },
                      child: Padding(padding: const EdgeInsets.symmetric(vertical: 9),
                        child: Center(child: Container(width: 44, height: 4, decoration: BoxDecoration(
                          color: const Color(0xFFB6C4BD), borderRadius: BorderRadius.circular(8)))))),
                    if(widget.verifiedSearch!=null&&widget.onVerifiedListings!=null)
                      VerifiedBusinessResultsPanel(key:ValueKey('verified-load-$_addressRefresh'),query:_query,areas:_verifiedAreas,
                        search:widget.verifiedSearch!,onViewAll:widget.onVerifiedListings!,
                        onResults:(scope,rows){
                          if(mounted&&scope==_currentAddressScope)setState((){_addressScope=scope;_addressRows=rows;});
                        }),
                    if (!widget.locationConfirmed)
                      Padding(padding: const EdgeInsets.fromLTRB(18, 4, 18, 22),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          const Text('Discover your neighbourhood', style: TextStyle(
                            fontSize: 21, color: _forest, fontWeight: FontWeight.w900)),
                          const SizedBox(height: 7),
                          const Text('Confirm your location to see shops and services nearby.'),
                          const SizedBox(height: 12),
                          FilledButton.icon(key: const ValueKey('home-choose-area'),
                            onPressed: widget.onChooseLocation,
                            icon: const Icon(Icons.my_location), label: const Text('Choose location')),
                        ]))
                    else ...[
                      if(widget.premiumDiscovery)const SizedBox(height:2),
                      _resultsHeader(combined.length),
                      Padding(padding: EdgeInsets.fromLTRB(14, 0, 14, widget.premiumDiscovery?3:9),
                        child: Text(addressRows.isEmpty?'Within $_radius km · straight-line distance':'Mapped within $_radius km · ${addressRows.length} address-based listings',
                          style: const TextStyle(fontSize: 11, color: Color(0xFF53675D)))),
                      if (_busy) const TeyzaPreloader(message: 'Finding nearby businesses…', compact: true),
                      if (_failed.isNotEmpty) Padding(padding: const EdgeInsets.all(12), child: Row(children: [
                        const Expanded(child: Text('Some categories could not refresh. Other results remain available.')),
                        TextButton(onPressed: _busy ? null : () => unawaited(_refreshAll()), child: const Text('Retry')),
                      ])),
                      if (!widget.premiumDiscovery&&selected != null) _details(selected),
                      if (!widget.premiumDiscovery&&combined.isEmpty&&!_busy) _emptyResults(),
                      if(!widget.premiumDiscovery&&widget.onVerifiedListings!=null) Align(alignment:Alignment.centerRight,child:TextButton(onPressed:()=>widget.onVerifiedListings!(_query.trim()),child:const Text('Search all businesses'))),
                    ],
                  ])),
                  if(widget.premiumDiscovery&&widget.locationConfirmed) SliverToBoxAdapter(child:_carousel(discoveryRows)),
                  if(widget.premiumDiscovery&&widget.locationConfirmed&&combined.isEmpty&&!_busy)SliverToBoxAdapter(child:_emptyResults()),
                  if(widget.premiumDiscovery)const SliverToBoxAdapter(child:SizedBox(height:3)),
                  if(!widget.premiumDiscovery) SliverList(delegate: SliverChildBuilderDelegate(
                    (_, i) => widget.premiumDiscovery||listEntries[i] is VerifiedBusinessListing?_unifiedCard(listEntries[i]):_card(listEntries[i] as NearbyMapBusiness),
                    childCount:listEntries.length)),
                  if(!widget.premiumDiscovery) const SliverToBoxAdapter(child: Padding(padding: EdgeInsets.fromLTRB(14, 8, 14, 20),
                    child: Text('Business directory: Overture Maps. Verified merchant details supplied by Teyza. Coverage varies.',
                      style: TextStyle(fontSize: 11, color: Color(0xFF53675D))))),
                ]));
            })),
          if (_retailHome) Positioned.fill(bottom: _navInset, child: widget.shopBuilder!())
          else if (widget.premiumDiscovery && _tab != 0) Positioned.fill(bottom: _navInset,
            child: _tab==1&&_market151?widget.shopBuilder!():_tab == 5 ? TeyzaExploreCategories(onCategory: _openCategory,
              onFavorites: () => _openCategory('all', favorites: true))
              : ExploreCommerceEmpty(orders: _tab == 3, onExplore: () => _navigate(_market151?0:5))),
          if(_shelfVisible)Positioned(left:0,right:0,bottom:64,height:_shelfHeight,child:SupplierShelf(store:widget.supplierStore!,onShop:()=>_navigate(1),
            communityItems:widget.locationConfirmed&&widget.onCommunityItem!=null?publicNearbyRows(_communityRows,_center,_radius):const [],
            onCommunityItem:widget.onCommunityItem==null?null:(id)=>widget.onCommunityItem!(id,_center,_radius))),
          if (_hasFloatingBasket) Positioned(left:0,right:0,bottom:18,child:Center(child:FloatingActionButton.extended(heroTag:'home-basket',key:const ValueKey('home-floating-basket'),backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,onPressed:()=>_openLocal(widget.onLocalCart!),icon:Badge(label:Text('${widget.basketCount}'),child:const Icon(Icons.shopping_cart_outlined)),label:Text(widget.basketLabel.isEmpty?'Basket · ${widget.basketCount}':'${widget.basketCount}  ·  ${widget.basketLabel}')))),
          if (widget.premiumDiscovery) Positioned(left: 0, right: 0, bottom: 0,
            child: TeyzaExploreNavigation(selectedIndex: _tab,onSelect:_navigate,onGrow:widget.onGrow,marketplace:_market151,
              onCash:widget.onCommunityLend==null||widget.onCommunitySell==null||widget.onGrow==null?null:()=>showCashActions(context,
                lend:()=>widget.onCommunityLend!(_center,_radius,widget.locationLabel),
                sell:widget.onCommunitySell!,
                business:widget.onGrow!),
               onProducts:widget.shopping!=null&&_radius>20?()=>_startShopping('Prices'):widget.onLocalProducts==null?null:()=>_openLocal(widget.onLocalProducts!))),
        ]);
      }));
    return NotificationListener<TeyzaNearYouMapNotification>(
      onNotification:(notification){setState(()=>_nearYouMap=notification.open);return true;},
      child:PopScope(canPop:!_shopping,onPopInvokedWithResult:(popped,_){if(!popped)_closeShopping();},child:content));
  }
}

bool discoveryBusinessVerified(Object row)=>row is VerifiedBusinessListing||row is NearbyMapBusiness&&row.verified;
List<Object> verifiedBusinessPriority(Iterable<Object> rows){
 final entries=rows.toList();
 return <Object>[...entries.where(discoveryBusinessVerified),...entries.where((x)=>!discoveryBusinessVerified(x))];
}
class _DiscoveryCarouselEntry {
 final Object? business;
 final Map<String,dynamic>? ad;
 const _DiscoveryCarouselEntry({this.business,this.ad});
}



/// Paint-only framing of the existing map viewport. No coordinates or camera
/// insets are changed, and the frame never crops a constrained short viewport.
class _WhiteHomeMapFrame extends CustomClipper<ui.Path> {
  const _WhiteHomeMapFrame({required this.top,required this.bottom});
  final double top,bottom;
  @override ui.Path getClip(Size size) {
    final upper=math.max(0.0,top);
    final lower=math.min(size.height,size.height-bottom+2);
    if(lower-upper<86||size.width<80) return ui.Path()..addRect(Offset.zero&size);
    return ui.Path()..addRRect(RRect.fromRectAndRadius(Rect.fromLTRB(9,upper,size.width-9,lower),const Radius.circular(20)));
  }
  @override bool shouldReclip(covariant _WhiteHomeMapFrame oldClipper)=>top!=oldClipper.top||bottom!=oldClipper.bottom;
}
