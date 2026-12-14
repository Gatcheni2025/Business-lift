import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:http/http.dart' as http;
import 'package:url_launcher/url_launcher.dart';
import 'package:latlong2/latlong.dart';
import 'package:geolocator/geolocator.dart';
import 'package:geocoding/geocoding.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'shopper_auth.dart';
import 'shopper_delivery_profile.dart';
import 'shopper_account.dart';
import 'seller_workspace.dart';
import 'personal_owner_application.dart';
import 'agent_workspace.dart';
import 'teyza_mode_chooser.dart';
import 'registration_options.dart';
import 'business_registration_link.dart';
import 'shopper_discovery.dart';
import 'nearby_marketplace.dart';
import 'nearby_offer_sheet.dart';
import 'teyza_native_map.dart';
import 'firebase_public_directory.dart';
import 'shopper_chat.dart';
import 'shopper_splash.dart';
import 'shopper_design.dart';
import 'premium_navigation.dart';
import 'teyza_marketplace_hub.dart';
import 'teyza_merchant_grid.dart';
import 'teyza_mobile_api.dart';
import 'vps_commerce_api.dart';
import 'shop_orders.dart';
import 'product_catalogue.dart';
import 'discover_catalogue.dart';
import 'discover_businesses.dart';
import 'business_categories.dart';
import 'business_services_page.dart' show businessOfferTerms;
import 'seller_push.dart';
import 'seller_notifications.dart';
import 'seller_firestore.dart';
import 'shop_directions.dart';
import 'sponsored_ad_rotation.dart';

const ink = TeyzaDesign.ink;
const deep = TeyzaDesign.forest;
const green = TeyzaDesign.leaf;
const aqua = TeyzaDesign.mint;
const pale = TeyzaDesign.ivory;
const muted = TeyzaDesign.muted;
const catalogUrl = 'https://teyza.co.za/api/shopper-catalog.php';
const photos = 'https://teyza.co.za/assets/catalog-real/';
String rand(int cents) => 'R' + (cents / 100).toStringAsFixed(2);

/// Published trading hours are South African local time.
String nearbyTradingHoursLabel(List<TradingDay> hours, {DateTime? now}) {
  if (hours.length != 7) return '';
  final local = (now ?? DateTime.now()).toUtc().add(const Duration(hours: 2));
  final day = hours[local.weekday - 1];
  if (day.closed) return 'Closed today';
  final valid = RegExp(r'^(?:[01]\d|2[0-3]):[0-5]\d$');
  if (!valid.hasMatch(day.open) || !valid.hasMatch(day.close) ||
      day.open == day.close) return '';
  return 'Today ' + day.open + '–' + day.close;
}


// Shopper, wholesaler and local-business journeys use separate actions.
String teyzaBrowseLabel(String type) => type == 'wholesale'
    ? 'Browse wholesalers'
    : type == 'variety'
        ? 'Browse local businesses'
        : 'Browse all shops';
String teyzaCategoryHeading(String type) => type == 'wholesale'
    ? 'Nearby wholesalers'
    : type == 'variety'
        ? 'Local Businesses'
        : 'Nearby shops';
String teyzaListingAction(String type, {bool canShop = false}) => canShop ? 'Shop' : 'View business';

// Older listings used shorter category names. Keep them discoverable beside
// the current catalogue categories without relabelling the seller's product.
String teyzaProductCategory(String value) {
  final key = value.trim().toLowerCase();
  if (['fresh', 'veg & fruit', 'fruit & veg', 'fruit and vegetables']
      .contains(key)) return 'Fruit & Veg';
  if (['dairy', 'dairy & eggs'].contains(key)) return 'Dairy & Eggs';
  return value.trim();
}

class Product {
  final String id, name, category, picture;
  final int priceCents, stock;
  final bool inStock;
  const Product(this.id, this.name, this.category, this.picture,
      this.priceCents, this.stock,
      {this.inStock = true});
  factory Product.fromJson(Map<String, dynamic> x) => Product(
      (x['id'] ?? '').toString(),
      (x['name'] ?? '').toString(),
      (x['category'] ?? 'Other').toString(),
      (x['imageUrl'] ?? '').toString(),
      (x['priceCents'] as num?)?.toInt() ?? 0,
      (x['stock'] as num?)?.toInt() ?? 0,
      inStock: x.containsKey('inStock')
          ? x['inStock'] == true
          : x.containsKey('stock')
              ? ((x['stock'] as num?) ?? 0) > 0
              : ((x['priceCents'] as num?) ?? 0) <= 0);
}

class Shop {
  final String id, name, area, photo, phone;
  final String address, city, googlePlaceId, directoryPlaceId;
  final String logo;
  final bool pickup, delivery;
  final bool cashAccepted;
  final bool onlineOrdersEnabled, onlineOrdersReady;
  final bool onlinePaymentsEnabled, onlinePaymentsReady;
  final String onlineOrdersReason, onlinePaymentsReason;
  final double? latitude, longitude;
  final List<Product> products;
  final List<Product> highlights;
  final List<Map<String, dynamic>> serviceHighlights;
  final String shopCategory;
  final String businessType;
  final bool? acceptsCard, cashback;
  final bool sponsored, identityVerified, vpsCommerce;
  final int? enhancedListingUntil;
  final String businessListingIntroduction;
  bool get enhancedListingActive => identityVerified && (enhancedListingUntil??0)>DateTime.now().millisecondsSinceEpoch;
  // The backend calculates commerce readiness from approval and active selling access.
  // A public directory category, a photo, or a verification badge is not permission to sell.
  bool get canShop => identityVerified && (shopCategory == 'spaza' || (vpsCommerce && shopCategory == 'variety')) &&
      onlineOrdersEnabled && onlineOrdersReady && (pickup || delivery);
  final bool liveChat;
  final double? rating;
  final int ratingCount;
  final List<TradingDay> hours;
  final int deliveryFeeCents;
  final int cashDiscountPercent;
  List<Product> get rangeProducts => {
        for (final p in highlights) p.id: p,
        for (final p in products) p.id: p
      }.values.toList();
  const Shop(this.id, this.name, this.area, this.photo, this.phone, this.pickup,
      this.delivery, this.products,
      {this.latitude,
      this.longitude,
      this.shopCategory = 'spaza',
      this.businessType = '',
      this.address = '',
      this.city = '',
      this.googlePlaceId = '',
      this.directoryPlaceId = '',
      this.logo = '',
      this.onlineOrdersEnabled = true,
      this.onlineOrdersReady = true,
      this.onlinePaymentsEnabled = false,
      this.onlinePaymentsReady = false,
      this.onlineOrdersReason = '',
      this.onlinePaymentsReason = '',
      this.acceptsCard,
      this.cashAccepted = true,
      this.cashback,
      this.sponsored = false,
      this.identityVerified = false,
      this.vpsCommerce = false,
      this.enhancedListingUntil,
      this.businessListingIntroduction = '',
      this.liveChat = true,
      this.rating,
      this.ratingCount = 0,
      this.hours = const [],
      this.deliveryFeeCents = 0,
      this.cashDiscountPercent = 0,
      this.highlights = const [],
      this.serviceHighlights = const []});
  factory Shop.fromJson(Map<String, dynamic> x) => Shop(
      (x['id'] ?? '').toString(),
      (x['name'] ?? '').toString(),
      (x['area'] ?? '').toString(),
      (x['photoUrl'] ?? '').toString(),
      (x['whatsappPhone'] ?? '').toString(),
      x['pickupEnabled'] == true,
      x['deliveryEnabled'] == true,
      (!['retail', 'variety', 'wholesale'].contains(x['shopCategory'])
              ? ((x['products'] as List?) ?? [])
              : <dynamic>[])
          .whereType<Map>()
          .map((p) => Product.fromJson(Map<String, dynamic>.from(p)))
          .where((p) =>
              p.id.isNotEmpty &&
              p.name.isNotEmpty &&
              p.priceCents > 0 &&
              p.stock >= 0)
          .toList(),
      latitude: (x['latitude'] as num?)?.toDouble(),
      longitude: (x['longitude'] as num?)?.toDouble(),
      address: (x['address'] ?? '').toString(),
      city: (x['city'] ?? '').toString(),
      googlePlaceId: (x['googlePlaceId'] ?? '').toString(),
      directoryPlaceId: (x['directoryPlaceId'] ?? '').toString(),
      logo: x['identityVerified'] == true && (x['logoUrl'] ?? '').toString().startsWith('https://')
          ? x['logoUrl'].toString() : '',
      shopCategory: x['shopCategory'] == 'wholesale'
          ? 'wholesale'
          : ['variety', 'retail'].contains(x['shopCategory'])
              ? 'variety'
              : 'spaza',
      businessType: (x['businessType'] ?? '').toString(),
      onlineOrdersEnabled: x['identityVerified'] == true && x['commerce'] is Map &&
          (x['commerce'] as Map)['onlineOrdersEnabled'] == true &&
          (x['services'] is! Map || (x['services'] as Map)['onlineOrdersEnabled'] != false),
      onlineOrdersReady: x['identityVerified'] == true && x['commerce'] is Map &&
          (x['commerce'] as Map)['onlineOrdersReady'] == true,
      onlinePaymentsEnabled: x['services'] is Map &&
          (x['services'] as Map)['onlinePaymentsEnabled'] == true,
      onlinePaymentsReady: x['commerce'] is Map &&
          (x['commerce'] as Map)['onlinePaymentsReady'] == true,
      onlineOrdersReason: x['commerce'] is Map
          ? ((x['commerce'] as Map)['onlineOrdersReason'] ?? '').toString()
          : '',
      onlinePaymentsReason: x['commerce'] is Map
          ? ((x['commerce'] as Map)['onlinePaymentsReason'] ?? '').toString()
          : '',
      acceptsCard:
          x['services'] is Map && (x['services'] as Map)['cardPayments'] is bool
              ? (x['services'] as Map)['cardPayments'] as bool
              : null,
      cashback: x['services'] is Map && (x['services'] as Map)['cashback'] is bool
          ? (x['services'] as Map)['cashback'] as bool
          : null,
      liveChat:
          x['services'] is! Map || (x['services'] as Map)['liveChat'] != false,
      rating: (x['rating'] as num?)?.toDouble(),
      ratingCount: (x['ratingCount'] as num?)?.toInt() ?? 0,
      identityVerified: x['identityVerified'] == true,
      enhancedListingUntil: (x['enhancedListingUntil'] as num?)?.toInt(),
      businessListingIntroduction: (x['businessListingIntroduction']??'').toString(),
      sponsored: x['sponsored'] == true,
      hours: mobileRows(x['hours']).map(TradingDay.fromJson).toList(),
      deliveryFeeCents: (x['deliveryFeeCents'] as num?)?.toInt() ?? 0,
      cashDiscountPercent:
          x['services'] is Map && (x['services'] as Map)['cashDiscountPercent'] == 10
              ? 10
              : 0,
      highlights: !['retail', 'variety', 'wholesale'].contains(x['shopCategory'])
          ? mobileRows(x['productHighlights'])
              .map(Product.fromJson)
              .where((p) => p.id.isNotEmpty && p.name.isNotEmpty)
              .toList()
          : const [],
      serviceHighlights: ['retail', 'variety', 'other-retail'].contains(x['shopCategory'])
          ? mobileRows(x['serviceHighlights'])
          : const []);
}

class ShopProduct {
  final Shop shop;
  final Product product;
  const ShopProduct(this.shop, this.product);
}

List<ShopProduct> discoverShopProducts(Iterable<Shop> shops,
    {String type = 'spaza',
    String category = 'All',
    String query = '',
    int limit = 18}) {
  final result = <ShopProduct>[];
  final seen = <String>{};
  for (final shop in shops.where((s) => s.shopCategory == type)) {
    for (final p in shop.rangeProducts) {
      if (p.inStock &&
          seen.add('${shop.id}/${p.id}') &&
          (category == 'All' || teyzaProductCategory(p.category) == category) &&
          (query.trim().isEmpty ||
              p.name.toLowerCase().contains(query.trim().toLowerCase()))) {
        result.add(ShopProduct(shop, p));
        if (result.length >= limit) return result;
      }
    }
  }
  return result;
}

Future<List<Shop>> fetchCatalogue({http.Client? client}) async {
  // Only administrator-published, approved and activated public shops.
  // Firebase Hosting does not execute the legacy PHP catalogue endpoint.
  final rows = await fetchTeyzaPublicDirectory(client: client);
  return rows.map(Shop.fromJson).toList();
}

/// A nearby shop can have both an approved Teyza catalogue and a map listing.
class NearbyListing {
  final Shop? merchant;
  final OnlineShop? directory;
  const NearbyListing({this.merchant, this.directory});
  String get name => merchant?.name ?? directory!.name;
  double? get lat => merchant?.latitude ?? directory?.lat;
  double? get lng => merchant?.longitude ?? directory?.lng;
  bool get hasPhoto =>
      (merchant?.photo.isNotEmpty ?? false) || (directory?.hasPhoto ?? false);
}

List<NearbyListing> mergeNearbyListings(
    List<Shop> merchants, List<OnlineShop> directory,
    {Area? area}) {
  final entries = merchants.map((s) => NearbyListing(merchant: s)).toList();
  String normal(String value) =>
      value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');
  for (final shop in directory) {
    final match = entries.indexWhere((entry) =>
        entry.merchant != null &&
        ((shop.origin == 'google_places' &&
                shop.placeId.isNotEmpty &&
                entry.merchant!.googlePlaceId == shop.placeId) ||
            (shop.origin == 'overture_maps' && shop.placeId.isNotEmpty && entry.merchant!.directoryPlaceId == shop.placeId) ||
            (shop.origin != 'overture_maps' && normal(entry.name) == normal(shop.name) &&
                entry.lat != null &&
                entry.lng != null &&
                shop.lat != null &&
                shop.lng != null &&
                km(entry.lat!, entry.lng!, shop.lat!, shop.lng!) < .15)));
    if (match >= 0) {
      entries[match] =
          NearbyListing(merchant: entries[match].merchant, directory: shop);
    } else {
      entries.add(NearbyListing(directory: shop));
    }
  }
  double d(NearbyListing s) => area == null || s.lat == null || s.lng == null
      ? double.infinity
      : km(area.lat, area.lng, s.lat!, s.lng!);
  entries.sort((a, b) {
    // Sponsored shops are promoted only within the selected local area.
    // Never rank a distant shop ahead of locally relevant options.
    final aLocal = d(a) <= 35, bLocal = d(b) <= 35;
    if (aLocal != bLocal) return aLocal ? -1 : 1;
    if (aLocal && bLocal) {
      final aFeatured = a.merchant?.sponsored == true,
          bFeatured = b.merchant?.sponsored == true;
      if (aFeatured != bFeatured) return aFeatured ? -1 : 1;
    }
    final delta = d(a).compareTo(d(b));
    if (delta != 0) return delta;
    if (a.hasPhoto != b.hasPhoto) return a.hasPhoto ? -1 : 1;
    if ((a.merchant != null) != (b.merchant != null))
      return a.merchant != null ? -1 : 1;
    return a.name.compareTo(b.name);
  });
  return entries;
}

class Area {
  final String label, city;
  final double lat, lng;
  const Area(this.label, this.city, this.lat, this.lng);
}

String _areaWords(String value) => value
    .toLowerCase()
    .replaceAll(
        RegExp(r'ethekwini(?: metropolitan municipality| municipality)?'),
        'durban')
    .replaceAll(RegExp(r'city of tshwane|tshwane'), 'pretoria')
    .replaceAll(RegExp(r'[^a-z0-9]+'), ' ')
    .trim();
bool shopMatchesArea(Shop shop, Area? area,
    {bool allRegistered = false, double radiusKm = 35}) {
  if (allRegistered || area == null) return true;
  final lat = shop.latitude, lng = shop.longitude;
  if (lat != null &&
      lng != null &&
      lat.isFinite &&
      lng.isFinite &&
      lat.abs() <= 90 &&
      lng.abs() <= 180 &&
      !(lat == 0 && lng == 0))
    return km(area.lat, area.lng, lat, lng) <= radiusKm;
  final city = _areaWords(shop.city).replaceFirst(RegExp(r'^city of '), '');
  final targetCity =
      _areaWords(area.city).replaceFirst(RegExp(r'^city of '), '');
  if (city.isNotEmpty &&
      targetCity.isNotEmpty &&
      city != targetCity &&
      city != _areaWords(area.label)) return false;
  final words = ' ${_areaWords('${shop.area} ${shop.city} ${shop.address}')} ';
  return [area.label, area.city]
          .where((s) => s.trim().isNotEmpty)
          .any((s) => words.contains(' ${_areaWords(s)} ')) ||
      (city.isNotEmpty && targetCity.isNotEmpty && city == targetCity);
}

const areas = <Area>[
  Area('Durban', 'Durban', -29.8587, 31.0218),
  Area('Umlazi', 'Durban', -29.9733, 30.8789),
  Area('KwaMashu', 'Durban', -29.7402, 30.9920),
  Area('Pinetown', 'Durban', -29.8145, 30.8597),
  Area('Umhlanga', 'Durban', -29.7248, 31.0826),
  Area('Johannesburg', 'Johannesburg', -26.2041, 28.0473),
  Area('Soweto', 'Johannesburg', -26.2678, 27.8585),
  Area('Pretoria', 'Pretoria', -25.7479, 28.2293),
  Area('Cape Town', 'Cape Town', -33.9249, 18.4241),
];
double km(double latA, double lngA, double latB, double lngB) {
  const radius = 6371.0;
  final a = (latB - latA) * math.pi / 180;
  final b = (lngB - lngA) * math.pi / 180;
  final v = math.pow(math.sin(a / 2), 2) +
      math.cos(latA * math.pi / 180) *
          math.cos(latB * math.pi / 180) *
          math.pow(math.sin(b / 2), 2);
  return radius *
      2 *
      math.atan2(math.sqrt(v.toDouble()), math.sqrt(1 - v.toDouble()));
}

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  configureTeyzaMapbox();
  runApp(const TeyzaShopper());
}

class TeyzaShopper extends StatefulWidget {
  const TeyzaShopper({super.key});
  @override
  State<TeyzaShopper> createState() => _TeyzaShopperState();
}
class _TeyzaShopperState extends State<TeyzaShopper> {
  final _homeKey=GlobalKey<_ShopperHomeState>();
  final _navigator=GlobalKey<NavigatorState>();
  Route<dynamic> _homeRoute() => MaterialPageRoute<void>(
    settings:const RouteSettings(name:'/'),
    builder:(_)=>ShopperHome(key:_homeKey));
  Route<dynamic>? _registrationRoute(RouteSettings settings) {
    final provider=registrationReturnProvider(settings.name??'');
    if(provider==null)return null;
    return MaterialPageRoute<void>(settings:settings,builder:(_)=>
      BusinessRegistrationReturnPage(provider:provider,onContinue:(){
        _navigator.currentState?.popUntil((route)=>route.isFirst);
        _homeKey.currentState?.openRegistrationLogin(provider);
      }));
  }
  @override
  Widget build(BuildContext context) => MaterialApp(
      title: 'Teyza Shopper',
      debugShowCheckedModeBanner: false,
      theme: TeyzaDesign.theme(),
      navigatorKey:_navigator,
      routes: {'/':(_)=>ShopperHome(key:_homeKey)},
      onGenerateRoute:_registrationRoute,
      onGenerateInitialRoutes:(route){
        final returned=_registrationRoute(RouteSettings(name:route));
        return [_homeRoute(),if(returned!=null)returned];
      });
}

class ShopperHome extends StatefulWidget {
  final Future<List<Shop>> Function()? catalogueLoader;
  final Future<List<OnlineShop>> Function(Area, String, int)? directoryLoader;
  final Area? initialArea;
  final bool enableBackgroundServices;
  final bool? nearbyMarketplaceEnabled;
  final ShopperSession? session;
  final ShopperDeliveryProfileStore? shopperProfileStore;
  final SellerFirestore Function(String uid, String token)? sellerApiFactory;
  final TeyzaMobileApi? sellerMobileApi;
  final Future<bool> Function(Uri)? externalLauncher;
  const ShopperHome(
      {super.key,
      this.catalogueLoader,
      this.directoryLoader,
      this.initialArea,
      this.enableBackgroundServices = true,
      this.nearbyMarketplaceEnabled,
      this.session,
      this.shopperProfileStore,
      this.sellerApiFactory,
      this.sellerMobileApi,
      this.externalLauncher});
  @override
  State<ShopperHome> createState() => _ShopperHomeState();
}

enum _ShopperAction { checkout, orders, messages, notifications }

class _ShopperHomeState extends State<ShopperHome> with WidgetsBindingObserver {
  Area? area;
  ShopperDeliveryProfile? deliveryProfile;
  ShopperDeviceDeliveryLocation? rememberedLocation;
  late final deliveryProfileStore =
      widget.shopperProfileStore ?? ShopperDeliveryProfileStore();
  int _deliveryProfileRequest = 0;
  bool _deliverySheetOpen = false;
  bool _nearbyOfferOpen = false;
  String? deliveryProfileWarning;
  String locationName = 'Choose your area';
  String? locationWarning;
  bool geolocating = false;
  List<Shop> live = [];
  String? catalogueError;
  bool loading = true;
  bool _launchReady = false;
  bool _usingGps = false;
  String _currentLocationDetail = '';
  bool showAllShops = false;
  bool showAllSellers = false;
  Shop? selected;
  Shop? basketShop;
  OnlineShop? directorySelected;
  String? selectedDirectoryPhone;
  int _directoryContactRequest = 0;
  String search = '';
  String category = 'All';
  String shopProductSearch = '';
  String productTabSearch = '';
  final productTabController = TextEditingController();
  int tab = 0;
  int _previousRootTab = 0;
  final _accountPanelKey = GlobalKey<ShopperAccountPanelState>();
  final _discoverPageKey = GlobalKey<DiscoverCataloguePageState>();
  bool _detailOriginSaved = false;
  String _detailOriginDiscoveryType = 'spaza';
  int _detailOriginTab = 0;
  String _discoverSection = 'shops', _discoverGroup = 'all',
      _discoverSubcategory = 'all';
  final cart = <String, int>{};
  late final session = widget.session ?? ShopperSession();
  String? _observedUid, _checkedSellerUid;
  bool _wasSeller = false;
  String? _sellerInitialTarget;
  String? _pendingClaimPlaceId;
  String? _registrationReturnProvider;
  int _sellerEntry = 0;
  _ShopperAction? _pendingShopperAction;
  Shop? _pendingChatShop;
  String? _pendingChatMessage;
  bool _resumingShopperAction = false;
  bool _checkoutOpening = false;
  bool _observedAnonymous = false;
  bool _agentApproved = false, _agentMode = false, _rolePicker = false;
  // App launches as a browsable shopfront. Owner/agent access is an explicit
  // account action, never a default route from persisted session credentials.
  bool _accountFlowRequested = false;
  bool _accountResolving = false,
      _hasShopperAccount = false,
      _needsRegistration = false;
  String? _accountResolutionError;
  String? _detectedStaffRole;
  bool _accountDirectoryKnown=false,_canApplySeller=false,_staffApplicationOnly=false,_personalApplicationMode=false,_businessTypeOnly=false,_canUseShopper=false,_sellerRecordNeedsReview=false;
  SellerShop? _sellerAccount;
  SellerPush? sellerPush;
  StreamSubscription<void>? shopperMessageAlerts;
  List<OnlineShop> online = [];
  // Independent home preview: not limited to the currently selected shop tab.
  List<OnlineShop> otherBusinesses = [];
  List<OnlineShop> _discoverWholesaleDirectory = [];
  String? _discoverAreaKey, _onlineAreaKey, _otherBusinessesAreaKey;
  bool _loadingDiscoverDirectories = false;
  int _discoverDirectorySerial = 0;
  List<OnlineShop> _homeSpazaDirectory = [];
  String? _homeSpazaAreaKey;
  List<Map<String, dynamic>> sponsoredAds = [];
  int _sponsoredRequestSerial = 0;
  int _sponsoredIndex = 0;
  Timer? _sponsoredRotationTimer;
  bool _sponsoredRotationInProgress = false;
  bool loadingOtherBusinesses = false;
  String? otherBusinessesWarning;
  int _otherBusinessRequestSerial = 0;
  String? onlineWarning;
  bool loadingOnline = false;
  String discoveryType = 'spaza';
  String sellerFilter = 'all';
  bool widerSearch = false;
  int get searchRadiusKm => discoveryType == 'wholesale'
      ? (widerSearch ? 50 : 40)
      : discoveryType == 'variety'
          ? (widerSearch ? 50 : 40)
          : (widerSearch ? 40 : 22);
  int _onlineRequestSerial = 0;
  int unreadChats = 0;
  Timer? chatWatch;
  Timer? catalogueWatch;
  int _catalogueRequest = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    session.addListener(workspaceChanged);
    // Restoring an identity never changes the launch destination. Seller
    // access remains UID-bound and is opened only by an explicit account action.
    _accountFlowRequested = false;
    if (session.sellerWorkspace) session.useShopperWorkspace();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) setState(() => _launchReady = true);
    });
    Future<void>? restoring;
    if (widget.enableBackgroundServices) {
      sellerPush = SellerPush(session)
        ..onOpen = (target) {
          if (!mounted) return;
          if (session.sellerWorkspace) {
            openOwnerWorkspace(notification: true, target: target);
            return;
          }
          if (target == 'chat') {
            openInbox();
            return;
          }
          if (target == 'orders') {
            navigateToTab(3);
            return;
          }
          openBellNotifications();
        };
      shopperMessageAlerts = sellerPush!.updates.stream.listen((_) {
        if (mounted) unawaited(refreshUnread());
      });
      chatWatch =
          Timer.periodic(const Duration(seconds: 25), (_) => refreshUnread());
      refreshUnread();
      restoring = session.restore();
      startCatalogueWatch();
    } else {
      session.isReady = true;
    }
    workspaceChanged();
    _prepareLaunch(restoring);
  }

  void workspaceChanged() {
    if (!mounted) return;
    if (!_accountFlowRequested && session.sellerWorkspace) {
      session.useShopperWorkspace();
      return;
    }
    final uid = session.userId, seller = session.sellerWorkspace;
    final previousUid = _observedUid;
    final previousAnonymous = _observedAnonymous;
    _observedAnonymous = session.anonymousShopper;
    if (uid != _observedUid) {
      // Prevent a delayed restore from the previous user reopening the sheet.
      ++_deliveryProfileRequest;
      final deletedAccount = previousUid != null &&
          uid == null &&
          session.forgetDeviceLocationOnSignOut;
      final priorProfile = deliveryProfile;
      if (deletedAccount) {
        // Account deletion is not logout. Erase the installation's location.
        rememberedLocation = null;
        area = null;
        locationName = 'Choose your area';
        unawaited(deliveryProfileStore.clearDeviceLocation().catchError(
            (Object _) {/* Profile clearing is retried by deletion page. */}));
      } else if (previousUid != null && uid == null && priorProfile != null) {
        // Ordinary logout retains only the delivery destination, not contact.
        rememberedLocation =
            ShopperDeviceDeliveryLocation.fromProfile(priorProfile);
        unawaited(deliveryProfileStore
            .saveDeviceLocation(priorProfile)
            .catchError((Object _) {
          /* Keep the in-memory location on logout. */
        }));
      }
      if (uid != null || deletedAccount)
        session.forgetDeviceLocationOnSignOut = false;
      if (uid == null) _accountFlowRequested = false;
      _observedUid = uid;
      _checkedSellerUid = null;
      _agentApproved = false;
      _agentMode = false;
      _rolePicker = false;
      _sellerAccount = null;
      _detectedStaffRole=null;_accountDirectoryKnown=false;_canApplySeller=false;_staffApplicationOnly=false;_personalApplicationMode=false;_businessTypeOnly=false;_canUseShopper=false;_sellerRecordNeedsReview=false;
      _hasShopperAccount = false;
      _needsRegistration = false;
      _accountResolutionError = null;
      _accountResolving = uid != null &&
          !session.anonymousShopper &&
          !seller &&
          (widget.enableBackgroundServices ||
              widget.sellerApiFactory != null ||
              widget.sellerMobileApi != null);
      _sellerInitialTarget = null;
      if (previousUid != null) _pendingClaimPlaceId = null;
      // A guest's public basket survives sign-in, including anonymous UID
      // upgrades. Never carry a signed-in person's basket into another account.
      if (previousUid != null && !previousAnonymous) {
        cart.clear();
        basketShop = null;
        _pendingShopperAction = null;
        _pendingChatShop = null;
        _pendingChatMessage = null;
      }
      selected = null;
      directorySelected = null;
      if (_pendingShopperAction == null) tab = 0;
      unreadChats = 0;
      // Keep the guest profile during automatic guest→Firebase session
      // activation. Never carry it from one signed-in UID to another.
      if (previousUid != null || seller) deliveryProfile = null;
      if (_launchReady &&
          !seller &&
          !deletedAccount &&
          widget.initialArea == null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) unawaited(restoreDeliveryProfile());
        });
      }
      if (uid == null && previousUid != null)
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && session.userId == null)
            Navigator.of(context).popUntil((route) => route.isFirst);
        });
    }
    if (seller != _wasSeller) {
      _wasSeller = seller;
      if (seller) {
        selected = null;
        directorySelected = null;
        catalogueWatch?.cancel();
        _sponsoredRotationTimer?.cancel();
        catalogueWatch = null;
        _onlineRequestSerial++;
      } else {
        _launchReady = true;
        if (widget.enableBackgroundServices) startCatalogueWatch();
        unawaited(load(silent: true));
        if (widget.enableBackgroundServices || widget.initialArea != null)
          unawaited(_restoreSavedArea());
      }
    }
    setState(() {});
    if (_pendingShopperAction != null &&
        uid != null &&
        !session.anonymousShopper &&
        session.isReady &&
        !session.isBusy) _resumeShopperAction();
    if (uid != null &&
        !session.anonymousShopper &&
        !seller &&
        session.isReady &&
        !session.isBusy &&
        _checkedSellerUid != uid &&
        (widget.enableBackgroundServices ||
            widget.sellerApiFactory != null ||
            widget.sellerMobileApi != null)) {
      _checkedSellerUid = uid;
      unawaited(resolveSellerWorkspace(uid));
    }
  }

  void _chooseRole(String value) {
    if (!mounted || session.userId == null || session.idToken == null) return;
    _accountFlowRequested = true;
    if (value == 'agent' && !_agentApproved) return;
    if(value=='seller'&&_accountDirectoryKnown&&_sellerAccount==null){
      unawaited(openTeyzaBusinessRegistration(context));return;
    }
    // Existing staff-owned business records must remain accessible without granting selling access.
    if(value=='seller'&&_staffApplicationOnly){
      setState((){_personalApplicationMode=true;_rolePicker=false;_needsRegistration=false;_agentMode=false;});return;
    }
    setState(() {
      _personalApplicationMode=false;_needsRegistration=false;
      _rolePicker = false;
      _agentMode = value == 'agent';
    });
    if (value == 'shopper' || value == 'agent') session.useShopperWorkspace();
    if (value == 'seller') session.useSellerWorkspace();
    if (value == 'shopper') {
      session.requestedSellerCategory = null;
      if (widget.enableBackgroundServices)
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) unawaited(restoreDeliveryProfile());
        });
    }
  }

  void _openAccountSelector(){
    if(!mounted||session.userId==null)return;
    setState((){_accountFlowRequested=true;_personalApplicationMode=false;_agentMode=false;_needsRegistration=false;_businessTypeOnly=false;_rolePicker=true;});
    if(session.sellerWorkspace)session.useShopperWorkspace();
    unawaited(resolveSellerWorkspace(session.userId!));
  }
  void _applySeller(){
    if(!_accountDirectoryKnown||!_canApplySeller||_sellerAccount!=null)return;
    unawaited(openTeyzaBusinessRegistration(context));
  }
  void _openStaffAccount(){
    showDialog<void>(context:context,builder:(ctx)=>AlertDialog(
      title:Text(_staffTitle??'Staff account'),
      content:const Text('This account has a separate staff workspace. Use your authorised Teyza Admin sign-in. Your personal business application does not grant staff or selling privileges.'),
      actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close')),
        TextButton(onPressed:(){Navigator.pop(ctx);unawaited(launchUrl(Uri.parse('https://teyza.co.za/admin.html'),mode:LaunchMode.externalApplication));},child:const Text('Open Teyza Admin'))]));
  }
  String? get _staffTitle=>switch(_detectedStaffRole){'nbc'=>'National Business Consultant (NBC)','admin'=>'Administrator','support'=>'Support agent',_=>null};
  Future<void> resolveSellerWorkspace(String uid) async {
    var stage='ACCOUNT_TOKEN';
    setState(() {
      _accountResolving = true;
      _accountResolutionError = null;
    });
    try {
      final token =
          await session.freshIdToken().timeout(const Duration(seconds: 35));
      if (!mounted || session.userId != uid || session.idToken == null) return;
      final api = widget.sellerMobileApi ?? TeyzaMobileApi(session);
      final checkService =
          widget.enableBackgroundServices || widget.sellerMobileApi != null;
      // Production account discovery is a single server-authoritative read.
      // Keep the injected legacy store path for isolated existing widget tests.
      if(widget.sellerApiFactory==null&&checkService){
        stage='ACCOUNT_DIRECTORY';
        final directory=await api.call('account_directory_read');
        if(!mounted||session.userId!=uid||session.idToken==null||session.anonymousShopper)return;
        final raw=directory['sellerAccount'];
        if(directory['schema']!=1||directory['uid']!=uid||!directory.containsKey('sellerAccount')||
           (raw!=null&&(raw is! Map||raw['uid']!=uid))||
           directory['canApplySeller'] is! bool||directory['sellerUsable'] is! bool||
           directory['staffApplicationOnly'] is! bool||directory['canUseShopper'] is! bool||
           directory['shopperAvailable'] is! bool||directory['agentApproved'] is! bool||
           directory['canApplySeller']!=(raw==null))throw StateError('Account directory could not be verified.');
        final seller=raw is Map?SellerShop.fromFields(Map<String,dynamic>.from(raw)):null;
        setState((){
          _accountDirectoryKnown=true;_detectedStaffRole=directory['staffRole']?.toString();
          _staffApplicationOnly=directory['staffApplicationOnly']==true;
          _canApplySeller=directory['canApplySeller']==true;
          _canUseShopper=directory['canUseShopper']==true;
          _sellerRecordNeedsReview=raw!=null&&directory['sellerUsable']!=true;
          _sellerAccount=directory['sellerUsable']==true?seller:null;
          _hasShopperAccount=directory['shopperAvailable']==true;
          _agentApproved=directory['agentApproved']==true;
          _accountResolving=false;_needsRegistration=false;
          _rolePicker=_accountFlowRequested&&_pendingShopperAction==null;
          if(_staffApplicationOnly&&_pendingShopperAction!=null){
            _pendingShopperAction=null;_pendingChatShop=null;_pendingChatMessage=null;
            _accountFlowRequested=true;_rolePicker=true;
          }
        });
        if(_pendingShopperAction!=null)_resumeShopperAction();
        return;
      }
      // All records are read for the authenticated UID. A matching email never
      // transfers a shop, approval or paid membership from another identity.
      stage='ACCOUNT_SELLER';
      final store=widget.sellerApiFactory?.call(uid,token)??SellerFirestore(uid:uid,token:token);
      final account=await readSellerAccount(store,api,allowServerFallback:widget.sellerApiFactory==null);
      if(!mounted||session.userId!=uid||session.idToken==null||session.anonymousShopper)return;
      final ownerRequested=_accountFlowRequested&&
        (session.requestedSellerCategory!=null||_pendingClaimPlaceId!=null);
      // A user explicitly registering a business has already chosen their
      // workspace. Unrelated shopper/agent requests must not block that path.
      if(ownerRequested&&_pendingShopperAction==null){
        setState((){
          _sellerAccount=account?.hasRegisteredCategory==true?account:null;
          _accountResolving=false;_needsRegistration=false;_rolePicker=false;
        });
        _chooseRole('seller');
        return;
      }
      stage='ACCOUNT_SHOPPER';
      final profileResult=checkService?await api.call('shopper_profile_read').timeout(const Duration(seconds:40)):null;
      final agent=checkService&&session.contactVerified
        ?await api.call('agent_profile').timeout(const Duration(seconds:12)).catchError((Object _)=><String,dynamic>{})
        :<String,dynamic>{};
      if (!mounted ||
          session.userId != uid ||
          session.idToken == null ||
          session.anonymousShopper) return;
      final profile=profileResult?['profile'];
      setState(() {
        _sellerAccount =
            account?.hasRegisteredCategory == true ? account : null;
        _hasShopperAccount = profile is Map && profile['ownerUid'] == uid;
        _agentApproved = agentShouldOfferMode(agent, currentUid: uid);
        _accountResolving = false;
        final count = (_hasShopperAccount ? 1 : 0) +
            (_sellerAccount != null ? 1 : 0) +
            (_agentApproved ? 1 : 0);
        _rolePicker = _accountFlowRequested && count > 1;
        _needsRegistration = _accountFlowRequested &&
            count == 0 &&
            _pendingClaimPlaceId == null &&
            session.requestedRegistrationRole == null &&
            session.requestedSellerCategory == null;
      });
      // A restored identity may have seller and agent accounts. Those modes
      // remain available via Switch account but cannot hijack cold launch.
      if (_pendingShopperAction != null) {
        _resumeShopperAction();
        return;
      }
      if (!_accountFlowRequested || _rolePicker || _needsRegistration) return;
      if (_pendingClaimPlaceId != null) {
        _chooseRole('seller');
        return;
      }
      if (_sellerAccount != null) {
        _chooseRole('seller');
      } else if (_agentApproved) {
        _chooseRole('agent');
      } else if (_hasShopperAccount) {
        _chooseRole('shopper');
      } else if (session.requestedSellerCategory != null) {
        _chooseRole('seller');
      } else {
        _chooseRole('shopper');
      }
    } catch (_) {
      if (mounted && session.userId == uid && session.idToken != null) {
        setState(() {
          _accountResolving = false;
          _accountResolutionError =
              stage=='ACCOUNT_TOKEN'
                ? 'Your sign-in session could not be refreshed. Please retry or sign out and sign in again. (ACCOUNT_TOKEN)'
                : stage=='ACCOUNT_SELLER'
                  ? 'Your business account could not be checked. Retry before starting a new registration. (ACCOUNT_SELLER)'
                  : stage=='ACCOUNT_DIRECTORY'?'Your accounts could not be verified. Retry before creating a business application. (ACCOUNT_DIRECTORY)'
                  : 'Your shopper profile could not be checked. Retry, continue browsing, or choose Business owner if you are registering a business. (ACCOUNT_SHOPPER)';
        });
      }
    }
  }

  void _registerAccount(String role, String? category) {
    if (role == 'seller') {
      unawaited(openTeyzaBusinessRegistration(context));
      return;
    }
    _accountFlowRequested = true;
    session.requestedRegistrationRole = role;
    session.requestedSellerCategory = category;
    if (role == 'shopper') session.requestedBusinessType = null;
    setState(() {_needsRegistration=false;_businessTypeOnly=false;});
    _chooseRole(role);
  }

  Future<void> _prepareLaunch([Future<void>? restoring]) async {
    // Draw public home after the first frame. Authentication, device location,
    // catalogue and photos are independent work, never a splash-screen gate.
    if (restoring != null) unawaited(restoring.catchError((Object _) {}));
    unawaited(load());
    try {
      await (widget.initialArea != null
              ? _restoreSavedArea()
              : restoreDeliveryProfile())
          .timeout(const Duration(seconds: 10));
    } catch (_) {
      if (mounted)
        setState(() => locationWarning =
            'Your saved area could not be loaded. Choose an area to find nearby shops.');
    }
    if (mounted && widget.enableBackgroundServices && widget.initialArea == null &&
        !session.sellerWorkspace && !_accountFlowRequested) {
      await _confirmLaunchLocation();
    }
  }

  Future<void> _confirmLaunchLocation() async {
    final choice = await showDialog<String>(context: context, builder: (ctx) => AlertDialog(
      icon: const Icon(Icons.location_on_rounded, size: 42, color: green),
      title: const Text('What is your shopping area?'),
      content: Text(area == null ? 'Confirm your current location or choose an area to find nearby shops and businesses.' : 'Are you shopping near $locationName? You can confirm this area or choose a different location.'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Not now')),
        TextButton(onPressed: () => Navigator.pop(ctx, 'manual'), child: const Text('Choose area')),
        TextButton(onPressed: () => Navigator.pop(ctx, 'gps'), child: const Text('Use my location')),
        if (area != null) FilledButton(onPressed: () => Navigator.pop(ctx, 'confirm'), child: const Text('Confirm location')),
      ],
    ));
    if (!mounted) return;
    if (choice == 'manual') await areaSheet();
    if (choice == 'gps') await useLocation();
  }

  bool get _signedIn =>
      session.userId != null &&
      session.idToken != null &&
      !session.anonymousShopper;

  void _requestShopperSignIn(_ShopperAction action,
      {Shop? chatShop, String? chatMessage}) {
    _pendingShopperAction = action;
    _pendingChatShop = chatShop;
    _pendingChatMessage = chatMessage;
    navigateToTab(4);
  }

  void _resumeShopperAction() {
    if (!mounted ||
        !_signedIn ||
        session.isBusy ||
        _pendingShopperAction == null ||
        _resumingShopperAction ||
        (widget.sellerApiFactory==null&&(widget.enableBackgroundServices||widget.sellerMobileApi!=null)&&(!_accountDirectoryKnown||_accountResolving||!_canUseShopper))) return;
    _resumingShopperAction = true;
    final uid = session.userId;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      _resumingShopperAction = false;
      if (!mounted || !_signedIn || session.userId != uid) return;
      final action = _pendingShopperAction;
      if (action == null) return;
      final chatShop = _pendingChatShop, chatMessage = _pendingChatMessage;
      _pendingChatShop = null;
      _pendingChatMessage = null;
      setState(() {
        _pendingShopperAction = null;
        _accountFlowRequested = false;
        _rolePicker = false;
        _needsRegistration = false;
        _agentMode = false;
        tab = action == _ShopperAction.checkout
            ? 2
            : action == _ShopperAction.orders
                ? 3
                : 0;
      });
      if (session.sellerWorkspace) session.useShopperWorkspace();
      switch (action) {
        case _ShopperAction.checkout:
          await requestOrder();
        case _ShopperAction.orders:
          break;
        case _ShopperAction.messages:
          if (chatShop != null) {
            chatWithShop(chatShop, message: chatMessage);
          } else {
            openInbox();
          }
        case _ShopperAction.notifications:
          await openBellNotifications();
      }
    });
  }

  String? get _signInReason => switch (_pendingShopperAction) {
        _ShopperAction.checkout => 'Sign in to checkout',
        _ShopperAction.orders => 'Sign in to see your orders',
        _ShopperAction.messages => 'Sign in to your messages',
        _ShopperAction.notifications => 'Sign in to your notifications',
        null => null,
      };

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    chatWatch?.cancel();
    catalogueWatch?.cancel();
    shopperMessageAlerts?.cancel();
    sellerPush?.dispose();
    productTabController.dispose();
    session.removeListener(workspaceChanged);
    if (widget.session == null) session.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!widget.enableBackgroundServices) return;
    if (session.sellerWorkspace) return;
    if (state == AppLifecycleState.resumed) {
      refreshUnread();
      load(silent: true);
      startCatalogueWatch();
      unawaited(reloadSponsoredAds());
      // Don't clear a shop/cart when returning from Google Maps.
      if (area == null) _restoreSavedArea();
    } else {
      catalogueWatch?.cancel();
      catalogueWatch = null;
      _sponsoredRotationTimer?.cancel();
      _sponsoredRotationTimer = null;
    }
  }

  void startCatalogueWatch() {
    catalogueWatch?.cancel();
    if (session.sellerWorkspace) return;
    catalogueWatch = Timer.periodic(const Duration(seconds: 30), (_) {
      if (!loading && !session.sellerWorkspace) load(silent: true);
    });
  }

  Future<void> refreshUnread() async {
    if (session.sellerWorkspace) return;
    try {
      final unread = await ShopperChatApi.unreadTotal(session);
      if (mounted) setState(() => unreadChats = unread);
    } catch (_) {/* Unread service unavailable; do not block shopping. */}
  }

  Future<void> restoreDeliveryProfile() async {
    if (!mounted ||
        session.sellerWorkspace ||
        _accountResolving ||
        _rolePicker ||
        _needsRegistration ||
        widget.initialArea != null) return;
    final uid = session.userId, request = ++_deliveryProfileRequest;
    ShopperDeliveryProfile? saved;
    ShopperDeviceDeliveryLocation? deviceLocation = rememberedLocation;
    try {
      // Signed-in profiles are private to their Firebase UID. A logged-out
      // device only restores the last confirmed *location*, never contact data.
      if (uid != null) {
        saved = await deliveryProfileStore.load(uid);
        if (saved == null && session.anonymousShopper)
          saved = await deliveryProfileStore.load(null);
      }
      deviceLocation =
          await deliveryProfileStore.loadDeviceLocation() ?? deviceLocation;
      if (uid == null && deviceLocation == null) {
        // Legacy guest profiles may predate the split-location store.
        // Migrate the address only, then remove cached guest contact details.
        final legacy = await deliveryProfileStore.load(null);
        if (legacy != null) {
          final location = ShopperDeviceDeliveryLocation.fromProfile(legacy);
          if (location.isValid) {
            deviceLocation = location;
            await deliveryProfileStore.saveDeviceLocation(legacy);
            await deliveryProfileStore.clear(null);
          }
        }
      }
    } catch (_) {
      /* Keep the current confirmed device location if storage fails. */
    }
    if (uid != null && session.idToken != null) {
      try {
        final result =
            await TeyzaMobileApi(session).call('shopper_profile_read');
        if (result['profile'] is Map) {
          saved = ShopperDeliveryProfile.fromJson(result['profile'] as Map);
          await deliveryProfileStore.save(uid, saved);
        } else if (saved != null) {
          // The identity is valid but the server profile was not synced yet.
          await TeyzaMobileApi(session)
              .call('shopper_profile_save', saved.toJson());
          await deliveryProfileStore.save(uid, saved);
          await deliveryProfileStore.clear(null);
        }
      } catch (_) {/* local copy works while offline */}
    }
    if (!mounted ||
        request != _deliveryProfileRequest ||
        session.userId != uid ||
        session.sellerWorkspace) return;
    if (saved != null && saved.address.trim().isNotEmpty) {
      deliveryProfile = saved;
      rememberedLocation = ShopperDeviceDeliveryLocation.fromProfile(saved);
      try {
        await deliveryProfileStore.saveDeviceLocation(saved);
      } catch (_) {
        /* Use the confirmed local location while storage is unavailable. */
      }
      if (!mounted ||
          request != _deliveryProfileRequest ||
          session.userId != uid) return;
      await chooseArea(
          Area(
              saved.area.isNotEmpty ? saved.area : saved.city,
              saved.city.isNotEmpty ? saved.city : saved.area,
              saved.latitude,
              saved.longitude),
          persist: false,
          resetNavigation: false);
      if (mounted && request == _deliveryProfileRequest)
        setState(() {
          locationName = saved!.address;
          _usingGps = false;
          locationWarning = null;
        });
      if (uid != null &&
          session.idToken != null &&
          !session.anonymousShopper &&
          (saved.displayName.trim().length < 2 ||
              saved.phone.replaceAll(RegExp(r'[^0-9]'), '').length < 9) &&
          _accountFlowRequested &&
          tab == 4 &&
          !_deliverySheetOpen) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted &&
              session.userId == uid &&
              request == _deliveryProfileRequest &&
              !_deliverySheetOpen) unawaited(promptDeliveryProfile());
        });
      }
    } else if (deviceLocation?.isValid == true) {
      // After logout do not trigger first-time address onboarding again.
      // The saved shopper's name, email and phone are not reattached.
      rememberedLocation = deviceLocation;
      deliveryProfile = null;
      await chooseArea(
          Area(
              deviceLocation!.area.isNotEmpty
                  ? deviceLocation.area
                  : deviceLocation.city,
              deviceLocation.city.isNotEmpty
                  ? deviceLocation.city
                  : deviceLocation.area,
              deviceLocation.latitude,
              deviceLocation.longitude),
          persist: false,
          resetNavigation: false);
      if (mounted && request == _deliveryProfileRequest)
        setState(() {
          locationName = deviceLocation!.address;
          _usingGps = false;
          locationWarning = null;
        });
      if (uid != null &&
          session.idToken != null &&
          !session.anonymousShopper &&
          _accountFlowRequested &&
          tab == 4 &&
          !_deliverySheetOpen) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted &&
              session.userId == uid &&
              request == _deliveryProfileRequest &&
              !_deliverySheetOpen) unawaited(promptDeliveryProfile());
        });
      }
    }
  }

  Future<void> promptDeliveryProfile() async {
    if (!mounted ||
        session.sellerWorkspace ||
        _accountResolving ||
        _rolePicker ||
        _needsRegistration ||
        _deliverySheetOpen) return;
    _deliverySheetOpen = true;
    final uid = session.userId;
    try {
      final loc = rememberedLocation;
      final initial = deliveryProfile ??
          (uid != null && !session.anonymousShopper && loc != null
              ? ShopperDeliveryProfile(
                  address: loc.address,
                  area: loc.area,
                  city: loc.city,
                  displayName: session.name ?? '',
                  email: session.email ?? '',
                  phone: session.phoneNumber ?? '',
                  latitude: loc.latitude,
                  longitude: loc.longitude)
              : null);
      final profile = await showModalBottomSheet<ShopperDeliveryProfile>(
          context: context,
          isScrollControlled: true,
          useSafeArea: true,
          backgroundColor: Colors.white,
          showDragHandle: true,
          builder: (_) =>
              ShopperDeliveryProfileSheet(session: session, initial: initial));
      if (profile == null || !mounted || uid != session.userId) return;
      // Browsing only needs a locally stored location, not a registered account.
      rememberedLocation = ShopperDeviceDeliveryLocation.fromProfile(profile);
      try {
        await deliveryProfileStore.saveDeviceLocation(profile);
      } catch (_) {
        if (mounted)
          setState(() => deliveryProfileWarning =
              'Could not save this address on this phone.');
      }
      if (uid != null && !session.anonymousShopper) {
        await deliveryProfileStore.save(uid, profile);
        if (profile.displayName.trim().isNotEmpty &&
            profile.phone.trim().isNotEmpty) {
          try {
            await TeyzaMobileApi(session)
                .call('shopper_profile_save', profile.toJson());
          } catch (_) {
            if (mounted)
              setState(() => deliveryProfileWarning =
                  'Address saved on this phone. Account sync will retry.');
          }
        }
      }
      if (!mounted || uid != session.userId) return;
      deliveryProfile = profile;
      ++_deliveryProfileRequest;
      await chooseArea(
          Area(
              profile.area.isNotEmpty ? profile.area : profile.city,
              profile.city.isNotEmpty ? profile.city : profile.area,
              profile.latitude,
              profile.longitude),
          persist: false);
      if (mounted)
        setState(() {
          locationName = profile.address;
          _usingGps = false;
          locationWarning = null;
        });
    } finally {
      _deliverySheetOpen = false;
    }
  }

  Future<void> _restoreSavedArea() async {
    if (session.sellerWorkspace) return;
    if (widget.initialArea != null) {
      await chooseArea(widget.initialArea!,
          persist: false, resetNavigation: false);
    }
    // On a real device, first ask for the saved delivery street address.
    // GPS is optional: never override a previously saved delivery destination
    // with the device's current position when reopening the app.
  }

  Future<void> setDiscoveryType(String type) async {
    if (type != 'spaza' && type != 'variety' && type != 'wholesale') return;
    if (discoveryType == type) {
      if (mounted) setState(() => sellerFilter = type);
      return;
    }
    setState(() {
      discoveryType = type;
      sellerFilter = type;
      widerSearch = false;
      showAllShops = false;
      online = [];
      directorySelected = null;
      search = '';
      category = 'All';
    });
    await reloadOnline();
  }

  Future<void> selectSellerFilter(String type) async {
    if (type == 'all') {
      if (discoveryType != 'spaza') await setDiscoveryType('spaza');
      if (mounted) setState(() => sellerFilter = 'all');
    } else {
      await setDiscoveryType(type);
    }
  }


  // Do not request all business/wholesale map searches at app startup.
  // Reuse Home's existing area results, and fetch wholesale only on demand.
  Future<void> reloadDiscoverDirectories({bool refresh = false}) async {
    if (!mounted || session.sellerWorkspace) return;
    final chosen = area;
    if (chosen == null) return;
    final areaKey = '${chosen.lat},${chosen.lng}';
    if (!refresh && (_loadingDiscoverDirectories || _discoverAreaKey == areaKey)) return;
    final serial = ++_discoverDirectorySerial;
    setState(() {
      if (_discoverAreaKey != areaKey) _discoverWholesaleDirectory = [];
      _loadingDiscoverDirectories = true;
    });
    try {
      final results = await (widget.directoryLoader != null
          ? widget.directoryLoader!(chosen, 'wholesale', 40)
          : findOnlineShops(area: chosen.label, latitude: chosen.lat,
              longitude: chosen.lng, category: 'wholesale', radiusKm: 40))
          .timeout(const Duration(seconds: 30));
      if (!mounted || serial != _discoverDirectorySerial) return;
      setState(() {
        if (area?.lat == chosen.lat && area?.lng == chosen.lng) {
          _discoverWholesaleDirectory = results
              .where((e) => teyzaMatchesShopCategory(e, 'wholesale')).toList();
          _discoverAreaKey = areaKey;
        }
        _loadingDiscoverDirectories = false;
      });
    } catch (_) {
      if (!mounted || serial != _discoverDirectorySerial) return;
      setState(() => _loadingDiscoverDirectories = false);
    }
  }

  String _merchantGroup(Shop shop) => teyzaDiscoveryGroup(
    shopCategory: shop.shopCategory, businessType: shop.businessType,
    name: shop.name);

  String _listingGroup(NearbyListing item) => teyzaDiscoveryGroup(
    shopCategory: item.merchant?.shopCategory ??
        item.directory?.shopCategory ?? 'variety',
    businessType: item.merchant?.businessType ?? '',
    name: item.name, placeTypes: item.directory?.types ?? const []);

  List<NearbyListing> get _marketplaceListings {
    if (area == null) return const <NearbyListing>[];
    final key = '${area!.lat},${area!.lng}';
    final places = [
      ...(_homeSpazaAreaKey == key ? _homeSpazaDirectory : <OnlineShop>[]),
      ...(_otherBusinessesAreaKey == key ? otherBusinesses : <OnlineShop>[]),
      ...(_discoverAreaKey == key ? _discoverWholesaleDirectory : <OnlineShop>[]),
      ...(_onlineAreaKey == key ? online : <OnlineShop>[]),
    ];
    final unique = <String, OnlineShop>{};
    for (final place in places) {
      if (!teyzaMatchesShopCategory(place, place.shopCategory) &&
          !(place.shopCategory == 'spaza' && place.origin == 'openstreetmap' &&
            place.categorizationVerified && !teyzaIsLargeRetailer(place.name))) continue;
      final id = place.origin == 'google_places' && place.placeId.isNotEmpty
          ? 'google:' + place.placeId : place.origin + ':' + place.id;
      unique[id] = place;
    }
    final merchants = live.where((shop) => shopMatchesArea(shop, area,
      radiusKm: _merchantGroup(shop) == 'spaza' ? 22.0 : 40.0)).toList();
    return mergeNearbyListings(merchants, unique.values.toList(), area: area);
  }

  List<DiscoverBusiness> get discoverBusinesses => [
    for (final item in _marketplaceListings)
      DiscoverBusiness(
        id: item.merchant != null
          ? 'teyza-' + item.merchant!.id : item.directory!.id,
        name: item.name,
        area: item.merchant?.area ?? item.directory?.area ?? '',
        shopCategory: item.merchant?.shopCategory ??
            item.directory?.shopCategory ?? 'variety',
        businessType: item.merchant?.businessType ?? '',
        placeTypes: item.directory?.types ?? const [],
        details: [
          item.merchant?.address ?? item.directory?.address ?? '',
          if (item.merchant != null && item.merchant!.shopCategory != 'wholesale') ...[
            for (final product in item.merchant!.rangeProducts)
              '${product.name} ${product.category}',
            for (final service in item.merchant!.serviceHighlights)
              '${service['name'] ?? ''} ${service['type'] ?? ''}',
          ],
        ].join(' '),
        origin: item.merchant != null ? 'teyza' : item.directory?.origin ?? '',
        verified: item.merchant?.identityVerified == true,
        onOpen: () => item.merchant != null
          ? openShop(item.merchant!) : selectDirectory(item.directory!),
      ),
  ];

  Future<void> refreshDiscoverBusinesses() async {
    await Future.wait<void>([
      load(silent: true), reloadOnline(), reloadOtherBusinesses(),
      if (_discoverSection == 'businesses' && _discoverGroup == 'wholesale')
        reloadDiscoverDirectories(refresh: true),
    ]);
  }

  Future<void> reloadOtherBusinesses() async {
    if (!mounted || session.sellerWorkspace) return;
    final currentArea = area;
    final serial = ++_otherBusinessRequestSerial;
    if (currentArea == null) {
      setState(() {
        otherBusinesses = [];
        _otherBusinessesAreaKey = null;
        loadingOtherBusinesses = false;
        otherBusinessesWarning = null;
      });
      return;
    }
    setState(() {
      otherBusinesses = [];
      loadingOtherBusinesses = true;
      otherBusinessesWarning = null;
    });
    try {
      final businesses = widget.directoryLoader != null
          ? await widget.directoryLoader!(currentArea, 'variety', 40)
              .timeout(const Duration(seconds: 15))
          : await findOnlineShops(
                  area: currentArea.label,
                  latitude: currentArea.lat,
                  longitude: currentArea.lng,
                  category: 'variety',
                  radiusKm: 40)
              .timeout(const Duration(seconds: 15));
      if (!mounted || serial != _otherBusinessRequestSerial) return;
      setState(() {
        otherBusinesses = businesses
            .where((place) => teyzaMatchesShopCategory(place, 'variety'))
            .toList();
        _otherBusinessesAreaKey = '${currentArea.lat},${currentArea.lng}';
        loadingOtherBusinesses = false;
      });
    } catch (_) {
      if (!mounted || serial != _otherBusinessRequestSerial) return;
      setState(() {
        loadingOtherBusinesses = false;
        otherBusinessesWarning =
            'Could not refresh nearby businesses. Check your connection or change area.';
      });
    }
  }

  Future<void> reloadOnline() async {
    if (session.sellerWorkspace) return;
    if (!mounted) return;
    final requestSerial = ++_onlineRequestSerial;
    setState(() {
      loadingOnline = true;
      onlineWarning = null;
    });
    try {
      if (area == null) {
        if (mounted)
          setState(() {
            loadingOnline = false;
            online = [];
            _onlineAreaKey = null;
            _homeSpazaDirectory = [];
            _homeSpazaAreaKey = null;
          });
        return;
      }
      final chosenType = discoveryType;
      final areaKey = '${area!.lat},${area!.lng}';
      final places = widget.directoryLoader != null
          ? await widget.directoryLoader!(area!, chosenType, searchRadiusKm)
              .timeout(const Duration(seconds: 15))
          : await findOnlineShops(
                  area: area?.label ?? '',
                  latitude: area?.lat,
                  longitude: area?.lng,
                  category: chosenType,
                  radiusKm: searchRadiusKm)
              .timeout(const Duration(seconds: 15));
      if (requestSerial != _onlineRequestSerial) return;
      if (!mounted) return;
      setState(() {
        online = places;
        _onlineAreaKey = areaKey;
        loadingOnline = false;
        if (chosenType == 'spaza') {
          _homeSpazaDirectory = places
              .where((s) =>
                  s.shopCategory == 'spaza' &&
                  (teyzaMatchesShopCategory(s, 'spaza') ||
                      (s.origin == 'openstreetmap' &&
                          s.categorizationVerified &&
                          !teyzaIsLargeRetailer(s.name))))
              .toList();
          _homeSpazaAreaKey = areaKey;
        }
      });
    } catch (_) {
      if (!mounted || requestSerial != _onlineRequestSerial) return;
      setState(() {
        loadingOnline = false;
        onlineWarning =
            'Could not refresh nearby shops. Check your connection or change area.';
      });
    }
  }

  Future<void> load({bool silent = false}) async {
    if (!mounted || session.sellerWorkspace) return;
    final request = ++_catalogueRequest;
    setState(() {
      if (!silent) loading = true;
      catalogueError = null;
    });
    try {
      final next = await (widget.catalogueLoader != null
              ? widget.catalogueLoader!()
              : fetchCatalogue())
          .timeout(const Duration(seconds: 15));
      if (!mounted || request != _catalogueRequest) return;
      var basketChanged = false;
      setState(() {
        live = next;
        loading = false;
        if (selected != null) {
          final matches = next.where((s) => s.id == selected!.id);
          selected = matches.isEmpty ? null : matches.first;
        }
        if (basketShop != null) {
          final matches = next.where((s) => s.id == basketShop!.id);
          final current = matches.isEmpty ? null : matches.first;
          for (final id in cart.keys.toList()) {
            final updated =
                current?.products.where((p) => p.id == id).toList() ??
                    <Product>[];
            final previous =
                basketShop!.products.where((p) => p.id == id).toList();
            if (updated.isEmpty ||
                !updated.first.inStock ||
                updated.first.stock == 0) {
              cart.remove(id);
              basketChanged = true;
            } else {
              if ((cart[id] ?? 0) > updated.first.stock) {
                cart[id] = updated.first.stock;
                basketChanged = true;
              }
              if (previous.isNotEmpty &&
                  previous.first.priceCents != updated.first.priceCents)
                basketChanged = true;
            }
          }
          basketShop = cart.isEmpty ? null : current;
        }
      });
      if (basketChanged)
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text(
                'Your basket was updated to the shop’s current prices and availability.')));
    } catch (_) {
      if (!mounted || request != _catalogueRequest) return;
      setState(() {
        loading = false;
        catalogueError = 'Published Teyza stock could not refresh. Nearby directory listings use a separate service.';
      });
    }
  }

  Future<void> useLocation({bool askPermission = true}) async {
    if (session.sellerWorkspace) return;
    setState(() {
      geolocating = true;
      locationWarning = null;
    });
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        throw const FormatException(
            'Location is turned off. Enable GPS or choose your area.');
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied && askPermission) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        throw const FormatException(
            'Location permission not granted. Choose your area manually.');
      }
      final position = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(
              accuracy: LocationAccuracy.medium,
              timeLimit: Duration(seconds: 15)));
      // GPS distances are exact for this position. Names are approximate and
      // are never sent to a third-party reverse-geocoding provider.
      Area? nearbyName;
      var shortestKm = 30.0;
      for (final candidate in areas) {
        final d = km(position.latitude, position.longitude, candidate.lat,
            candidate.lng);
        if (d < shortestKm) {
          shortestKm = d;
          nearbyName = candidate;
        }
      }
      var placeName = nearbyName?.label ?? 'My current area';
      var city = nearbyName?.city ?? '';
      // Android's geocoder provides suburb/locality when available.
      // Manual area selection remains available if it is inaccurate.
      try {
        final marks = await placemarkFromCoordinates(
            position.latitude, position.longitude);
        if (marks.isNotEmpty) {
          final mark = marks.first;
          final neighbourhood = (mark.subLocality?.trim().isNotEmpty == true
              ? mark.subLocality
              : mark.locality);
          if (neighbourhood != null && neighbourhood.trim().isNotEmpty) {
            placeName = neighbourhood.trim();
          }
          city = mark.locality?.trim() ?? city;
        }
      } catch (_) {/* Fall back to approximate built-in area names. */}
      if (!mounted) return;
      setState(() {
        area = Area(placeName, city, position.latitude, position.longitude);
        locationName = placeName;
        _usingGps = true;
        _currentLocationDetail = placeName +
            (city.isNotEmpty && city != placeName ? ', ' + city : '');
        selected = null;
        directorySelected = null;
        search = '';
      });
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('teyza_selected_area', 'gps');
      await Future.wait<void>([
        reloadOnline(), reloadOtherBusinesses(),
        reloadSponsoredAds(),
      ]);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        locationWarning = e is FormatException
            ? e.message
            : 'Could not find your area. Choose it manually.';
      });
    } finally {
      if (mounted) setState(() => geolocating = false);
    }
  }

  List<Map<String, dynamic>> get _eligibleHomeAds =>
      teyzaHomeEligibleAds(sponsoredAds, DateTime.now());

  void _syncSponsoredRotationTimer() {
    if (_eligibleHomeAds.length < 2) {
      _sponsoredRotationTimer?.cancel();
      _sponsoredRotationTimer = null;
      _sponsoredIndex = 0;
      return;
    }
    _sponsoredRotationTimer ??= Timer.periodic(
        teyzaHomeAdRotationInterval, (_) => unawaited(_advanceSponsoredAd()));
  }

  Future<void> _advanceSponsoredAd() async {
    if (_sponsoredRotationInProgress || !mounted) return;
    _sponsoredRotationInProgress = true;
    try {
      final before = _eligibleHomeAds;
      final currentId =
          before.isEmpty ? null : before[_sponsoredIndex % before.length]['id'];
      // Server checks approval, verified Paystack payment, expiry, seller
      // publication and the current shopper's advertising radius on every tick.
      await reloadSponsoredAds();
      if (!mounted) return;
      final after = _eligibleHomeAds;
      setState(() {
        final previous = after.indexWhere((ad) => ad['id'] == currentId);
        _sponsoredIndex = after.isEmpty
            ? 0
            : teyzaNextHomeAdIndex(previous < 0 ? -1 : previous, after.length);
      });
    } finally {
      _sponsoredRotationInProgress = false;
    }
  }

  Future<void> reloadSponsoredAds() async {
    final chosen = area, request = ++_sponsoredRequestSerial;
    if (chosen == null ||
        widget.catalogueLoader != null ||
        widget.directoryLoader != null) {
      _sponsoredRotationTimer?.cancel();
      _sponsoredRotationTimer = null;
      if (mounted)
        setState(() {
          sponsoredAds = [];
          _sponsoredIndex = 0;
        });
      return;
    }
    try {
      final endpoint = Uri.parse(teyzaMobileEndpoint).replace(queryParameters: {
        'featuredAds': '1',
        'latitude': chosen.lat.toString(),
        'longitude': chosen.lng.toString()
      });
      final response =
          await http.get(endpoint).timeout(const Duration(seconds: 12));
      if (!mounted || request != _sponsoredRequestSerial) return;
      if (response.statusCode != 200)
        throw const FormatException('Sponsored ads unavailable');
      final decoded = jsonDecode(response.body);
      if (decoded is! Map || decoded['ok'] != true || decoded['ads'] is! List)
        throw const FormatException('Sponsored ads response invalid');
      final valid = teyzaHomeEligibleAds(
          (decoded['ads'] as List)
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList(),
          DateTime.now());
      final previous = _eligibleHomeAds;
      final previousId = previous.isEmpty
          ? null
          : previous[_sponsoredIndex % previous.length]['id'];
      setState(() {
        sponsoredAds = valid;
        final previousPosition =
            valid.indexWhere((ad) => ad['id'] == previousId);
        _sponsoredIndex = previousPosition >= 0 ? previousPosition : 0;
      });
      _syncSponsoredRotationTimer();
    } catch (_) {
      if (mounted && request == _sponsoredRequestSerial) {
        _sponsoredRotationTimer?.cancel();
        _sponsoredRotationTimer = null;
        setState(() {
          sponsoredAds = [];
          _sponsoredIndex = 0;
        });
      }
    }
  }

  Future<void> chooseArea(Area choice,
      {bool persist = true, bool resetNavigation = true}) async {
    setState(() {
      area = choice;
      locationName = choice.label;
      _usingGps = false;
      _currentLocationDetail = '';
      locationWarning = null;
      widerSearch = false;
      if (resetNavigation) {
        selected = null;
        directorySelected = null;
        search = '';
        tab = 0;
      }
    });
    if (persist) {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('teyza_selected_area', choice.label);
    }
    final discovery = Future.wait<void>([
      reloadOnline(), reloadOtherBusinesses(),
      reloadSponsoredAds(),
    ]);
    if (resetNavigation) {
      await discovery;
    } else {
      unawaited(discovery);
    }
  }

  Future<void> areaSheet() async {
    if (widget.initialArea == null) {
      await promptDeliveryProfile();
      return;
    }
    await showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        isScrollControlled: true,
        useSafeArea: true,
        backgroundColor: pale,
        builder: (sheetContext) => FractionallySizedBox(
            heightFactor: .91,
            child: _NearbySpazaPicker(
              initialArea: area,
              initialOnline: online,
              initialMerchants: nearbyReal,
              initialType: discoveryType,
              initialError: onlineWarning,
              initialLoading: loadingOnline,
              onLocate: () async {
                await useLocation();
                return (
                  area: area,
                  places: online,
                  merchants: nearbyReal,
                  error: locationWarning ?? onlineWarning,
                  category: discoveryType
                );
              },
              onChooseArea: (choice) async {
                await chooseArea(choice);
                return (
                  area: area,
                  places: online,
                  merchants: nearbyReal,
                  error: onlineWarning,
                  category: discoveryType
                );
              },
              onChooseCategory: (value) async {
                await setDiscoveryType(value);
                return (
                  area: area,
                  places: online,
                  merchants: nearbyReal,
                  error: onlineWarning,
                  category: discoveryType
                );
              },
              onRefresh: () async {
                await reloadOnline();
                return (
                  area: area,
                  places: online,
                  merchants: nearbyReal,
                  error: onlineWarning,
                  category: discoveryType
                );
              },
              onOpenOnline: (shop) {
                Navigator.of(sheetContext).pop();
                selectDirectory(shop);
              },
              onOpenMerchant: (shop) {
                Navigator.of(sheetContext).pop();
                openShop(shop);
              },
            )));
  }

  double? distance(Shop shop) {
    if (area == null || shop.latitude == null || shop.longitude == null)
      return null;
    return km(area!.lat, area!.lng, shop.latitude!, shop.longitude!);
  }

  List<Shop> get nearbyReal {
    final filtered = live
        .where((shop) =>
            shopMatchesArea(shop, area, radiusKm: searchRadiusKm.toDouble()))
        .toList();
    filtered.sort((a, b) {
      if (a.sponsored != b.sponsored) return a.sponsored ? -1 : 1;
      return (distance(a) ?? double.infinity)
          .compareTo(distance(b) ?? double.infinity);
    });
    return filtered;
  }

  List<Shop> get nearbySellers {
    if (area == null) return [];
    final q = search.trim().toLowerCase();
    return nearbyReal
        .where((shop) =>
            (sellerFilter == 'all' || shop.shopCategory == sellerFilter) &&
            (q.isEmpty ||
                (shop.name + ' ' + shop.area).toLowerCase().contains(q)))
        .toList();
  }

  List<OnlineShop> get displayedOnline {
    final q = search.toLowerCase().trim();
    final places = online
        .where((place) =>
            q.isEmpty ||
            (place.name + ' ' + place.area + ' ' + place.address)
                .toLowerCase()
                .contains(q))
        .toList();
    if (area != null) {
      double d(OnlineShop p) => p.lat == null || p.lng == null
          ? double.infinity
          : km(area!.lat, area!.lng, p.lat!, p.lng!);
      places.sort((a, b) => d(a).compareTo(d(b)));
    }
    return places;
  }

  Widget onlineProviderLabel(OnlineShop shop) => shop.origin == 'google_places'
      ? const Text('Google Maps',
          style: TextStyle(
              fontSize: 12,
              color: Color(0xFF5E5E5E),
              fontWeight: FontWeight.w400))
      : Text(
          shop.origin == 'openstreetmap'
              ? 'OpenStreetMap · Public listing'
              : shop.origin == 'overture_maps'
                  ? 'Overture Maps · Public listing'
                  : 'Public directory listing',
          style: const TextStyle(color: muted, fontSize: 12));

  Widget onlinePhoto(OnlineShop shop, {double width = 86, double height = 86}) {
    final placeholder = SizedBox(
        width: width,
        height: height,
        child: SvgPicture.asset('assets/illustrations/shop-front.svg',
            width: width, height: height, fit: BoxFit.cover));
    final src = shop.displayPhotoUrl;
    return ClipRRect(
        borderRadius: BorderRadius.circular(17),
        child: src == null
            ? placeholder
            : Image.network(src,
                width: width,
                height: height,
                fit: BoxFit.cover,
                gaplessPlayback: true,
                errorBuilder: (_, __, ___) => placeholder,
                loadingBuilder: (context, child, progress) =>
                    progress == null ? child : placeholder));
  }

  Widget _serviceRow(IconData icon, String label, bool? available,
          {String? detail}) =>
      Container(
          key: ValueKey('shop-service-$label'),
          padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 14),
          margin: const EdgeInsets.only(bottom: 8),
          decoration: BoxDecoration(
              color: Colors.white, borderRadius: BorderRadius.circular(16)),
          child: LayoutBuilder(builder: (context, constraints) {
            final status = Text(
                available == true
                    ? (detail ?? 'Available')
                    : available == false
                        ? 'Not offered'
                        : 'Not confirmed',
                style: TextStyle(
                    fontSize: 13, color: available == true ? green : muted));
            return Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Icon(icon, color: const Color(0xFF3BB77E), size: 25),
                  const SizedBox(width: 14),
                  Expanded(
                      child: constraints.maxWidth < 290 ||
                              MediaQuery.textScalerOf(context).scale(1) > 1.4
                          ? Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                  Text(label,
                                      style: const TextStyle(
                                          fontSize: 16,
                                          fontWeight: FontWeight.w800)),
                                  const SizedBox(height: 4),
                                  status
                                ])
                          : Row(children: [
                              Expanded(
                                  flex: 5,
                                  child: Text(label,
                                      style: const TextStyle(
                                          fontSize: 16,
                                          fontWeight: FontWeight.w800))),
                              const SizedBox(width: 12),
                              Expanded(flex: 4, child: status)
                            ]))
                ]);
          }));

  Widget onlineServices(OnlineShop shop) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        section('Shop services',
            subtitle: 'Ask the owner to confirm these options'),
        _serviceRow(Icons.credit_card_outlined, 'Pay by card', null),
        _serviceRow(Icons.account_balance_wallet_outlined, 'Cashback', null),
        _serviceRow(Icons.local_shipping_outlined, 'Delivery', null),
        _serviceRow(Icons.shopping_bag_outlined, 'Collection', null),
      ]);

  Widget merchantServices(Shop shop) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        section('Shop services',
            subtitle: 'Information published by the merchant'),
        _serviceRow(
            Icons.credit_card_outlined, 'Card at the shop', shop.acceptsCard,
            detail: 'No extra charge'),
        _serviceRow(
            Icons.account_balance_wallet_outlined, 'Cashback', shop.cashback),
        _serviceRow(Icons.local_shipping_outlined, 'Delivery', shop.delivery,
            detail: shop.deliveryFeeCents == 0
                ? 'Free delivery'
                : money(shop.deliveryFeeCents)),
        if (shop.cashDiscountPercent == 10)
          _serviceRow(Icons.savings_outlined, 'Cash discount', true,
              detail: '10% off items'),
        _serviceRow(Icons.shopping_bag_outlined, 'Collection', shop.pickup),
        _serviceRow(Icons.chat_bubble_outline, 'Live chat', shop.liveChat),
      ]);

  Widget merchantTrust(Shop shop) => Wrap(spacing: 8, runSpacing: 4, children: [
        if (shop.sponsored)
          const Chip(
              avatar: Icon(Icons.campaign_rounded,
                  color: Color(0xFF7E5000), size: 17),
              label: Text('Promoted · 7 days')),
        if (shop.identityVerified)
          const Chip(
              avatar: Icon(Icons.verified, color: green, size: 17),
              label: Text('Teyza Verified')),
        Chip(
            avatar: const Icon(Icons.star_rounded,
                color: Color(0xFFB57800), size: 18),
            label: Text(shop.ratingCount > 0 && shop.rating != null
                ? '${shop.rating!.toStringAsFixed(1)} (${shop.ratingCount}) · Teyza orders'
                : 'No ratings yet')),
      ]);

  Future<void> contactListing({Shop? merchant, OnlineShop? directory}) async {
    final linked =
        merchant ?? (directory == null ? null : verifiedMerchantFor(directory));
    // Verified Teyza owners can receive in-app messages. Public map entries
    // are discovery-only and must never pretend to support Teyza chat.
    if (linked != null &&
        linked.identityVerified &&
        linked.liveChat &&
        ShopperChatApi.isTeyzaShop(linked.id)) {
      chatWithShop(linked);
      return;
    }
    var number = linked?.phone ?? directory?.phone ?? '';
    if (number.isEmpty &&
        directory != null &&
        directory.origin == 'overture_maps' &&
        directory.placeId.isNotEmpty) {
      // Read a missing public phone from the independent listing.
      number = await teyzaBusinessContact(directory.placeId);
    }
    if (!mounted) return;
    if (number.isNotEmpty) {
      await contactBusiness(number);
      return;
    }
    if (linked != null)
      openShop(linked);
    else if (directory != null) selectDirectory(directory);
    if (mounted)
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text(
              'No public phone number is available. View the business details or directions.')));
  }

  Widget onlineTile(OnlineShop place) => Card(
      color: Colors.white,
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      margin: const EdgeInsets.only(bottom: 10),
      child: InkWell(
          borderRadius: BorderRadius.circular(20),
          onTap: () => selectDirectory(place),
          child: Padding(
              padding: const EdgeInsets.all(11),
              child: Row(children: [
                onlinePhoto(place, width: 94, height: 91),
                const SizedBox(width: 13),
                Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      Text(place.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w900,
                              color: ink)),
                      const SizedBox(height: 4),
                      if (place.rating != null)
                        Padding(
                            padding: const EdgeInsets.only(bottom: 4),
                            child: shopFacts(place)),
                      Text(
                          place.address.isNotEmpty ? place.address : place.area,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 11, color: muted)),
                      const SizedBox(height: 7),
                      Row(children: [
                        const Icon(Icons.place_outlined,
                            color: green, size: 14),
                        const SizedBox(width: 3),
                        Text(
                            area != null &&
                                    place.lat != null &&
                                    place.lng != null
                                ? km(area!.lat, area!.lng, place.lat!,
                                            place.lng!)
                                        .toStringAsFixed(1) +
                                    ' km away'
                                : 'Public map listing',
                            style: const TextStyle(
                                fontSize: 11,
                                color: green,
                                fontWeight: FontWeight.w700))
                      ]),
                      const SizedBox(height: 8),
                      FilledButton(
                          onPressed: () => selectDirectory(place),
                          child: Text(teyzaListingAction(place.shopCategory))),
                      if (place.phone.isNotEmpty)
                        TextButton.icon(
                            onPressed: () => contactBusiness(place.phone),
                            icon: const Icon(Icons.phone_outlined, size: 15),
                            label: Text('Call ' + place.phone)),
                      if (place.hasPhoto && place.photoAttributions.isNotEmpty)
                        Text(
                            'Photo: ' +
                                (place.photoAttributions.first['name'] ??
                                    'Google contributor'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 10, color: muted))
                    ])),
                const Icon(Icons.chevron_right_rounded, color: green, size: 23)
              ]))));

  List<Shop> get displayShops {
    final q = search.toLowerCase().trim();
    return nearbyReal
        .where((shop) =>
            (shop.shopCategory == discoveryType) &&
            (q.isEmpty ||
                (shop.name +
                        ' ' +
                        shop.area +
                        ' ' +
                        shop.rangeProducts.map((p) => p.name).join(' '))
                    .toLowerCase()
                    .contains(q)))
        .toList();
  }

  List<ShopProduct> get allPublishedProducts => [
        for (final shop in nearbyReal)
          if (sellerFilter == 'all' || shop.shopCategory == sellerFilter)
            for (final p in shop.rangeProducts)
              if (p.priceCents > 0) ShopProduct(shop, p)
      ];
  List<ShopProduct> get featured {
    return discoverShopProducts(nearbyReal,
        type: discoveryType, category: category, query: search);
  }

  List<Product> get basketItems =>
      basketShop?.products.where((p) => (cart[p.id] ?? 0) > 0).toList() ?? [];
  int get count => cart.values.fold(0, (a, b) => a + b);
  int get total =>
      basketItems.fold(0, (v, p) => v + p.priceCents * (cart[p.id] ?? 0));
  bool _merchantCanShop(Shop? shop) => catalogueError == null && shop?.canShop == true;
  bool canAddFromShop(Shop shop, Product product) =>
      catalogueError == null &&
      shop.shopCategory == 'spaza' &&
      shop.onlineOrdersEnabled &&
      shop.onlineOrdersReady &&
      (shop.pickup || shop.delivery) &&
      shop.products.any((p) =>
          p.id == product.id && p.priceCents > 0 && p.stock > 0 && p.inStock);
  Future<void> quantityForShop(Shop source, Product product, int delta) async {
    if (delta < 0 && basketShop?.id != source.id) return;
    if (delta > 0 && !canAddFromShop(source, product)) return;
    if (delta > 0 && basketShop?.id != source.id && cart.isNotEmpty) {
      final replace = await showDialog<bool>(
          context: context,
          builder: (dialogContext) => AlertDialog(
                  title: const Text('Start a new basket?'),
                  content: Text('Your basket has items from ' +
                      basketShop!.name +
                      '. Start a new basket with ' +
                      source.name +
                      '?'),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(dialogContext, false),
                        child: const Text('Keep basket')),
                    FilledButton(
                        onPressed: () => Navigator.pop(dialogContext, true),
                        child: const Text('Start new basket'))
                  ]));
      if (replace != true || !mounted) return;
    }
    if (!mounted) return;
    // The catalogue can refresh while the confirmation dialog is open.
    final matches = live.where((shop) => shop.id == source.id).toList();
    if (matches.isEmpty) return;
    final current = matches.first;
    if (delta > 0 && !canAddFromShop(current, product)) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('This item is no longer available from that shop.')));
      return;
    }
    final products = current.products.where((p) => p.id == product.id).toList();
    if (products.isEmpty) return;
    final currentProduct = products.first;
    setState(() {
      if (delta > 0) {
        if (basketShop?.id != current.id) cart.clear();
        basketShop = current;
      }
      final next = (cart[currentProduct.id] ?? 0) + delta;
      if (next <= 0)
        cart.remove(currentProduct.id);
      else if (next <= currentProduct.stock) cart[currentProduct.id] = next;
      if (cart.isEmpty) basketShop = null;
    });
  }

  void _rememberDetailOrigin() {
    if (selected != null || directorySelected != null) return;
    _detailOriginDiscoveryType = discoveryType;
    _detailOriginTab = tab;
    _detailOriginSaved = true;
  }

  bool get _canNavigateBack =>
      selected != null ||
      directorySelected != null ||
      showAllSellers ||
      showAllShops ||
      tab != 0;
  void _navigateBack() {
    if (selected != null || directorySelected != null) {
      // Discover remembers its category. Home-origin details return Home.
      final priorType = _detailOriginDiscoveryType;
      final restoreType = _detailOriginSaved && discoveryType != priorType;
      setState(() {
        selected = null;
        directorySelected = null;
        selectedDirectoryPhone = null;
        ++_directoryContactRequest;
        tab = _detailOriginSaved && _detailOriginTab == 5 ? 5 : 0;
        showAllShops = false;
        showAllSellers = false;
        search = '';
        category = 'All';
        shopProductSearch = '';
        if (restoreType) discoveryType = priorType;
        _detailOriginSaved = false;
      });
      if (restoreType) unawaited(reloadOnline());
      return;
    }
    if (tab == 4 && _accountPanelKey.currentState?.backToRoleChoice() == true)
      return;
    if (tab == 4) {
      _pendingShopperAction = null;
      _pendingChatShop = null;
      _pendingChatMessage = null;
      _accountFlowRequested = false;
    }
    if (tab == 5 && _discoverPageKey.currentState?.backToCategories() == true)
      return;
    if (showAllSellers || showAllShops) {
      setState(() {
        showAllSellers = false;
        showAllShops = false;
        search = '';
      });
      return;
    }
    if (tab != 0) {
      final previous = _previousRootTab != tab ? _previousRootTab : 0;
      setState(() {
        tab = previous;
        _previousRootTab = 0;
        selected = null;
        directorySelected = null;
        showAllShops = false;
        showAllSellers = false;
      });
    }
  }

  void openShop(Shop shop) {
    _rememberDetailOrigin();
    final changed = discoveryType != shop.shopCategory;
    setState(() {
      shopProductSearch = '';
      _showShopCatalogue = false;
      selected = shop;
      directorySelected = null;
      showAllShops = true;
      showAllSellers = false;
      search = '';
      category = 'All';
      discoveryType = shop.shopCategory;
      tab = 1;
      if (changed) online = [];
    });
    if (changed) unawaited(reloadOnline());
    // Recheck the public catalogue when opening a shop: its published stock
    // can change after the last background directory refresh.
    unawaited(load(silent: true));
  }

  void selectDirectory(OnlineShop shop) {
    _rememberDetailOrigin();
    final request = ++_directoryContactRequest;
    final changed = discoveryType != shop.shopCategory;
    setState(() {
      directorySelected = shop;
      selected = null;
      showAllShops = true;
      showAllSellers = false;
      search = '';
      discoveryType = shop.shopCategory;
      tab = 0;
      selectedDirectoryPhone = shop.phone;
      if (changed) online = [];
    });
    if (changed) unawaited(reloadOnline());
    if (shop.origin == 'overture_maps' && shop.phone.isEmpty && shop.placeId.isNotEmpty) {
      teyzaBusinessContact(shop.placeId).then((phone) {
        if (mounted &&
            request == _directoryContactRequest &&
            directorySelected?.id == shop.id)
          setState(() => selectedDirectoryPhone = phone);
      });
    }
  }

  void backToCategory(String type) {
    final changed = discoveryType != type;
    setState(() {
      directorySelected = null;
      selected = null;
      selectedDirectoryPhone = null;
      tab = 0;
      showAllShops = true;
      showAllSellers = false;
      search = '';
      discoveryType = type;
      sellerFilter = type;
      if (changed) online = [];
    });
    if (changed) unawaited(reloadOnline());
  }

  Widget photo(String url,
      {double size = 92, IconData icon = Icons.storefront_outlined}) {
    final catalogueKey = cataloguePhotoKey(url);
    if (catalogueKey != null)
      return ClipRRect(
          borderRadius: BorderRadius.circular(14),
          child: ColoredBox(
              color: Colors.white,
              child: CataloguePhoto(photoKey: catalogueKey, size: size)));
    final isProduct =
        icon == Icons.shopping_bag || icon == Icons.shopping_bag_outlined;
    final placeholder = SvgPicture.asset(
        isProduct
            ? 'assets/illustrations/grocery-basket.svg'
            : 'assets/illustrations/shop-front.svg',
        width: size,
        height: size,
        fit: BoxFit.cover);
    return Container(
        width: size,
        height: size,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
            color: const Color(0xFFF1F6F3),
            borderRadius: BorderRadius.circular(17)),
        child: url.startsWith('https://')
            ? Image.network(url,
                width: size,
                height: size,
                fit: isProduct ? BoxFit.contain : BoxFit.cover,
                errorBuilder: (_, __, ___) => placeholder,
                loadingBuilder: (context, child, progress) =>
                    progress == null ? child : placeholder)
            : placeholder);
  }

  Shop? get nearestRegisteredSpaza {
    if (area == null) return null;
    final options = nearbyReal
        .where((s) =>
            s.shopCategory == 'spaza' &&
            s.latitude != null &&
            s.longitude != null)
        .toList();
    options.sort((a, b) => (distance(a) ?? double.infinity)
        .compareTo(distance(b) ?? double.infinity));
    return options.isEmpty ? null : options.first;
  }

  OnlineShop? get nearestDirectorySpaza {
    if (area == null || discoveryType != 'spaza') return null;
    final options = online
        .where(
            (s) => s.shopCategory == 'spaza' && s.lat != null && s.lng != null)
        .toList();
    options.sort((a, b) => km(area!.lat, area!.lng, a.lat!, a.lng!)
        .compareTo(km(area!.lat, area!.lng, b.lat!, b.lng!)));
    return options.isEmpty ? null : options.first;
  }

  Widget nearestShopCard() {
    final merchant = nearestRegisteredSpaza, directory = nearestDirectorySpaza;
    final dMerchant = merchant == null
        ? double.infinity
        : (distance(merchant) ?? double.infinity);
    final dDirectory = directory == null
        ? double.infinity
        : km(area!.lat, area!.lng, directory.lat!, directory.lng!);
    final useMerchant = merchant != null && dMerchant <= dDirectory;
    final chosenName = useMerchant ? merchant.name : directory?.name;
    final chosenDistance = useMerchant ? dMerchant : dDirectory;
    final hasShop = chosenName != null;
    final subtitle = hasShop
        ? 'Approx. ' + chosenDistance.toStringAsFixed(1) + ' km away'
        : area == null
            ? 'Allow location or choose an area to find shops'
            : discoveryType == 'variety'
                ? 'Switch to Spaza Shops to discover nearby spazas'
                : 'Looking for nearby spazas around ' + locationName;
    return Material(
        color: const Color(0xFFF1F8F4),
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
            borderRadius: BorderRadius.circular(18),
            onTap: hasShop
                ? () {
                    if (useMerchant)
                      openShop(merchant);
                    else
                      selectDirectory(directory!);
                  }
                : areaSheet,
            child: Padding(
                padding: const EdgeInsets.all(13),
                child: Row(children: [
                  Container(
                      width: 46,
                      height: 46,
                      decoration: BoxDecoration(
                          color: const Color(0xFFD7EDE2),
                          borderRadius: BorderRadius.circular(14)),
                      child: const Icon(Icons.place_rounded,
                          color: green, size: 26)),
                  const SizedBox(width: 12),
                  Expanded(
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                        const Text('NEAREST SPAZA SHOP',
                            style: TextStyle(
                                color: green,
                                fontWeight: FontWeight.w900,
                                letterSpacing: .7,
                                fontSize: 10)),
                        const SizedBox(height: 3),
                        Text(chosenName ?? 'Find a shop near me',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                color: deep,
                                fontWeight: FontWeight.w900,
                                fontSize: 16)),
                        const SizedBox(height: 3),
                        Text(subtitle,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(color: muted, fontSize: 11))
                      ])),
                  const Icon(Icons.chevron_right_rounded, color: green)
                ]))));
  }

  Widget locationHeader() => Container(
      color: TeyzaDesign.deepTeal,
      padding: const EdgeInsets.fromLTRB(18, 0, 18, 12),
      child: Column(children: [
        if (selected == null && directorySelected == null) ...[
          TextField(
              key: ValueKey(discoveryType),
              onChanged: (value) => setState(() => search = value),
              decoration: InputDecoration(
                  hintText: discoveryType == 'spaza'
                      ? 'Search local shops and products'
                      : discoveryType == 'wholesale'
                          ? 'Find wholesalers and cash & carry…'
                          : 'Search salons, furniture, plumbers, businesses…',
                  hintStyle: const TextStyle(color: muted, fontSize: 13),
                  filled: true,
                  fillColor: Colors.white,
                  prefixIcon:
                      const Icon(Icons.search_rounded, color: ink, size: 21),
                  contentPadding: const EdgeInsets.symmetric(vertical: 15),
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(18),
                      borderSide: const BorderSide(color: Color(0xFFEDF0EE))),
                  enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(18),
                      borderSide: const BorderSide(color: Color(0xFFEDF0EE))))),
        ]
      ]));

  void openBasket() {
    // Cart has its own view and must not be obscured by an immersive profile.
    if (selected != null || directorySelected != null) {
      setState(() {
        selected = null;
        directorySelected = null;
        selectedDirectoryPhone = null;
        _detailOriginSaved = false;
      });
    }
    navigateToTab(2);
  }

  Future<void> openBellNotifications() async {
    if (!_signedIn) {
      _requestShopperSignIn(_ShopperAction.notifications);
      return;
    }
    if (!mounted) return;
    Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => SellerNotificationsPage(
            session: session,
            asShopper: true,
            onOpen: (target) {
              if (target == 'chat')
                openInbox();
              else if (target == 'orders') navigateToTab(3);
            })));
  }

  void openInbox() {
    if (!_signedIn) {
      _requestShopperSignIn(_ShopperAction.messages);
      return;
    }
    Navigator.of(context).push(
        MaterialPageRoute(builder: (_) => ShopperChatPage(session: session)));
  }

  Future<void> openOwnerWorkspace(
      {bool notification = false, String? target}) async {
    if (session.idToken == null || session.anonymousShopper) {
      navigateToTab(4);
      return;
    }
    if(widget.sellerApiFactory==null){
      if(!_accountDirectoryKnown){_openAccountSelector();return;}
      if(_sellerAccount==null){_applySeller();return;}
      if(_staffApplicationOnly){_chooseRole('seller');return;}
    }
    _accountFlowRequested = true;
    _agentMode = false;
    _rolePicker = false;
    _sellerInitialTarget = notification ? (target ?? 'notifications') : null;
    if (notification) _sellerEntry++;
    session.useSellerWorkspace();
  }

  Future<void> claimDirectoryListing(OnlineShop listing) async {
    // Do not grant a claim or create a seller record from unverified directory data.
    await openTeyzaBusinessRegistration(context);
  }

  void browseNearby() => setState(() {
        if (tab != 0) _previousRootTab = tab;
        tab = 0;
        selected = null;
        directorySelected = null;
        showAllShops = true;
        showAllSellers = false;
      });
  Future<void> openRegistrationLogin(String provider) async {
    if(!teyzaBusinessRegistrationReady||!mounted)return;
    // A returned website link is an explicit login choice, not an account
    // switch credential. Never use a cached different identity for approval.
    if(_signedIn){
      final confirm=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
        title:const Text('Sign in to your business account'),
        content:Text('Sign out of the current account and use the same ${registrationProviderLabel(provider)} account you registered with?'),
        actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),
          FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Sign out and continue'))]));
      if(confirm!=true||!mounted)return;
      await session.signOut();
      if(!mounted)return;
    }
    setState(()=>_registrationReturnProvider=provider);
    navigateToTab(4);
  }

  void navigateToTab(int index) {
    if (index == 3 && !_signedIn) {
      _requestShopperSignIn(_ShopperAction.orders);
      return;
    }
    if (index != 4) {
      _registrationReturnProvider=null;
      _pendingShopperAction = null;
      _pendingChatShop = null;
      _pendingChatMessage = null;
      _accountFlowRequested = false;
      _rolePicker = false;
      _needsRegistration = false;
      _personalApplicationMode=false;
    }
    if (index == 4) {
      _accountFlowRequested = true; // Login only when deliberately requested.
      if(_accountDirectoryKnown&&session.userId!=null&&!session.anonymousShopper){
        if(!_canUseShopper&&_pendingShopperAction!=null){_pendingShopperAction=null;_pendingChatShop=null;_pendingChatMessage=null;}
        if(_pendingShopperAction==null){_openAccountSelector();return;}
      }
      if (_pendingShopperAction == null &&
          session.userId != null &&
          !session.anonymousShopper &&
          !_accountResolving &&
          !_hasShopperAccount &&
          _sellerAccount == null &&
          !_agentApproved) {
        _needsRegistration = true;
      }
    }
    setState(() {
      if (index != tab) _previousRootTab = tab;
      if (index == 2 || index == 3 || index == 4 || index == 5) {
        selected = null;
        directorySelected = null;
        showAllShops = false;
        showAllSellers = false;
        selectedDirectoryPhone = null;
        _detailOriginSaved = false;
      }
      if (index == 5) {
        tab = 5;
        selected = null;
        directorySelected = null;
        showAllShops = false;
        showAllSellers = false;
        search = '';
        return;
      }
      tab = index;
      if (index == 0) {
        selected = null;
        directorySelected = null;
        showAllShops = false;
        showAllSellers = false;
      }
      if (index == 1) {
        selected = null;
        directorySelected = null;
        showAllShops = false;
        showAllSellers = false;
        category = 'All';
        productTabSearch = '';
        productTabController.clear();
      }
    });
  }

  // Home opens the same category hierarchy as Discover.
  void _rememberDiscoverSelection(String section, String group, String speciality) {
    _discoverSection = section;
    _discoverGroup = group;
    _discoverSubcategory = speciality;
    if (section == 'businesses' && group == 'wholesale')
      unawaited(reloadDiscoverDirectories());
  }

  void openMarketplaceDestination(String type) {
    if (type == 'products') {
      navigateToTab(1);
      return;
    }
    final shops = type == 'spaza' || type == 'shops';
    _rememberDiscoverSelection(shops ? 'shops' : 'businesses',
      shops ? 'spaza' : (type == 'wholesale' ? 'wholesale' : 'all'), 'all');
    navigateToTab(5);
  }

  void browseProductCategory(String selectedCategory) {
    navigateToTab(1);
    setState(() => category = selectedCategory);
  }

  void findEssential(String name) {
    setState(() {
      tab = 1;
      selected = null;
      directorySelected = null;
      showAllShops = false;
      showAllSellers = false;
      category = 'All';
      productTabSearch = name;
      productTabController.text = name;
    });
  }

  Widget premiumNavigation() =>
      PremiumShopperNavigation(selectedIndex: tab, onSelect: navigateToTab);
  Widget floatingCart() => Padding(
      padding: const EdgeInsets.fromLTRB(18, 0, 18, 4),
      child: Material(
          color: deep,
          elevation: 8,
          shadowColor: const Color(0x33010F1C),
          borderRadius: BorderRadius.circular(22),
          child: InkWell(
              key: const ValueKey('floating-cart'),
              onTap: openBasket,
              borderRadius: BorderRadius.circular(22),
              child: Padding(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
                  child: Row(children: [
                    const Icon(Icons.shopping_cart_outlined,
                        color: Colors.white, size: 21),
                    const SizedBox(width: 10),
                    Expanded(
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                          const Text('View cart',
                              style: TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w800)),
                          Text(basketShop?.name ?? '',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  color: Color(0xFFB8D8D0), fontSize: 11))
                        ])),
                    const SizedBox(width: 8),
                    Flexible(
                        child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                                '$count ${count == 1 ? 'item' : 'items'} · ${rand(total)}',
                                style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700)))),
                    const SizedBox(width: 5),
                    const Icon(Icons.chevron_right, color: Colors.white)
                  ])))));

  @override
  Widget build(BuildContext context) {
    if (session.userId != null &&
        !session.anonymousShopper &&
        _pendingShopperAction == null) {
      if (_accountFlowRequested && _accountResolving)
        return Scaffold(
            appBar: AppBar(
                leading: IconButton(
                    tooltip: 'Back to shopping',
                    onPressed: () => navigateToTab(0),
                    icon: const Icon(Icons.arrow_back_rounded))),
            body: Center(
                child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      const ShopperShelfLoading(
                          label: 'Loading your accounts…'),
                      const SizedBox(height: 16),
                      TextButton(
                          onPressed: () => navigateToTab(0),
                          child: const Text('Continue browsing')),
                    ]))));
      if (_accountFlowRequested && _accountResolutionError != null)
        return Scaffold(
            body: SafeArea(
                child: Center(
                    child: Padding(
                        padding: const EdgeInsets.all(24),
                        child:
                            Column(mainAxisSize: MainAxisSize.min, children: [
                          Text(_accountResolutionError!,
                              textAlign: TextAlign.center),
                          const SizedBox(height: 16),
                          FilledButton(
                              onPressed: () =>
                                  resolveSellerWorkspace(session.userId!),
                              child: const Text('Try again')),
                          if(_accountResolutionError!.contains('ACCOUNT_SHOPPER'))
                            TextButton(onPressed:()=>setState((){
                              _accountResolutionError=null;_needsRegistration=true;
                            }),child:const Text('Register a business')),
                          TextButton(
                              onPressed: () => navigateToTab(0),
                              child: const Text('Continue browsing')),
                          TextButton(
                              onPressed: session.signOut,
                              child: const Text('Sign out'))
                        ])))));
      if(_accountFlowRequested&&_personalApplicationMode)
        return PersonalOwnerApplicationPage(key:ValueKey('personal-application-${session.userId}'),session:session,api:widget.sellerMobileApi??TeyzaMobileApi(session),initialGooglePlaceId:_pendingClaimPlaceId,onAccounts:_openAccountSelector);
      if (_accountFlowRequested && _needsRegistration)
        return Scaffold(
            appBar: AppBar(
                title: const Text('Finish registration'),
                leading: IconButton(
                    tooltip: 'Back to shopping',
                    onPressed: () => navigateToTab(0),
                    icon: const Icon(Icons.arrow_back_rounded)),
                actions: [
                  TextButton(
                      onPressed: session.signOut, child: const Text('Sign out'))
                ]),
            backgroundColor: const Color(0xFFF7F9F7),
            body: SafeArea(
                child: SingleChildScrollView(
                    padding: const EdgeInsets.all(24),
                    child: TeyzaRegistrationOptions(
                        onSelected: _registerAccount,
                        businessOnly:_businessTypeOnly,onBack:_openAccountSelector,
                        onBusinessTypeSelected: (type) =>
                            session.requestedBusinessType = type))));
    }
    if (_accountFlowRequested &&
        _pendingShopperAction == null &&
        _rolePicker &&
        session.userId != null)
      return TeyzaModeChooser(
          agentApproved: _agentApproved,
          shopperAvailable: _hasShopperAccount,
          sellerAvailable: _sellerAccount != null,
          sellerLabel: 'Business owner',
          sellerName: _sellerAccount?.name ?? '',
          sellerStatus:_sellerAccount==null?'':_sellerAccount!.isLive?'Live':_sellerAccount!.approvalStatus=='approved'?'Approved':_sellerAccount!.approvalStatus=='rejected'?'Needs review':'Application pending',
          staffLabel:_staffTitle,onStaff:_detectedStaffRole==null?null:_openStaffAccount,
          onApplySeller:_accountDirectoryKnown&&_canApplySeller?_applySeller:null,
          applicationOnly:_staffApplicationOnly,newShopperAvailable:_accountDirectoryKnown&&_canUseShopper&&!_hasShopperAccount,
          sellerRecordNeedsReview:_sellerRecordNeedsReview,onBrowse:_accountDirectoryKnown?()=>navigateToTab(0):null,
          onSignOut:_accountDirectoryKnown?session.signOut:null,
          onShopper: () => _chooseRole('shopper'),
          onAgent: () => _chooseRole('agent'),
          onSeller: () => _chooseRole('seller'));
    if (_accountFlowRequested &&
        _agentMode &&
        _agentApproved &&
        session.userId != null)
      return AgentWorkspacePage(
          key: ValueKey('agent-${session.userId}'),
          session: session,
          mobileApi: widget.sellerMobileApi,
          onShopper: () => _chooseRole('shopper'),
          onSeller: () => _chooseRole('seller'));
    if (_accountFlowRequested && session.sellerWorkspace)
      return SellerWorkspacePage(
          key: ValueKey('seller-${session.userId}-$_sellerEntry'),
          session: session,
          sellerMode: true,
          apiFactory: widget.sellerApiFactory,
          mobileApi: widget.sellerMobileApi,
          initialTarget: _sellerInitialTarget,
          initialClaimPlaceId: _pendingClaimPlaceId,
          onSwitchAccount:_accountDirectoryKnown?_openAccountSelector:null,
          openLogin: () {
            if (mounted) setState(() => tab = 0);
          });
    if (!_launchReady) return const ShopperLaunchScreen();
    return PopScope<void>(
        canPop: !_canNavigateBack,
        onPopInvokedWithResult: (didPop, result) {
          if (!didPop && _canNavigateBack) _navigateBack();
        },
        child: Scaffold(
          appBar: _nearbyHomeReady && tab == 0 && selected == null &&
              directorySelected == null && !showAllShops && !showAllSellers
              ? null : AppBar(
              backgroundColor: TeyzaDesign.deepTeal,
              foregroundColor: Colors.white,
              flexibleSpace: const DecoratedBox(
                decoration: BoxDecoration(gradient: TeyzaDesign.brandGradient)),
              surfaceTintColor: Colors.transparent,
              automaticallyImplyLeading: false,
              leading: _canNavigateBack
                  ? IconButton(
                      key: const ValueKey('teyza-back'),
                      tooltip: 'Back',
                      onPressed: _navigateBack,
                      icon: const Icon(Icons.arrow_back_rounded))
                  : null,
              elevation: 0,
              toolbarHeight: 68,
              titleSpacing: 18,
              title: selected != null || directorySelected != null
                  ? Text(selected?.name ?? directorySelected!.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontWeight: FontWeight.w900, color: Colors.white))
                  : Row(children: [
                      TeyzaWordmark(darkSurface: true,
                        width: MediaQuery.sizeOf(context).width < 360 ? 76 : 100),
                      const SizedBox(width: 10),
                      Expanded(
                          child: InkWell(
                              onTap: areaSheet,
                              borderRadius: BorderRadius.circular(12),
                              child: Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 9),
                                  child: Row(children: [
                                    const Icon(Icons.location_on_outlined,
                                        color: TeyzaDesign.mint, size: 19),
                                    const SizedBox(width: 5),
                                    Expanded(
                                        child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                          const Text('Shopping near',
                                              style: TextStyle(
                                                  color: TeyzaDesign.mint, fontSize: 10)),
                                          Text(
                                              _usingGps
                                                  ? _currentLocationDetail
                                                  : locationName,
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: const TextStyle(
                                                  color: Colors.white,
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w700))
                                        ])),
                                    if (geolocating)
                                      const SizedBox(
                                          width: 12,
                                          height: 12,
                                          child: CircularProgressIndicator(
                                              strokeWidth: 2))
                                    else
                                      const Icon(
                                          Icons.keyboard_arrow_down_rounded,
                                          size: 16,
                                          color: Colors.white)
                                  ]))))
                    ]),
              actions: [
                if (selected != null || directorySelected != null)
                  TextButton.icon(
                      style: TextButton.styleFrom(foregroundColor: Colors.white),
                      onPressed: _navigateBack,
                      icon: const Icon(Icons.home_outlined, size: 18),
                      label: const Text('Home'))
                else ...[
                  if ((_agentApproved || _sellerAccount != null || _accountDirectoryKnown) &&
                      session.userId != null)
                    IconButton(
                        key: const ValueKey('teyza-mode-switch'),
                        tooltip: 'Switch role',
                        onPressed: _accountDirectoryKnown?_openAccountSelector:()=>setState(() {
                              _accountFlowRequested = true;
                              _rolePicker = true;
                            }),
                        icon: const Icon(Icons.switch_account_outlined)),
                  IconButton(
                      tooltip: 'Notifications',
                      onPressed: openBellNotifications,
                      icon: Badge(
                          isLabelVisible: unreadChats > 0,
                          label: Text(unreadChats > 99
                              ? '99+'
                              : unreadChats.toString()),
                          child: const Icon(Icons.notifications_none_rounded,
                              size: 25))),
                  const SizedBox(width: 3)
                ],
              ]),
          body: tab == 2
              ? basketPage()
              : selected != null
                  ? shopPage(selected!)
                  : directorySelected != null
                      ? directoryPage(directorySelected!)
                      : tab == 4
                          ? ShopperAccountPanel(
                              key: _accountPanelKey,
                              session: session,
                              signInReason: _signInReason,
                              registrationProvider: _registrationReturnProvider,
                              onOpenOwner: openOwnerWorkspace,
                              onAuthenticated: _resumeShopperAction,
                              onShopperSignedIn: () => navigateToTab(0),
                              onMessages: openInbox,
                              onOrders: () => navigateToTab(3),
                              onBrowse: () => navigateToTab(0),
                              savedDeliveryAddress: deliveryProfile?.address,
                              savedProfile: deliveryProfile,
                              onChangeDeliveryAddress: promptDeliveryProfile)
                          : tab == 3
                              ? ShopOrdersPanel(
                                  session: session,
                                  api: widget.sellerMobileApi ?? (teyzaVpsCommerceEnabled ? VpsCommerceApi(session) : null),
                                  onLogin: () => _requestShopperSignIn(
                                      _ShopperAction.orders))
                              : tab == 5
                                  ? DiscoverCataloguePage(
                                      key: _discoverPageKey,
                                      onEnquire: enquireAboutProduct,
                                      businesses: discoverBusinesses,
                                      initialSection: _discoverSection,
                                      initialGroup: _discoverGroup,
                                      initialSubcategory: _discoverSubcategory,
                                      onDiscoveryChanged: _rememberDiscoverSelection,
                                      areaLabel: area?.label,
                                      loadingBusinesses:
                                          loading || loadingOnline ||
                                          loadingOtherBusinesses ||
                                          _loadingDiscoverDirectories,
                                      onChooseArea: areaSheet,
                                      onRefreshBusinesses: refreshDiscoverBusinesses)
                                  : tab == 1
                                      ? shopProductsPage()
                                      : Column(children: [
                                          if (!_nearbyHomeReady || showAllSellers || showAllShops) locationHeader(),
                                          Expanded(
                                              child: showAllSellers
                                                  ? allSellersPage()
                                                  : showAllShops
                                                      ? allShopsPage()
                                                      : homePage())
                                        ]),
          bottomNavigationBar: selected != null || directorySelected != null
              ? count > 0 && !_nearbyOfferOpen
                  ? SafeArea(top: false, child: floatingCart())
                  : null
              : Column(mainAxisSize: MainAxisSize.min, children: [
                  if (count > 0 && tab != 2 && !_nearbyOfferOpen) floatingCart(),
                  premiumNavigation(),
                ]),
        ));
  }

  Future<void> enquireAboutProduct(CatalogueProduct product) async {
    FocusScope.of(context).unfocus();
    if (area == null) await areaSheet();
    if (!mounted || area == null) return;
    final options = homeSpazaListings;
    final chosen = await showModalBottomSheet<NearbyListing>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (sheet) => SafeArea(
            child: SizedBox(
                height: MediaQuery.sizeOf(sheet).height * .7,
                child: ListView.builder(
                    padding: const EdgeInsets.fromLTRB(18, 6, 18, 24),
                    itemCount: options.length + 1,
                    itemBuilder: (context, index) {
                      if (index == 0)
                        return Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Ask about ' + product.name,
                                  style: const TextStyle(
                                      fontSize: 22,
                                      fontWeight: FontWeight.w900,
                                      color: ink)),
                              const SizedBox(height: 8),
                              Text(
                                  'Choose a shop around ' +
                                      locationName +
                                      '. The shop confirms its current stock and price.',
                                  style: const TextStyle(
                                      color: muted, fontSize: 13, height: 1.4)),
                              const SizedBox(height: 16),
                              if (options.isEmpty) ...[
                                const Text(
                                    'No shops are listed in this area yet. Try a different delivery area.'),
                                TextButton(
                                    onPressed: () {
                                      Navigator.pop(sheet);
                                      unawaited(areaSheet());
                                    },
                                    child: const Text('Change area')),
                              ]
                            ]);
                      final entry = options[index - 1],
                          merchant = entry.merchant,
                          directory = entry.directory;
                      final source = merchant != null
                          ? 'Teyza shop'
                          : directory?.origin == 'google_places'
                              ? 'Google Maps'
                              : 'Public directory';
                      return Card(
                          color: Colors.white,
                          elevation: 0,
                          child: ListTile(
                              key: ValueKey(
                                  'discover-enquiry-${merchant?.id ?? directory!.id}'),
                              leading: const Icon(Icons.storefront_outlined,
                                  color: green),
                              title: Text(merchant?.name ?? directory!.name,
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w800)),
                              subtitle:
                                  Text('$source · enquire about availability'),
                              trailing:
                                  const Icon(Icons.chevron_right, color: green),
                              onTap: () => Navigator.pop(sheet, entry)));
                    }))));
    if (chosen == null || !mounted) return;
    final merchant = chosen.merchant, directory = chosen.directory;
    final message =
        'Hello, do you have ${product.name}? Please confirm the brand, pack size and price. I found your shop on Teyza.';
    if (merchant != null &&
        merchant.identityVerified &&
        merchant.liveChat &&
        ShopperChatApi.isTeyzaShop(merchant.id)) {
      chatWithShop(merchant, message: message);
      return;
    }
    var phone = merchant?.phone ?? '';
    if (phone.isEmpty) phone = directory?.phone ?? '';
    try {
      if (phone.isEmpty &&
          directory != null &&
          directory.origin == 'overture_maps' &&
          directory.placeId.isNotEmpty)
        phone = await teyzaBusinessContact(directory.placeId);
      if (!mounted) return;
      var digits = phone.replaceAll(RegExp(r'[^0-9]'), '');
      if (digits.startsWith('0') && digits.length == 10)
        digits = '27' + digits.substring(1);
      if (digits.length < 10 || digits.length > 15)
        throw StateError('Public contact unavailable');
      final uri = Uri.https('wa.me', '/$digits', {'text': message});
      final opened = await (widget.externalLauncher?.call(uri) ??
          launchUrl(uri, mode: LaunchMode.externalApplication));
      if (!opened) throw StateError('Messaging unavailable');
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: const Text(
              'Messaging could not be opened. View the shop for contact options.'),
          action: SnackBarAction(
              label: 'View shop',
              onPressed: () {
                if (merchant != null)
                  openShop(merchant);
                else if (directory != null) selectDirectory(directory);
              })));
    }
  }

  Widget shopProductsPage() {
    final query = productTabSearch.trim().toLowerCase();
    final products = allPublishedProducts
        .where((entry) =>
            (category == 'All' ||
                teyzaProductCategory(entry.product.category) == category) &&
            (query.isEmpty ||
                (entry.product.name +
                        ' ' +
                        entry.product.category +
                        ' ' +
                        entry.shop.name)
                    .toLowerCase()
                    .contains(query)))
        .toList();
    return RefreshIndicator(
        onRefresh: () => load(),
        child: ListView.builder(
            key: const PageStorageKey<String>('teyza-shop-product-catalogue'),
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 28),
            itemCount: products.length + 1,
            itemBuilder: (context, index) {
              if (index == 0)
                return Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Shop',
                          style: TextStyle(
                              fontSize: 27,
                              fontWeight: FontWeight.w900,
                              color: ink)),
                      const SizedBox(height: 5),
                      const Text(
                          'Products published by participating Teyza shops.',
                          style: TextStyle(color: muted, fontSize: 12)),
                      const SizedBox(height: 14),
                      businessFilters(),
                      const SizedBox(height: 14),
                      TextField(
                          controller: productTabController,
                          onChanged: (value) =>
                              setState(() => productTabSearch = value),
                          decoration: const InputDecoration(
                              prefixIcon: Icon(Icons.search),
                              hintText: 'Search products and shops',
                              border: OutlineInputBorder())),
                      const SizedBox(height: 14),
                      const Text('Shop by category',
                          style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                              color: ink)),
                      const SizedBox(height: 8),
                      groceryAisles(openProducts: false),
                      const SizedBox(height: 12),
                      if (catalogueError != null) ...[
                        Padding(
                            padding: const EdgeInsets.symmetric(vertical: 8),
                            child: Text(catalogueError!,
                                style:
                                    const TextStyle(color: Colors.deepOrange))),
                        TextButton.icon(
                            onPressed: () => load(),
                            icon: const Icon(Icons.refresh),
                            label: const Text('Retry approved shop products')),
                      ],
                      if (products.isEmpty) ...[
                        empty(
                            'No matching products',
                            area == null
                                ? 'Set your delivery address to discover Teyza shops and products.'
                                : 'No matching published products within $searchRadiusKm km of ${area!.label}. Check your delivery address or try a wider search.'),
                        if (area != null && !widerSearch)
                          Center(
                              child: TextButton.icon(
                                  onPressed: () {
                                    setState(() => widerSearch = true);
                                    unawaited(reloadOnline());
                                  },
                                  icon: const Icon(Icons.zoom_out_map),
                                  label: const Text('Search a wider area'))),
                        Center(
                            child: TextButton(
                                onPressed: browseNearby,
                                child: const Text('Browse nearby shops'))),
                      ],
                    ]);
              final entry = products[index - 1];
              return Card(
                  color: Colors.white,
                  elevation: 0,
                  margin: const EdgeInsets.only(bottom: 10),
                  child: InkWell(
                      key: ValueKey(
                          'shop-product-${entry.shop.id}-${entry.product.id}'),
                      onTap: () => openShop(entry.shop),
                      borderRadius: BorderRadius.circular(12),
                      child: Padding(
                          padding: const EdgeInsets.all(12),
                          child: Row(children: [
                            photo(entry.product.picture,
                                size: 82, icon: Icons.shopping_bag_outlined),
                            const SizedBox(width: 12),
                            Expanded(
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                  Text(entry.product.name,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                          fontWeight: FontWeight.w800,
                                          color: ink)),
                                  const SizedBox(height: 4),
                                  Text(entry.shop.name,
                                      style: const TextStyle(
                                          color: muted, fontSize: 12)),
                                  if (entry.shop.identityVerified)
                                    const Text('Teyza Verified',
                                        style: TextStyle(
                                            color: green,
                                            fontSize: 11,
                                            fontWeight: FontWeight.bold)),
                                  Text(rand(entry.product.priceCents),
                                      style: const TextStyle(
                                          color: ink,
                                          fontSize: 17,
                                          fontWeight: FontWeight.w800)),
                                  if (!entry.product.inStock ||
                                      entry.product.stock == 0)
                                    const Text('Out of stock',
                                        style: TextStyle(
                                            color: Colors.deepOrange,
                                            fontSize: 11))
                                ])),
                            const SizedBox(width: 5),
                            FilledButton(
                                onPressed: () => openShop(entry.shop),
                                child: const Text('Buy')),
                          ]))));
            }));
  }

  Widget groceryAisles({bool openProducts = true}) {
    const items = <(String, IconData)>[
      ('All', Icons.grid_view_rounded),
      ('Fruit & Veg', Icons.eco_outlined),
      ('Meat', Icons.kebab_dining_outlined),
      ('Pantry', Icons.kitchen_outlined),
      ('Drinks', Icons.local_drink_outlined),
      ('Dairy & Eggs', Icons.egg_outlined),
      ('Bakery', Icons.bakery_dining_outlined),
      ('Baby Care', Icons.child_care_outlined),
      ('Household', Icons.cleaning_services_outlined),
      ('Snacks', Icons.cookie_outlined),
      ('Personal Care', Icons.spa_outlined),
      ('Stationery', Icons.edit_outlined),
      ('Pet Care', Icons.pets_outlined),
      ('Tea & Coffee', Icons.coffee_outlined),
      ('General Goods', Icons.shopping_bag_outlined)
    ];
    final height = 58.0 + MediaQuery.textScalerOf(context).scale(30);
    return SizedBox(
        height: height,
        child: ListView.builder(
            key: const PageStorageKey<String>('product-categories'),
            scrollDirection: Axis.horizontal,
            itemCount: items.length,
            itemBuilder: (context, index) {
              final item = items[index], active = category == item.$1;
              return Semantics(
                  button: true,
                  selected: active,
                  label: '${item.$1} products',
                  child: InkWell(
                      key: ValueKey('product-category-${item.$1}'),
                      onTap: () => setState(() {
                            category = item.$1;
                            if (openProducts) {
                              tab = 1;
                              selected = null;
                              directorySelected = null;
                              showAllShops = false;
                              showAllSellers = false;
                              productTabSearch = '';
                              productTabController.clear();
                            }
                          }),
                      borderRadius: BorderRadius.circular(14),
                      child: SizedBox(
                          width: 76,
                          child: Column(children: [
                            Container(
                                width: 42,
                                height: 42,
                                decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: active
                                        ? green
                                        : const Color(0xFFF0F4F1),
                                    border: Border.all(
                                        color: active
                                            ? green
                                            : const Color(0xFFE8EEEA))),
                                child: Icon(item.$2,
                                    color: active ? Colors.white : green,
                                    size: 21)),
                            const SizedBox(height: 5),
                            Text(item.$1,
                                maxLines: 2,
                                textAlign: TextAlign.center,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                    fontSize: 10,
                                    color: ink,
                                    fontWeight: active
                                        ? FontWeight.w700
                                        : FontWeight.w400))
                          ]))));
            }));
  }

  Widget premiumGroceryHero() => Container(
      margin: const EdgeInsets.only(bottom: 3, top: 7),
      decoration: BoxDecoration(
          color: const Color(0xFFEDE9E0),
          borderRadius: BorderRadius.circular(21)),
      clipBehavior: Clip.antiAlias,
      child: Row(children: [
        Expanded(
            child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 14, 0, 14),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                          discoveryType == 'spaza'
                              ? 'Fresh groceries\nfrom your local\nspaza shops'
                              : 'More choice.\nCloser to home.',
                          style: const TextStyle(
                              color: deep,
                              fontSize: 21,
                              fontWeight: FontWeight.w700,
                              height: 1.1)),
                      const SizedBox(height: 7),
                      const Text('Good food. Stronger communities.',
                          style: TextStyle(
                              color: Color(0xFF566660),
                              fontSize: 10,
                              height: 1.3)),
                      const SizedBox(height: 10),
                      FilledButton(
                          onPressed: browseNearby,
                          style: FilledButton.styleFrom(
                              minimumSize: Size.zero,
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 14, vertical: 9),
                              textStyle: const TextStyle(
                                  fontFamily: 'PT Sans',
                                  fontWeight: FontWeight.w700,
                                  fontSize: 11)),
                          child: const Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text('Explore shops'),
                                SizedBox(width: 7),
                                Icon(Icons.arrow_forward_rounded, size: 15)
                              ]))
                    ]))),
        SizedBox(
            width: 128,
            height: 154,
            child: Image.asset('assets/images/grocery-basket.png',
                fit: BoxFit.contain))
      ]));

  Widget sponsoredGroceryHero(
      Map<String, dynamic> ad, int position, int total) {
    final id = (ad['shopId'] ?? '').toString();
    final merchant = live.where((s) => s.id == id).toList();
    final image = (ad['imageUrl'] ?? '').toString();
    return Semantics(
        label: 'Sponsored local advertisement, ${position + 1} of $total',
        child: Container(
            key: const ValueKey('teyza-home-sponsored-hero'),
            margin: const EdgeInsets.only(bottom: 3, top: 7),
            decoration: BoxDecoration(
                color: const Color(0xFFE4F3EA),
                borderRadius: BorderRadius.circular(21)),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: () => merchant.isNotEmpty
                  ? openShop(merchant.first)
                  : setState(() => showAllShops = true),
              child: Row(children: [
                Expanded(
                    child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 13, 5, 13),
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(children: [
                                const Icon(Icons.campaign_rounded,
                                    size: 15, color: Color(0xFF0A7453)),
                                const SizedBox(width: 5),
                                const Expanded(
                                    child: Text('SPONSORED · LOCAL OFFER',
                                        style: TextStyle(
                                            fontWeight: FontWeight.w800,
                                            fontSize: 9,
                                            color: Color(0xFF0A7453)))),
                                Text('${position + 1}/$total',
                                    style: const TextStyle(
                                        fontSize: 10, color: muted)),
                              ]),
                              const SizedBox(height: 8),
                              Text((ad['title'] ?? 'Local offer').toString(),
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                      color: deep,
                                      fontSize: 18,
                                      fontWeight: FontWeight.w800,
                                      height: 1.1)),
                              const SizedBox(height: 4),
                              Text((ad['shopName'] ?? 'Local shop').toString(),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                      color: Color(0xFF3D6251),
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700)),
                              const SizedBox(height: 4),
                              Text((ad['message'] ?? '').toString(),
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                      color: ink, fontSize: 10)),
                              const SizedBox(height: 8),
                              Row(children: [
                                const Icon(Icons.touch_app_outlined,
                                    size: 15, color: Color(0xFF0A7453)),
                                const SizedBox(width: 4),
                                const Expanded(
                                    child: Text('Explore this shop',
                                        style: TextStyle(
                                            color: Color(0xFF0A7453),
                                            fontWeight: FontWeight.w800,
                                            fontSize: 10))),
                                Tooltip(
                                    message: 'Report this sponsored ad',
                                    child: IconButton(
                                      key: const ValueKey(
                                          'teyza-home-sponsored-report'),
                                      visualDensity: VisualDensity.compact,
                                      icon: const Icon(Icons.flag_outlined,
                                          size: 18),
                                      onPressed: () async {
                                        final email = Uri(
                                            scheme: 'mailto',
                                            path: 'support@teyza.co.za',
                                            queryParameters: {
                                              'subject':
                                                  'Report Teyza sponsored ad',
                                              'body':
                                                  'Advertisement ID: ${ad['id']}\nReason: '
                                            });
                                        try {
                                          await launchUrl(email,
                                              mode: LaunchMode
                                                  .externalApplication);
                                        } catch (_) {
                                          if (mounted)
                                            ScaffoldMessenger.of(context)
                                                .showSnackBar(const SnackBar(
                                                    content: Text(
                                                        'Email support@teyza.co.za to report this ad.')));
                                        }
                                      },
                                    )),
                              ]),
                            ]))),
                SizedBox(
                    width: 130,
                    height: 174,
                    child: Image.network(image,
                        fit: BoxFit.cover,
                        errorBuilder: (_, error, stack) => const ColoredBox(
                            color: Color(0xFFD8EEE2),
                            child: Center(
                                child: Icon(Icons.storefront_outlined,
                                    color: Color(0xFF0A7453), size: 42))))),
              ]),
            )));
  }

  List<NearbyListing> get nearbyListings =>
      mergeNearbyListings(displayShops, displayedOnline, area: area);
  // Independent home shelves. A currently selected Local Businesses tab
  // cannot silently feed businesses into the Spaza Shops home shelf.
  List<NearbyListing> get homeSpazaListings => _marketplaceListings
      .where((entry) => _listingGroup(entry) == 'spaza').toList();

  List<ShopProduct> get homeGroceryProducts => discoverShopProducts(
      nearbyReal.where((shop) => _merchantGroup(shop) == 'spaza'),
      type: 'spaza', category: 'All', limit: 18);

  // Product cards come only from the server-published merchant catalogue,
  // never from private seller drafts or protected wholesale offers.
  List<NearbyListing> get nearbyOtherBusinesses => _marketplaceListings
      .where((entry) {
        final group = _listingGroup(entry);
        return group != 'spaza' && group != 'wholesale';
      }).toList();

  Shop? verifiedMerchantFor(OnlineShop publicPlace) {
    String normalized(String value) =>
        value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');
    for (final merchant in live) {
      if (merchant.identityVerified &&
          publicPlace.origin == 'google_places' &&
          publicPlace.placeId.isNotEmpty &&
          merchant.googlePlaceId == publicPlace.placeId) return merchant;
      if (merchant.identityVerified && publicPlace.origin == 'overture_maps' && publicPlace.placeId.isNotEmpty && merchant.directoryPlaceId == publicPlace.placeId) return merchant;
      if (publicPlace.origin == 'overture_maps' || !merchant.identityVerified ||
          normalized(merchant.name) != normalized(publicPlace.name)) continue;
      // Verified listings with no pin can still match the shop address/city.
      if (merchant.latitude != null &&
          merchant.longitude != null &&
          publicPlace.lat != null &&
          publicPlace.lng != null) {
        if (km(merchant.latitude!, merchant.longitude!, publicPlace.lat!,
                publicPlace.lng!) <
            .5) return merchant;
      } else {
        final address = normalized(merchant.address),
            placeAddress = normalized(publicPlace.address);
        if (address.length >= 8 && placeAddress.contains(address))
          return merchant;
      }
    }
    return null;
  }

  Future<void> contactBusiness(String rawPhone) async {
    final digits = rawPhone.replaceAll(RegExp(r'[^0-9+]'), '');
    if (digits.isEmpty) return;
    try {
      final uri = Uri(scheme: 'tel', path: digits);
      final opened = await (widget.externalLauncher?.call(uri) ??
          launchUrl(uri, mode: LaunchMode.externalApplication));
      if (!opened) throw StateError('Dialler unavailable');
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Unable to open the phone dialler.')));
    }
  }

  // A verified Teyza business supports native in-app chat when enabled.
  // A public directory listing is not an in-app chat account. Offer a
  // WhatsApp handoff only if it has a public phone number.
  Future<void> chatWithDirectory(OnlineShop shop) async {
    final linked = verifiedMerchantFor(shop);
    if (linked != null &&
        linked.identityVerified &&
        linked.liveChat &&
        ShopperChatApi.isTeyzaShop(linked.id)) {
      chatWithShop(linked);
      return;
    }
    var digits = (selectedDirectoryPhone ?? shop.phone)
        .replaceAll(RegExp(r'[^0-9]'), '');
    if (digits.startsWith('0') && digits.length == 10)
      digits = '27' + digits.substring(1);
    if (digits.length < 10 || digits.length > 15) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text(
                'This business has not enabled Teyza chat or a public messaging number.')));
      return;
    }
    final uri = Uri.https('wa.me', '/$digits', {
      'text':
          'Hello, I found ${shop.name} on Teyza. Can I ask about your services?'
    });
    try {
      final opened = await (widget.externalLauncher?.call(uri) ??
          launchUrl(uri, mode: LaunchMode.externalApplication));
      if (!opened) throw StateError('WhatsApp unavailable');
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text(
                'Could not open WhatsApp. This number may not support messaging.')));
    }
  }

  Widget shopFacts(OnlineShop shop) => Row(children: [
        if (shop.rating != null) ...[
          const Icon(Icons.star_rounded, color: Color(0xFFF3B929), size: 13),
          const SizedBox(width: 3),
          Flexible(
              child: Text(
                  shop.rating!.toStringAsFixed(1) +
                      (shop.ratingCount != null
                          ? ' (' + shop.ratingCount.toString() + ')'
                          : ''),
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: ink, fontSize: 10)))
        ],
        if (shop.openNow != null) ...[
          const SizedBox(width: 7),
          Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
              decoration: BoxDecoration(
                  color: shop.openNow!
                      ? const Color(0xFFE2F8EB)
                      : const Color(0xFFF3F3F3),
                  borderRadius: BorderRadius.circular(7)),
              child: Text(shop.openNow! ? 'Open now' : 'Closed',
                  style: TextStyle(
                      fontSize: 9,
                      color: shop.openNow! ? const Color(0xFF168A54) : muted)))
        ]
      ]);
  Widget nearbyCard(NearbyListing entry) {
    final merchant = entry.merchant, directory = entry.directory;
    final d = area == null || entry.lat == null || entry.lng == null
        ? null
        : km(area!.lat, area!.lng, entry.lat!, entry.lng!);
    return InkWell(
        key: ValueKey('nearby-' + (merchant?.id ?? directory!.id)),
        onTap: () {
          if (merchant != null)
            openShop(merchant);
          else
            selectDirectory(directory!);
        },
        borderRadius: BorderRadius.circular(18),
        child: Container(
            width: 176,
            margin: const EdgeInsets.only(right: 11, bottom: 6),
            decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: const Color(0xFFEBEFEC))),
            clipBehavior: Clip.antiAlias,
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(
                  width: 176,
                  height: 102,
                  child: merchant?.photo.isNotEmpty == true
                      ? photo(merchant!.photo, size: 176)
                      : directory != null
                          ? onlinePhoto(directory, width: 176, height: 102)
                          : photo('', size: 176)),
              Padding(
                  padding: const EdgeInsets.fromLTRB(9, 8, 9, 7),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (merchant?.sponsored == true)
                          const Padding(
                              padding: EdgeInsets.only(bottom: 3),
                              child: Text('FEATURED IN YOUR AREA',
                                  style: TextStyle(
                                      fontSize: 9,
                                      color: Color(0xFF08794E),
                                      fontWeight: FontWeight.w800))),
                        Text(entry.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                color: ink,
                                fontSize: 12,
                                fontWeight: FontWeight.w700)),
                        const SizedBox(height: 4),
                        if (merchant?.identityVerified == true)
                          const Text('✓ Teyza Verified',
                              style: TextStyle(
                                  fontSize: 10,
                                  color: green,
                                  fontWeight: FontWeight.w800)),
                        if (directory != null &&
                            (directory.rating != null ||
                                directory.openNow != null))
                          shopFacts(directory),
                        const SizedBox(height: 3),
                        Text(
                            d == null
                                ? 'Nearby'
                                : d.toStringAsFixed(1) + ' km away',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(color: muted, fontSize: 10)),
                        Padding(
                            padding: const EdgeInsets.only(top: 7),
                            child: SizedBox(
                                width: double.infinity,
                                child: FilledButton(
                                    onPressed: () => merchant != null
                                        ? openShop(merchant)
                                        : selectDirectory(directory!),
                                    child: Text(teyzaListingAction(
                                        merchant?.shopCategory ??
                                            directory?.shopCategory ??
                                            'spaza', canShop: _merchantCanShop(merchant)))))),
                        if (directory?.photoAttributions.isNotEmpty == true)
                          Text(
                              'Photo: ' +
                                  (directory!.photoAttributions.first['name'] ??
                                      ''),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(color: muted, fontSize: 9))
                      ]))
            ])));
  }

  // Merchant category cards are public listings only. Never expose drafts,
  // owner-only wholesale prices or unapproved private seller accounts here.
  Widget merchantCategoryGrid(String type, List<NearbyListing> entries) {
    final tiles = entries.take(45).map((entry) {
      final merchant = entry.merchant, listing = entry.directory;
      final photoWidget = merchant != null && merchant.photo.isNotEmpty
          ? photo(merchant.photo, size: 180)
          : listing != null && listing.hasPhoto
              ? onlinePhoto(listing, width: 180, height: 130)
              : Container(
                  width: 180,
                  height: 130,
                  alignment: Alignment.center,
                  color: TeyzaDesign.softMint,
                  child: const Icon(Icons.storefront_outlined,
                      size: 54, color: TeyzaDesign.forest));
      // Google Places does not supply a shop's stock catalogue. Show product
      // counts only when Teyza has actually published inventory for this shop.
      final subtitle = merchant?.shopCategory == 'spaza' &&
              merchant!.rangeProducts.isNotEmpty
          ? '${merchant.rangeProducts.length} products on Teyza'
          : merchant?.shopCategory == 'variety' &&
                  merchant!.serviceHighlights.isNotEmpty
              ? '${merchant.serviceHighlights.length} published services'
              : listing?.origin == 'google_places'
                  ? 'Listed on Google Maps'
                  : (entry.merchant?.area ?? entry.directory?.area ?? '').isNotEmpty
                    ? (entry.merchant?.area ?? entry.directory?.area ?? '')
                    : 'Local business';
      return TeyzaMerchantGridItem(
          id: merchant?.id ?? listing!.id,
          name: entry.name,
          subtitle: subtitle,
          image: photoWidget,
          verified: merchant?.identityVerified == true,
          canShop: _merchantCanShop(merchant),
          onTap: () => merchant != null
              ? openShop(merchant)
              : selectDirectory(listing!));
    }).toList();
    return TeyzaMerchantGrid(
        categoryKey: type,
        merchants: tiles,
        onViewAll: () {},
        emptyLabel: area == null
            ? 'Choose your delivery area to discover nearby merchants.'
            : type == 'spaza'
                ? 'Spaza shops will appear here when nearby listings are available.'
                : 'Local businesses will appear here when nearby listings are available.');
  }

  Widget section(String title, {String? subtitle, Widget? action}) => Padding(
      padding: const EdgeInsets.fromLTRB(0, 20, 0, 12),
      child: Row(children: [
        Expanded(
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title,
              style: const TextStyle(
                  fontWeight: FontWeight.w900, fontSize: 19, color: ink)),
          if (subtitle != null)
            Text(subtitle, style: const TextStyle(color: muted, fontSize: 11))
        ])),
        if (action != null) action
      ]));

  Widget categoryPicker() => Wrap(spacing: 8, runSpacing: 6, children: [
        ChoiceChip(
            label: const Text('Spaza Shops'),
            selected: discoveryType == 'spaza',
            onSelected: (_) => setDiscoveryType('spaza')),
        ChoiceChip(
            label: const Text('Wholesalers'),
            selected: discoveryType == 'wholesale',
            onSelected: (_) => setDiscoveryType('wholesale')),
        ChoiceChip(
            label: const Text('Local Businesses'),
            selected: discoveryType == 'variety',
            onSelected: (_) => setDiscoveryType('variety')),
      ]);

  Widget businessFilters({bool openDirectory = false}) => SingleChildScrollView(
      key: const PageStorageKey<String>('business-types'),
      scrollDirection: Axis.horizontal,
      child: Row(children: [
        for (final option in const <(String, String)>[
          ('all', 'All'),
          ('spaza', 'Spaza shops'),
          ('wholesale', 'Wholesalers'),
          ('variety', 'Local businesses')
        ])
          Padding(
              padding: const EdgeInsets.only(right: 8),
              child: ChoiceChip(
                  key: ValueKey('business-filter-${option.$1}'),
                  label: Text(option.$2),
                  selected: sellerFilter == option.$1,
                  showCheckmark: false,
                  selectedColor: deep,
                  backgroundColor: Colors.white,
                  labelStyle: TextStyle(
                      color: sellerFilter == option.$1 ? Colors.white : ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 12),
                  side: BorderSide(
                      color: sellerFilter == option.$1
                          ? deep
                          : const Color(0xFFE5ECE7)),
                  onSelected: (_) async {
                    await selectSellerFilter(option.$1);
                    if (openDirectory && mounted)
                      setState(() {
                        showAllSellers = true;
                        showAllShops = false;
                      });
                  }))
      ]));

  // Public directory listings may appear in yellow; only verified Teyza
  // merchants show green. Never use private or unapproved seller records here.
  List<NearbyListing> get nearbySellerEntries {
    if (area == null) return [];
    final query = search.trim().toLowerCase();
    final mapListings = displayedOnline
        .where((s) =>
            (sellerFilter == 'all' || s.shopCategory == sellerFilter) &&
            s.lat != null &&
            s.lng != null &&
            km(area!.lat, area!.lng, s.lat!, s.lng!) <= searchRadiusKm &&
            (query.isEmpty ||
                (s.name + ' ' + s.area + ' ' + s.address)
                    .toLowerCase()
                    .contains(query)))
        .toList();
    return mergeNearbyListings(nearbySellers, mapListings, area: area)
        .take(35)
        .toList();
  }

  Widget allSellersPage() {
    final sellers = nearbySellerEntries;
    return RefreshIndicator(
        onRefresh: () => load(),
        child: ListView.builder(
            key: const PageStorageKey<String>('all-nearby-sellers-page'),
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(16),
            itemCount: sellers.length + 1,
            itemBuilder: (context, index) {
              if (index == 0)
                return Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      businessFilters(),
                      section('All nearby sellers',
                          subtitle:
                              'Teyza verified and public directory listings around ' +
                                  locationName),
                      if (sellers.isEmpty)
                        empty('No sellers in this category yet',
                            'Choose another business type or shopping area.')
                    ]);
              return nearbyListingTile(sellers[index - 1]);
            }));
  }

  Widget sponsoredBanner(Map<String, dynamic> item) {
    final id = (item['shopId'] ?? '').toString(),
        image = (item['imageUrl'] ?? '').toString();
    final merchant = live.where((s) => s.id == id).toList();
    return SizedBox(
        width: 268,
        child: Card(
            clipBehavior: Clip.antiAlias,
            margin: const EdgeInsets.only(right: 10, bottom: 5),
            child: InkWell(
                onTap: () => merchant.isNotEmpty
                    ? openShop(merchant.first)
                    : setState(() => showAllShops = true),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (image.startsWith('https://'))
                        Image.network(image,
                            height: 121,
                            fit: BoxFit.cover,
                            errorBuilder: (_, error, stack) => const SizedBox(
                                height: 121,
                                child:
                                    Icon(Icons.storefront_outlined, size: 42)))
                      else
                        const SizedBox(
                            height: 121,
                            child: Icon(Icons.storefront_outlined, size: 42)),
                      Padding(
                          padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(children: [
                                  const Expanded(
                                      child: Text('SPONSORED · TEYZA ADS',
                                          style: TextStyle(
                                              fontWeight: FontWeight.w800,
                                              fontSize: 10,
                                              color: Color(0xFF0A7453)))),
                                  Tooltip(
                                      message: 'Report this ad',
                                      child: InkWell(
                                          onTap: () async {
                                            final email = Uri(
                                                scheme: 'mailto',
                                                path: 'support@teyza.co.za',
                                                queryParameters: {
                                                  'subject':
                                                      'Report Teyza sponsored ad',
                                                  'body': 'Advertisement ID: ' +
                                                      (item['id'] ?? '')
                                                          .toString() +
                                                      '\nReason: '
                                                });
                                            try {
                                              await launchUrl(email,
                                                  mode: LaunchMode
                                                      .externalApplication);
                                            } catch (_) {
                                              if (mounted)
                                                ScaffoldMessenger.of(context)
                                                    .showSnackBar(const SnackBar(
                                                        content: Text(
                                                            'Email support@teyza.co.za to report this sponsored ad.')));
                                            }
                                          },
                                          child: const Padding(
                                              padding: EdgeInsets.all(4),
                                              child: Icon(Icons.flag_outlined,
                                                  size: 16,
                                                  color: Color(0xFF6C7880)))))
                                ]),
                                const SizedBox(height: 3),
                                Text(
                                    (item['title'] ?? 'Local offer').toString(),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w800)),
                                Text(
                                    (item['shopName'] ?? 'Local business')
                                        .toString(),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        color: muted, fontSize: 11)),
                                Text((item['message'] ?? '').toString(),
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        fontSize: 11, color: ink)),
                              ]))
                    ]))));
  }

  Widget _homeNotice(String message, {VoidCallback? onRetry}) => Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.fromLTRB(14, 12, 10, 12),
      decoration: BoxDecoration(
          color: const Color(0xFFF8F0DF),
          borderRadius: BorderRadius.circular(16)),
      child: Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
        const Icon(Icons.info_outline_rounded,
            color: Color(0xFF7B5D1C), size: 20),
        const SizedBox(width: 10),
        Expanded(
            child: Text(message,
                style:
                    const TextStyle(color: Color(0xFF675532), fontSize: 12))),
        if (onRetry != null)
          TextButton(onPressed: onRetry, child: const Text('Retry')),
      ]));

  Widget _homeWelcome() => Padding(
      padding: const EdgeInsets.fromLTRB(0, 10, 0, 14),
      child: Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(24),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
            colors: [Color(0xFF003A46), Color(0xFF0B7066), Color(0xFF315F3F)]),
          boxShadow: const [BoxShadow(color: Color(0x22003A46), blurRadius: 18, offset: Offset(0, 8))]),
        child: Row(children: [
          const Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('DISCOVER NEAR YOU', style: TextStyle(color: Color(0xFFF1DB8C), fontSize: 10, letterSpacing: 1.2, fontWeight: FontWeight.w800)),
            SizedBox(height: 10),
            Text('Good things, close to home.', style: TextStyle(color: Colors.white, fontSize: 25, height: 1.13, fontWeight: FontWeight.w900)),
            SizedBox(height: 8),
            Text('Your local shops. Your local businesses.', style: TextStyle(color: TeyzaDesign.mint, fontSize: 13, height: 1.4)),
          ])),
          if (MediaQuery.sizeOf(context).width >= 350) ...[
            const SizedBox(width: 12),
            Container(width: 62, height: 62, decoration: BoxDecoration(color: const Color(0x25FFFFFF), borderRadius: BorderRadius.circular(22)),
              child: const Icon(Icons.storefront_rounded, color: Color(0xFFF1DB8C), size: 35)),
          ],
        ]),
      ));

  bool get _showNearbyMarketplace => widget.nearbyMarketplaceEnabled ??
      (widget.enableBackgroundServices && const bool.fromEnvironment(
        'TEYZA_NEARBY_MAP_ENABLED', defaultValue: false));

  Future<List<OnlineShop>> _loadNearbyMapDirectory(
      LatLng center, String kind, int radius) async {
    final current = area;
    if (current == null) return [];
    final requested = Area('Map search', current.city, center.latitude, center.longitude);
    if (widget.directoryLoader != null) {
      return widget.directoryLoader!(requested, kind, radius);
    }
    // The prepared candidate already uses the public Teyza VPS directory.
    // Coordinates and radius are authoritative; a panned search does not
    // change the saved delivery address or the confirmed shopping location.
    return findOnlineShops(latitude: center.latitude, longitude: center.longitude,
        category: kind, radiusKm: radius);
  }

  Shop? _currentNearbyMerchant(String? id) {
    if (id == null || catalogueError != null) return null;
    for (final shop in live) {
      if (shop.id == id && shop.identityVerified) return shop;
    }
    return null;
  }

  Future<void> _openNearbyOfferPreview({
    required String name, required String description, required String group,
    required String? merchantId, required LatLng point, required String address,
  }) async {
    if (!mounted || _nearbyOfferOpen) return;
    setState(() => _nearbyOfferOpen = true);
    try {
      await showNearbyOffers(context, name, () async {
      await Future<void>.delayed(Duration.zero);
      if (mounted && merchantId != null) await load(silent: true);
      if (!mounted) throw StateError('Business preview closed.');
      final merchant = _currentNearbyMerchant(merchantId);
      final canOrder = _merchantCanShop(merchant);
      final wholesale = group == 'wholesale';
      final service = !nearbyProductBusiness(group);
      VoidCallback? enquiry(String message) {
        if (merchant == null || !merchant.liveChat ||
            !ShopperChatApi.isTeyzaShop(merchant.id)) return null;
        return () {
          final current = _currentNearbyMerchant(merchantId);
          if (mounted && current != null && current.liveChat &&
              ShopperChatApi.isTeyzaShop(current.id)) {
            chatWithShop(current, message: message);
          }
        };
      }
      final chat = enquiry('Hi, I would like to know more about your business.');
      final booking = service ? enquiry('Hi, I would like to request a booking. Please confirm availability and price.') : null;
      final offers = <NearbyOffer>[];
      if (merchant != null && merchant.shopCategory == 'spaza') {
        final stockById = {for (final p in merchant.products) p.id: p};
        for (final product in merchant.rangeProducts) {
          final stock = stockById[product.id];
          final canAdd = canOrder && stock != null && canAddFromShop(merchant, stock);
          Future<int> adjust(int delta) async {
            final current = _currentNearbyMerchant(merchantId);
            if (!mounted || current == null || (delta > 0 && !_merchantCanShop(current))) {
              throw StateError('Online ordering is not currently available.');
            }
            final matching = current.products.where((p) => p.id == product.id);
            if (matching.isEmpty || (delta > 0 && !canAddFromShop(current, matching.first))) {
              throw StateError('Published stock is no longer available.');
            }
            await quantityForShop(current, matching.first, delta);
            return basketShop?.id == current.id ? (cart[product.id] ?? 0) : 0;
          }
          offers.add(NearbyOffer(id: product.id, name: product.name, detail: product.category,
            price: product.priceCents > 0 ? rand(product.priceCents) : 'Ask shop for price',
            availability: stock == null ? 'Confirm availability with the shop' :
              stock.inStock && stock.stock > 0 ? 'In stock: ' + stock.stock.toString() : 'Out of stock',
            image: photo(product.picture, size: 72, icon: Icons.shopping_bag_outlined),
            quantity: basketShop?.id == merchant.id ? (cart[product.id] ?? 0) : 0,
            stock: stock?.stock ?? 0, add: canAdd ? () => adjust(1) : null,
            remove: canAdd ? () => adjust(-1) : null,
            enquire: !canAdd ? enquiry('Hi, is ' + product.name + ' available?') : null));
        }
      }
      if (merchant != null && merchant.shopCategory == 'variety') {
        for (final offer in merchant.serviceHighlights) {
          final id = (offer['id'] ?? '').toString().trim();
          final title = (offer['name'] ?? '').toString().trim();
          if (id.isEmpty || title.isEmpty) continue;
          final kind = offer['kind'] == 'product' ? 'Product' : 'Service';
          final detail = (offer['description'] ?? '').toString().trim();
          offers.add(NearbyOffer(id: id, name: title,
            detail: detail.isEmpty ? kind : '$kind · $detail',
            price: businessOfferTerms(offer), availability: 'Confirm with the business',
            image: photo((offer['imageUrl'] ?? '').toString(), size: 72,
              icon: offer['kind'] == 'product' ? Icons.shopping_bag_outlined : Icons.design_services_outlined),
            enquire: enquiry(offer['kind'] == 'product'
              ? 'Hi, I would like to enquire about $title.'
              : 'Hi, I would like to request a booking for $title. Please confirm availability and price.')));
        }
      }
      // Wholesale terms and retail/service enquiries retain the existing
      // permissions. A directory entry alone is never a selling entitlement.
      final accent = teyzaMapCategoryColor(group);
      final today = merchant == null ? '' : nearbyTradingHoursLabel(merchant.hours);
      final unavailable = wholesale ? 'Wholesale ordering requires approved business access.'
        : service ? (booking == null
          ? 'This business is not available for bookings right now. You can still find its location.'
          : 'Booking requests are sent to the business for confirmation.')
        : !canOrder
          ? 'The shop is not available right now. Online buying has not been enabled or could not be verified.'
          : !offers.any((offer) => offer.add != null)
          ? 'No products are currently available to buy online.'
          : '';
      final picture = merchant == null ? '' : merchant.photo.isNotEmpty ? merchant.photo : merchant.logo;
      final preview = widget.enableBackgroundServices && teyzaMapboxEnabled
        ? TeyzaNativeMap(key: ValueKey('offer-map-' + group + '-' + point.toString()),
            center: point, origin: point, radius: 1, confirmed: true,
            preview: true, cameraRevision: 0, topInset: 0, bottomInset: 0,
            businesses: [TeyzaMapPoint('selected-business', point, group, merchant != null)],
            selected: 'selected-business', focus: point,
            onSelect: (_) {}, onCenterChanged: (_) {}, onPan: () {})
        : ColoredBox(color: accent.withValues(alpha: .08), child: Center(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Icon(Icons.location_on_outlined, color: accent, size: 32),
              const SizedBox(height: 5),
              const Text('Map preview unavailable', textAlign: TextAlign.center,
                style: TextStyle(fontSize: 11)),
            ])));
      return NearbyOfferData(description: description,
        verified: merchant?.identityVerified == true,
        accent: accent, service: service, canBuy: canOrder,
        address: address, hours: today, unavailable: unavailable,
        businessImage: picture.isNotEmpty ? photo(picture, size: 66)
          : ColoredBox(color: accent.withValues(alpha: .10),
              child: Icon(teyzaDiscoveryIcon(group), size: 32, color: accent)),
        mapPreview: preview,
        directions: () => unawaited(openDirections(name: name, address: address,
          latitude: point.latitude, longitude: point.longitude)),
        booking: booking,
        heading: wholesale ? 'Wholesale information' :
          service ? 'Services & offerings' : 'Products & offerings',
        online: canOrder ? 'Online shopping available' : 'Online checkout not enabled',
        delivery: canOrder && merchant?.delivery == true
          ? 'Delivery available · coverage and fees checked at checkout'
          : 'Delivery not enabled for online orders',
        collection: canOrder && merchant?.pickup == true ? 'Collection available'
          : 'Collection not enabled for online orders',
        payment: canOrder && merchant?.onlinePaymentsEnabled == true &&
          merchant?.onlinePaymentsReady == true ? 'Online card payment available'
          : 'Online card payment not confirmed',
        empty: wholesale ? 'Supplier catalogues and terms are available to eligible business accounts.'
          : merchantId != null && merchant == null
          ? 'The verified business catalogue could not refresh.'
          : 'No products or services have been published here yet.',
        offers: offers, chat: chat,
        cartCount: () => basketShop?.id == merchantId ? count : 0,
        cartSummary: () => basketShop?.id == merchantId
          ? count.toString() + (count == 1 ? ' item · ' : ' items · ') + rand(total)
          : '0 items',
        basket: canOrder ? openBasket : null);
      });
    } finally {
      if (mounted) setState(() => _nearbyOfferOpen = false);
    }
  }

  List<NearbyMapBusiness> _composeNearbyMapBusinesses(List<OnlineShop> places) {
    final entries = mergeNearbyListings(live, places);
    final result = <NearbyMapBusiness>[];
    for (final item in entries) {
      final merchant = item.merchant, directory = item.directory;
      // Do not combine latitude from one record with longitude from another.
      final merchantPoint = validNearbyPoint(merchant?.latitude, merchant?.longitude);
      final lat = merchantPoint ? merchant!.latitude : directory?.lat;
      final lng = merchantPoint ? merchant!.longitude : directory?.lng;
      if (!validNearbyPoint(lat, lng)) continue;
      final classification = teyzaDiscoveryClassification(
          shopCategory: merchant?.shopCategory ?? directory?.shopCategory ?? 'variety',
          businessType: merchant?.businessType ?? '',
          placeTypes: directory?.types ?? const [], name: item.name);
      final intro = merchant?.businessListingIntroduction.trim() ?? '';
      final address = (merchant?.address.trim().isNotEmpty ?? false)
          ? merchant!.address : (directory?.address ?? merchant?.area ?? '');
      final ownerPhone = nearbyPhone(merchant?.phone ?? '');
      final publicPhone = nearbyPhone(directory?.phone ?? '');
      final canChat = catalogueError == null && merchant != null &&
          merchant.identityVerified && merchant.liveChat && ShopperChatApi.isTeyzaShop(merchant.id);
      final canShop = merchant != null && _merchantCanShop(merchant);
      final photo = merchant != null && merchant.identityVerified
          ? (merchant.photo.isNotEmpty ? merchant.photo : merchant.logo) : '';
      final tradingHours = merchant != null && merchant.identityVerified
          ? nearbyTradingHoursLabel(merchant.hours) : '';
      final point = LatLng(lat!, lng!);
      void showOffers() => unawaited(_openNearbyOfferPreview(name: item.name,
        description: intro.isNotEmpty ? intro : teyzaDiscoveryCategoryLabel(classification.$2),
        group: classification.$1, merchantId: merchant?.id, point: point, address: address));
      result.add(NearbyMapBusiness(
        id: merchant != null ? 'teyza-${merchant.id}' : 'directory-${directory!.id}',
        name: item.name, category: classification.$1,
        description: intro.isNotEmpty ? intro : teyzaDiscoveryCategoryLabel(classification.$2),
        point: point, address: address, photo: photo,
        phone: ownerPhone.isNotEmpty ? ownerPhone : publicPhone,
        verified: merchant?.identityVerified == true,
        hoursLabel: merchant != null && tradingHours.isNotEmpty
            ? shopHoursLabel(merchant.hours) : '',
        tradingHours: tradingHours,
        rating: merchant?.identityVerified == true ? merchant!.rating : null,
        ratingCount: merchant?.identityVerified == true ? merchant!.ratingCount : 0,
        offerLabel: nearbyOfferLabel(classification.$1, canShop: canShop),
        onOffers: showOffers,
        onOpenDetails: classification.$1 == 'wholesale' ? null : showOffers,
        onProfile: () => merchant != null ? openShop(merchant) : selectDirectory(directory!),
        onDirections: () => unawaited(openDirections(name: item.name,
            address: address, latitude: lat, longitude: lng)),
        onChat: merchant != null && canChat ? () {
          final matches = live.where((s) => catalogueError == null && s.id == merchant.id &&
              s.identityVerified && s.liveChat && ShopperChatApi.isTeyzaShop(s.id));
          if (matches.isNotEmpty) chatWithShop(matches.first);
        } : null,
        onShop: merchant != null && canShop ? showOffers : null,
      ));
    }
    return result;
  }

  bool get _nearbyLocationConfirmed => area != null &&
      validNearbyPoint(area!.lat, area!.lng);

  Widget _nearbyMapSection() => SafeArea(bottom: false, child: TeyzaNearbyMarketplace(
      origin: _nearbyLocationConfirmed ? LatLng(area!.lat, area!.lng) : const LatLng(-28.5, 25.0),
      locationLabel: locationName, locationConfirmed: _nearbyLocationConfirmed,
      originIsGps: _nearbyLocationConfirmed && _usingGps,
      nativeMap: widget.enableBackgroundServices && teyzaMapboxEnabled,
      loadDirectory: _loadNearbyMapDirectory, compose: _composeNearbyMapBusinesses,
      onChooseLocation: () => unawaited(areaSheet()),
      onNotifications: () => unawaited(openBellNotifications()),
      onAccount: () => navigateToTab(4),
      onRefreshMerchants: () => load(silent: true),
      externalLauncher: widget.externalLauncher));

  bool get _nearbyHomeReady => _showNearbyMarketplace;

  Widget homePage() => _nearbyHomeReady ? _nearbyMapSection() : RefreshIndicator(
      onRefresh: () async {
        await Future.wait<void>([
          load(),
          reloadOnline(),
          reloadOtherBusinesses(),
          reloadSponsoredAds()
        ]);
      },
      child: ListView(
          key: const PageStorageKey<String>('shopper-home'),
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 28),
          children: [
            if (!_showNearbyMarketplace || area == null) _homeWelcome(),
            if (locationWarning != null)
              _homeNotice(locationWarning!, onRetry: areaSheet),
            if (deliveryProfileWarning != null)
              _homeNotice(deliveryProfileWarning!),
            if (area == null)
              Padding(
                  padding: const EdgeInsets.only(bottom: 15),
                  child: Material(
                      color: TeyzaDesign.forest,
                      borderRadius: BorderRadius.circular(20),
                      child: InkWell(
                          key: const ValueKey('home-choose-area'),
                          onTap: areaSheet,
                          borderRadius: BorderRadius.circular(20),
                          child: const Padding(
                              padding: EdgeInsets.all(18),
                              child: Row(children: [
                                Icon(Icons.near_me_outlined,
                                    color: TeyzaDesign.mint, size: 27),
                                SizedBox(width: 13),
                                Expanded(
                                    child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                      Text('Make it local',
                                          style: TextStyle(
                                              color: Colors.white,
                                              fontSize: 17,
                                              fontWeight: FontWeight.w700)),
                                      SizedBox(height: 4),
                                      Text(
                                          'Choose your area to find shops and businesses nearby. No sign-in needed.',
                                          style: TextStyle(
                                              color: Color(0xFFCEE3D5),
                                              fontSize: 12,
                                              height: 1.4)),
                                    ])),
                                SizedBox(width: 10),
                                Icon(Icons.arrow_forward_rounded,
                                    color: Colors.white, size: 21),
                              ]))))),
            TeyzaMarketplaceHub(onDestination: openMarketplaceDestination),
            const SizedBox(height: 8),
            if (!_showNearbyMarketplace) ...[
            section('Shop in your community',
                subtitle: area == null
                    ? 'A local shop is just around the corner'
                    : 'Independent shops around ' + locationName,
                action: TextButton(
                    onPressed: () => openMarketplaceDestination('spaza'),
                    child: const Text('See all'))),
            if (homeSpazaListings.isNotEmpty)
              merchantCategoryGrid('spaza', homeSpazaListings)
            else if (loading || (loadingOnline && discoveryType == 'spaza'))
              const ShopperShelfLoading(label: 'Finding neighbourhood shops…')
            else
              merchantCategoryGrid('spaza', const <NearbyListing>[]),
            if (onlineWarning != null)
              Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: _homeNotice(onlineWarning!, onRetry: reloadOnline)),
            section('Businesses nearby',
                subtitle: 'Manufacturers, product sellers, food and services',
                action: TextButton(
                    onPressed: () => openMarketplaceDestination('businesses'),
                    child: const Text('See all'))),
            if (nearbyOtherBusinesses.isNotEmpty)
              merchantCategoryGrid('businesses', nearbyOtherBusinesses)
            else if (loadingOtherBusinesses)
              const ShopperShelfLoading(label: 'Finding local businesses…')
            else
              merchantCategoryGrid('businesses', const <NearbyListing>[]),
            if (otherBusinessesWarning != null)
              Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: _homeNotice(otherBusinessesWarning!,
                      onRetry: reloadOtherBusinesses)),
            ],
            if (catalogueError != null)
              _homeNotice(catalogueError!, onRetry: () => load()),
            section('Everyday essentials',
                subtitle: homeGroceryProducts.isNotEmpty
                    ? 'Published stock from shops near you'
                    : 'Browse products by category',
                action: TextButton(
                    onPressed: () => navigateToTab(1),
                    child: const Text('Shop all'))),
            if (homeGroceryProducts.isNotEmpty)
              productShelf(homeGroceryProducts)
            else
              TeyzaHomeProductCategories(onSelect: browseProductCategory),
            if (homeGroceryProducts.isNotEmpty) ...[
              section('Shop by category',
                  subtitle: 'Find your everyday favourites'),
              TeyzaHomeProductCategories(onSelect: browseProductCategory),
            ],
            if (_eligibleHomeAds.isNotEmpty) ...[
              const SizedBox(height: 24),
              sponsoredGroceryHero(
                  _eligibleHomeAds[_sponsoredIndex % _eligibleHomeAds.length],
                  _sponsoredIndex % _eligibleHomeAds.length,
                  _eligibleHomeAds.length),
            ],
            const SizedBox(height: 22),
            Material(
                key: const ValueKey('teyza-wholesale-supply-entry'),
                color: Colors.white,
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(18),
                    side: const BorderSide(color: TeyzaDesign.border)),
                child: ListTile(
                    leading:
                        const Icon(Icons.inventory_2_outlined, color: deep),
                    title: const Text('Wholesalers & stock supply',
                        style: TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: const Text(
                        'Business purchasing for approved spaza owners'),
                    trailing: const Icon(Icons.chevron_right_rounded),
                    onTap: () => openMarketplaceDestination('wholesale'))),
            const SizedBox(height: 12),
            Material(
                color: TeyzaDesign.softMint,
                borderRadius: BorderRadius.circular(18),
                child: ListTile(
                    leading:
                        const Icon(Icons.add_business_outlined, color: deep),
                    title: const Text('Your business belongs here',
                        style: TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: const Text(
                        'Shops, services, salons and local specialists. Get started with Teyza.'),
                    trailing:
                        const Icon(Icons.arrow_forward_rounded, color: deep),
                    onTap: () => openOwnerWorkspace())),
            const SizedBox(height: 22),
            if (online.any((shop) => shop.origin == 'google_places'))
              const Text(
                  'Google Maps · Business information supplied by Google.',
                  style: TextStyle(color: muted, fontSize: 10))
            else if (online.any((shop) => shop.origin == 'overture_maps'))
              const Text('Overture Maps Foundation and data contributors · docs.overturemaps.org/attribution/', style: TextStyle(color: muted, fontSize: 10))
            else if (online.any((shop) => shop.origin == 'openstreetmap'))
              const Text(
                  'Public shop data · © OpenStreetMap contributors (ODbL).',
                  style: TextStyle(color: muted, fontSize: 10)),
          ]));

  List<Shop> get _deliverySellers =>
      nearbyReal.where((shop) => shop.delivery).toList();
  void _serviceShops(String title, List<Shop> sellers) {
    if (sellers.isEmpty) return;
    showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        backgroundColor: pale,
        isScrollControlled: true,
        builder: (sheetContext) => SafeArea(
            child: ConstrainedBox(
                constraints: BoxConstraints(
                    maxHeight: MediaQuery.sizeOf(sheetContext).height * .7),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Padding(
                      padding: const EdgeInsets.fromLTRB(18, 4, 18, 12),
                      child: Text(title,
                          style: const TextStyle(
                              fontSize: 21,
                              color: ink,
                              fontWeight: FontWeight.w900))),
                  Flexible(
                      child: ListView(
                          shrinkWrap: true,
                          children: sellers
                              .map((shop) => ListTile(
                                  leading: photo(shop.photo, size: 51),
                                  title: Text(shop.name),
                                  subtitle: Text(shop.area),
                                  trailing: const Icon(
                                      Icons.arrow_forward_ios_rounded,
                                      size: 15),
                                  onTap: () {
                                    Navigator.of(sheetContext).pop();
                                    openShop(shop);
                                  }))
                              .toList())),
                  const SizedBox(height: 14)
                ]))));
  }

  Widget _serviceCard(
          String label, String description, IconData icon, List<Shop> shops,
          {Color accent = green}) =>
      Padding(
          padding: const EdgeInsets.only(bottom: 11),
          child: Material(
              color: Colors.white,
              borderRadius: BorderRadius.circular(18),
              child: InkWell(
                  borderRadius: BorderRadius.circular(18),
                  onTap:
                      shops.isEmpty ? null : () => _serviceShops(label, shops),
                  child: Padding(
                      padding: const EdgeInsets.all(15),
                      child: Row(children: [
                        Container(
                            width: 49,
                            height: 49,
                            decoration: BoxDecoration(
                                color: const Color(0xFFE5F6EE),
                                borderRadius: BorderRadius.circular(16)),
                            child: Icon(icon, size: 26, color: accent)),
                        const SizedBox(width: 14),
                        Expanded(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                              Text(label,
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w900,
                                      color: ink,
                                      fontSize: 16)),
                              const SizedBox(height: 4),
                              Text(description,
                                  style: const TextStyle(
                                      color: muted, fontSize: 12))
                            ])),
                        Column(children: [
                          Text(shops.isEmpty ? '—' : shops.length.toString(),
                              style: const TextStyle(
                                  color: green,
                                  fontSize: 19,
                                  fontWeight: FontWeight.w900)),
                          const Text('shops',
                              style: TextStyle(color: muted, fontSize: 10))
                        ]),
                        const SizedBox(width: 4),
                        const Icon(Icons.chevron_right_rounded, color: muted)
                      ])))));
  Widget servicesPage() =>
      ListView(padding: const EdgeInsets.fromLTRB(16, 18, 16, 28), children: [
        const Text('Services offered',
            style: TextStyle(
                color: ink, fontSize: 26, fontWeight: FontWeight.w900)),
        const SizedBox(height: 6),
        const Text(
            'Explore services confirmed by shops registered on Teyza. '
            'Directory-only businesses have not verified their services.',
            style: TextStyle(color: muted, fontSize: 13)),
        const SizedBox(height: 18),
        _serviceCard(
            'Home delivery',
            'Shops that say they can deliver to customers',
            Icons.local_shipping_rounded,
            _deliverySellers),
        _serviceCard(
            'Click & collect',
            'Order enquiries and collection at the shop',
            Icons.shopping_bag_rounded,
            nearbyReal.where((s) => s.pickup).toList()),
        _serviceCard(
            'Card payments',
            'Merchants who have confirmed card acceptance',
            Icons.credit_card_rounded,
            nearbyReal.where((s) => s.acceptsCard == true).toList()),
        _serviceCard(
            'Cashback',
            'Merchants who have confirmed cashback availability',
            Icons.account_balance_wallet_rounded,
            nearbyReal.where((s) => s.cashback == true).toList()),
        const SizedBox(height: 12),
        Material(
            color: const Color(0xFFE0F2EA),
            borderRadius: BorderRadius.circular(17),
            child: ListTile(
                onTap: areaSheet,
                leading: const Icon(Icons.place_rounded, color: green),
                title: const Text('Services in your area',
                    style: TextStyle(fontWeight: FontWeight.w800)),
                subtitle:
                    Text(area == null ? 'Choose your location' : locationName),
                trailing: const Icon(Icons.keyboard_arrow_right_rounded)))
      ]);

  Widget deliveryPage() =>
      ListView(padding: const EdgeInsets.fromLTRB(16, 18, 16, 28), children: [
        const Text('Delivery services',
            style: TextStyle(
                fontSize: 26, fontWeight: FontWeight.w900, color: ink)),
        const SizedBox(height: 6),
        const Text(
            'Find a participating shop offering delivery, check its '
            'listed products, and ask the shop to confirm an order.',
            style: TextStyle(color: muted, fontSize: 13)),
        const SizedBox(height: 18),
        Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
                gradient: const LinearGradient(
                    colors: [Color(0xFF0B6E59), Color(0xFF063E37)]),
                borderRadius: BorderRadius.circular(22)),
            child: Row(children: [
              const Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                    Text('LOCAL DELIVERY',
                        style: TextStyle(
                            color: Color(0xFFAEF0D7),
                            fontSize: 11,
                            fontWeight: FontWeight.w900,
                            letterSpacing: 1.1)),
                    SizedBox(height: 7),
                    Text('Your neighbourhood, delivered.',
                        style: TextStyle(
                            color: Colors.white,
                            fontSize: 23,
                            fontWeight: FontWeight.w900,
                            height: 1.1)),
                    SizedBox(height: 12),
                    Text(
                        'Delivery availability and fees are confirmed by each shop.',
                        style:
                            TextStyle(color: Color(0xFFD6F3E7), fontSize: 12))
                  ])),
              const Icon(Icons.delivery_dining_rounded,
                  color: Colors.white, size: 78)
            ])),
        section('Shops offering delivery',
            subtitle: area == null
                ? 'Set your location to see nearby merchants'
                : 'Participating shops around ' + locationName,
            action: TextButton(
                onPressed: areaSheet, child: const Text('Change area'))),
        if (_deliverySellers.isEmpty)
          empty('No confirmed delivery shops nearby',
              'You can still browse Spaza Shops and Other Retail. More delivery partners are joining.')
        else
          ..._deliverySellers.map(shopTile),
        const SizedBox(height: 12),
        Material(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            child: const Padding(
                padding: EdgeInsets.all(16),
                child: Row(children: [
                  Icon(Icons.info_outline_rounded, color: green),
                  SizedBox(width: 12),
                  Expanded(
                      child: Text(
                          'Teyza currently helps you find and contact shops. '
                          'Delivery estimates and payment must be confirmed with the merchant.',
                          style: TextStyle(color: muted, fontSize: 12)))
                ])))
      ]);

  Widget directoryCircle(OnlineShop s) => InkWell(
      onTap: () => selectDirectory(s),
      borderRadius: BorderRadius.circular(20),
      child: Container(
          width: 194,
          margin: const EdgeInsets.only(right: 12, bottom: 8),
          padding: const EdgeInsets.all(9),
          decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(20),
              boxShadow: const [
                BoxShadow(
                    color: Color(0x0A010F1C),
                    offset: Offset(0, 4),
                    blurRadius: 11)
              ]),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            onlinePhoto(s, width: 176, height: 109),
            const SizedBox(height: 7),
            Text(s.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    color: ink, fontSize: 13, fontWeight: FontWeight.w900)),
            const SizedBox(height: 4),
            Row(children: [
              const Icon(Icons.location_on_outlined, color: green, size: 13),
              Expanded(
                  child: Text(
                      area != null && s.lat != null && s.lng != null
                          ? km(area!.lat, area!.lng, s.lat!, s.lng!)
                                  .toStringAsFixed(1) +
                              ' km away'
                          : 'Nearby shop',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: muted, fontSize: 11))),
              Text(
                  s.origin == 'google_places' ? 'Google Maps' : s.origin == 'overture_maps' ? 'Overture Maps' : s.origin == 'openstreetmap' ? 'OpenStreetMap' : 'Public directory',
                  style: const TextStyle(fontSize: 9, color: muted))
            ]),
            if (s.hasPhoto && s.photoAttributions.isNotEmpty)
              Text(
                  'Photo: ' +
                      (s.photoAttributions.first['name'] ??
                          'Google contributor'),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 9, color: muted))
          ])));

  Widget essentialsShelf() {
    const items = <(String, String, String)>[
      ('Bread', 'bread', 'Bakery'),
      ('Milk', 'milk', 'Dairy & Eggs'),
      ('Eggs', 'eggs', 'Dairy & Eggs'),
      ('Rice', 'rice', 'Pantry'),
      ('Maize meal', 'maize', 'Pantry'),
      ('Cooking oil', 'oil', 'Pantry'),
      ('Snacks', 'snacks', 'Snacks'),
      ('Cleaning', 'soap', 'Household')
    ];
    final matching =
        items.where((x) => category == 'All' || x.$3 == category).toList();
    if (matching.isEmpty)
      return empty('Find ' + category.toLowerCase() + ' nearby',
          'Open a participating shop to view its published products.');
    return SizedBox(
        height: 178,
        child: ListView(
            key: const PageStorageKey<String>('home-essential-categories'),
            scrollDirection: Axis.horizontal,
            children: matching
                .map((x) => Container(
                    width: 132,
                    margin: const EdgeInsets.only(right: 11),
                    child: Material(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(20),
                        child: InkWell(
                            key: ValueKey('essential-${x.$2}'),
                            onTap: () => findEssential(x.$1),
                            borderRadius: BorderRadius.circular(20),
                            child: Padding(
                                padding: const EdgeInsets.all(10),
                                child: Column(children: [
                                  Expanded(
                                      child: Image.asset(
                                          'assets/images/essentials/' +
                                              x.$2 +
                                              '.webp',
                                          fit: BoxFit.contain,
                                          semanticLabel:
                                              x.$1 + ' category photograph')),
                                  const SizedBox(height: 5),
                                  Text(x.$1,
                                      style: const TextStyle(
                                          fontWeight: FontWeight.w800,
                                          fontSize: 12)),
                                  Row(
                                      mainAxisAlignment:
                                          MainAxisAlignment.center,
                                      children: [
                                        const Flexible(
                                            child: Text('Find in a shop',
                                                maxLines: 1,
                                                style: TextStyle(
                                                    color: green,
                                                    fontSize: 10,
                                                    fontWeight:
                                                        FontWeight.w700))),
                                        IconButton(
                                            key: ValueKey(
                                                'find-essential-${x.$2}'),
                                            tooltip: 'Find ${x.$1} in a shop',
                                            onPressed: () =>
                                                findEssential(x.$1),
                                            constraints: const BoxConstraints(
                                                minWidth: 32, minHeight: 32),
                                            padding: EdgeInsets.zero,
                                            icon: const Icon(
                                                Icons.add_circle_outline,
                                                color: green,
                                                size: 20))
                                      ])
                                ]))))))
                .toList()));
  }

  Widget quickShop(Shop s) => InkWell(
      onTap: () => openShop(s),
      borderRadius: BorderRadius.circular(20),
      child: Container(
          width: 194,
          margin: const EdgeInsets.only(right: 12, bottom: 8),
          padding: const EdgeInsets.all(9),
          decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(20),
              boxShadow: const [
                BoxShadow(
                    color: Color(0x0A010F1C),
                    offset: Offset(0, 4),
                    blurRadius: 11)
              ]),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SizedBox(
                height: 109,
                width: 176,
                child: photo(s.photo, size: 176, icon: Icons.store)),
            const SizedBox(height: 7),
            Text(s.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    fontSize: 13, fontWeight: FontWeight.w900, color: ink)),
            const SizedBox(height: 4),
            Text(
                s.rangeProducts.isEmpty
                    ? 'Registered Teyza shop'
                    : s.rangeProducts.length.toString() + ' shop products',
                style: const TextStyle(
                    fontSize: 10, color: green, fontWeight: FontWeight.w700))
          ])));

  Widget productShelf(List<ShopProduct> items) {
    if (items.isEmpty)
      return empty(
          'No products to display', 'Choose another category or area.');
    return SizedBox(
        height: 176 + MediaQuery.textScalerOf(context).scale(104),
        child: ListView(
            key: const PageStorageKey<String>('home-featured-products'),
            scrollDirection: Axis.horizontal,
            children: items.take(18).map((entry) {
              final p = entry.product;
              final added =
                  basketShop?.id == entry.shop.id ? (cart[p.id] ?? 0) : 0;
              final canAdd = canAddFromShop(entry.shop, p) && added < p.stock;
              return Container(
                  width: 166,
                  margin: const EdgeInsets.only(right: 10),
                  child: Material(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(18),
                      child: InkWell(
                          key: ValueKey(
                              'essential-product-${entry.shop.id}-${p.id}'),
                          borderRadius: BorderRadius.circular(18),
                          onTap: () => openShop(entry.shop),
                          child: Padding(
                              padding: const EdgeInsets.all(12),
                              child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Center(
                                        child: photo(p.picture,
                                            size: 104,
                                            icon: Icons.shopping_bag)),
                                    const SizedBox(height: 8),
                                    Text(p.name,
                                        maxLines: 2,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                            fontSize: 12,
                                            fontWeight: FontWeight.w800)),
                                    Text(entry.shop.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                            fontSize: 11,
                                            color: muted,
                                            fontWeight: FontWeight.w700)),
                                    const Spacer(),
                                    Row(children: [
                                      Expanded(
                                          child: Text(
                                              p.priceCents > 0
                                                  ? rand(p.priceCents)
                                                  : 'Ask shop for price',
                                              style: TextStyle(
                                                  fontSize: p.priceCents > 0
                                                      ? 17
                                                      : 12,
                                                  fontWeight: FontWeight.w800,
                                                  color: ink))),
                                      IconButton(
                                          key: ValueKey(
                                              'add-essential-${entry.shop.id}-${p.id}'),
                                          tooltip:
                                              'Add ${p.name} from ${entry.shop.name} to cart',
                                          onPressed: canAdd
                                              ? () => quantityForShop(
                                                  entry.shop, p, 1)
                                              : null,
                                          constraints: const BoxConstraints(
                                              minWidth: 36, minHeight: 36),
                                          padding: EdgeInsets.zero,
                                          icon: Icon(Icons.add_circle,
                                              color: canAdd ? deep : muted,
                                              size: 28))
                                    ]),
                                    const Row(children: [
                                      Expanded(
                                          child: Text('View this shop',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: TextStyle(
                                                  color: muted, fontSize: 11))),
                                      SizedBox(width: 5),
                                      Icon(Icons.arrow_forward_rounded,
                                          color: muted, size: 13),
                                    ])
                                  ])))));
            }).toList()));
  }

  Widget shopTile(Shop s) => Card(
      color: Colors.white,
      elevation: 0,
      margin: const EdgeInsets.only(bottom: 11),
      child: InkWell(
          onTap: () => openShop(s),
          child: Padding(
              padding: const EdgeInsets.all(13),
              child: Row(children: [
                photo(s.photo, size: 84),
                const SizedBox(width: 12),
                Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      Row(children: [
                        Expanded(
                            child: Text(s.name,
                                style: const TextStyle(
                                    fontSize: 16,
                                    fontWeight: FontWeight.w900))),
                        if (s.sponsored)
                          const Text('Sponsored',
                              style: TextStyle(color: green, fontSize: 11))
                      ]),
                      Text(s.area,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(color: muted, fontSize: 11)),
                      merchantTrust(s),
                      const SizedBox(height: 7),
                      Text(
                          (s.shopCategory == 'wholesale'
                                  ? 'Wholesaler listing'
                                  : s.rangeProducts.isEmpty
                                      ? 'Products not yet published'
                                      : s.rangeProducts.length.toString() +
                                          ' products') +
                              (distance(s) != null
                                  ? ' · ' +
                                      distance(s)!.toStringAsFixed(1) +
                                      ' km'
                                  : ''),
                          style: const TextStyle(
                              color: green,
                              fontSize: 12,
                              fontWeight: FontWeight.bold))
                    ])),
                const Icon(Icons.chevron_right, color: green)
              ]))));

  Widget nearbyListingTile(NearbyListing entry) {
    final seller = entry.merchant, publicPlace = entry.directory;
    final sellerImage = seller?.photo ?? '';
    final dist = area == null || entry.lat == null || entry.lng == null
        ? null
        : km(area!.lat, area!.lng, entry.lat!, entry.lng!);
    final subtitle = seller?.address.isNotEmpty == true
        ? seller!.address
        : publicPlace?.address.isNotEmpty == true
            ? publicPlace!.address
            : seller?.area ?? publicPlace?.area ?? '';
    return Card(
        key: ValueKey('seller-list-${seller?.id ?? publicPlace!.id}'),
        color: Colors.white,
        elevation: 0,
        margin: const EdgeInsets.only(bottom: 11),
        child: Padding(
            padding: const EdgeInsets.all(12),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              InkWell(
                  onTap: () => seller != null
                      ? openShop(seller)
                      : selectDirectory(publicPlace!),
                  borderRadius: BorderRadius.circular(14),
                  child: Row(children: [
                    sellerImage.isNotEmpty
                        ? photo(sellerImage, size: 84)
                        : publicPlace != null
                            ? onlinePhoto(publicPlace, width: 84, height: 84)
                            : photo('', size: 84),
                    const SizedBox(width: 12),
                    Expanded(
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                          Text(entry.name,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  color: ink,
                                  fontWeight: FontWeight.w800,
                                  fontSize: 15)),
                          const SizedBox(height: 4),
                          Text(subtitle,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style:
                                  const TextStyle(color: muted, fontSize: 11)),
                          if (seller?.identityVerified == true)
                            const Text('✓ Teyza Verified',
                                style: TextStyle(
                                    color: green,
                                    fontSize: 11,
                                    fontWeight: FontWeight.w800)),
                          if (publicPlace?.openNow != null)
                            shopFacts(publicPlace!),
                          if (dist != null)
                            Text(dist.toStringAsFixed(1) + ' km away',
                                style:
                                    const TextStyle(color: muted, fontSize: 11))
                        ])),
                    const Icon(Icons.chevron_right_rounded, color: green)
                  ])),
              const SizedBox(height: 10),
              SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                      onPressed: () => seller != null
                          ? openShop(seller)
                          : selectDirectory(publicPlace!),
                      icon: Icon(
                          (seller?.shopCategory ?? publicPlace?.shopCategory) ==
                                  'spaza'
                              ? Icons.shopping_bag_outlined
                              : Icons.info_outline,
                          size: 17),
                      label: Text(teyzaListingAction(seller?.shopCategory ??
                          publicPlace?.shopCategory ??
                          'spaza', canShop: _merchantCanShop(seller))))),
              if (publicPlace?.origin == 'google_places')
                const Text('Google Maps', style: TextStyle(color: muted, fontSize: 10)),
              if (publicPlace?.origin == 'overture_maps')
                const Text('Overture Maps Foundation and contributors', style: TextStyle(color: muted, fontSize: 10)),
            ])));
  }

  Widget allShopsPage() => RefreshIndicator(
      onRefresh: reloadOnline,
      child: ListView.builder(
          key: PageStorageKey<String>('shopper-shops-' + discoveryType),
          padding: const EdgeInsets.all(16),
          itemCount: nearbyListings.length + 1,
          itemBuilder: (context, index) {
            if (index == 0)
              return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    businessFilters(),
                    section(teyzaCategoryHeading(discoveryType),
                        subtitle: nearbyListings.length.toString() +
                            ' listings · ' +
                            (discoveryType == 'spaza'
                                ? 'Spaza Shops'
                                : discoveryType == 'wholesale'
                                    ? 'Wholesalers'
                                    : 'Local Businesses')),
                    Row(children: [
                      Expanded(
                          child: Text('Around ' + locationName,
                              style:
                                  const TextStyle(color: muted, fontSize: 12))),
                      TextButton.icon(
                          onPressed: loadingOnline || area == null
                              ? null
                              : () async {
                                  setState(() => widerSearch = !widerSearch);
                                  await reloadOnline();
                                },
                          icon: const Icon(Icons.radar_rounded, size: 17),
                          label: Text(
                              widerSearch ? 'Search closer' : 'Search wider'))
                    ]),
                    if (loadingOnline)
                      const Padding(
                          padding: EdgeInsets.all(14),
                          child: Center(child: CircularProgressIndicator())),
                    if (onlineWarning != null)
                      Text(onlineWarning!,
                          style: const TextStyle(color: muted)),
                    if (nearbyListings.isEmpty && !loadingOnline)
                      empty('Find your neighbourhood shops',
                          'Choose an area or search wider to discover more shops.'),
                    const SizedBox(height: 8)
                  ]);
            final entry = nearbyListings[index - 1];
            return nearbyListingTile(entry);
          }));

  Widget directoryPage(OnlineShop shop) => ListView(
          key: PageStorageKey<String>('public-shop-profile-${shop.id}'),
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 28),
          children: [
            ClipRRect(
                borderRadius: BorderRadius.circular(24),
                child: SizedBox(
                    width: double.infinity,
                    height: 248,
                    child: shop.hasPhoto ? onlinePhoto(shop, width: 450, height: 248)
                        : const DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(
                            begin: Alignment.topLeft, end: Alignment.bottomRight,
                            colors: [Color(0xFF003A46), Color(0xFF22756C), Color(0xFF456B48)])),
                          child: Center(child: Icon(Icons.storefront_rounded, color: Color(0xFFD2EACB), size: 100))))),
            if (shop.hasPhoto) ...[
              const SizedBox(height: 6),
              const Text('Business photo',
                  style: TextStyle(color: muted, fontSize: 11)),
              for (final credit in shop.photoAttributions)
                TextButton.icon(
                    onPressed: () async {
                      final url = Uri.tryParse(credit['url'] ?? '');
                      if (url != null && url.scheme == 'https') {
                        await launchUrl(url,
                            mode: LaunchMode.externalApplication);
                      }
                    },
                    icon: const Icon(Icons.open_in_new, size: 14),
                    label: Text('Photo by ' + (credit['name'] ?? ''))),
            ],
            const SizedBox(height: 16),
            if (shop.rating != null || shop.openNow != null)
              Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: shopFacts(shop)),
            Text(shop.name,
                style: const TextStyle(
                    fontSize: 27, fontWeight: FontWeight.w900, color: ink)),
            const SizedBox(height: 6),
            Text(shop.address.isNotEmpty ? shop.address : shop.area,
                style: const TextStyle(fontSize: 14, color: muted)),
            const SizedBox(height: 8),
            onlineProviderLabel(shop),
            if (shop.websiteUrl.startsWith('https://'))
              Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: OutlinedButton.icon(
                      key: ValueKey('public-shop-website-${shop.id}'),
                      onPressed: () async {
                        final url = Uri.tryParse(shop.websiteUrl);
                        if (url != null && url.scheme == 'https') {
                          final opened =
                              await (widget.externalLauncher?.call(url) ??
                                  launchUrl(url,
                                      mode: LaunchMode.externalApplication));
                          if (!opened && mounted)
                            ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(
                                    content: Text(
                                        'Website unavailable. Try again later.')));
                        }
                      },
                      icon: const Icon(Icons.language_outlined),
                      label: const Text('View official business website'))),
            if (shop.types.isNotEmpty)
              Padding(
                  padding: const EdgeInsets.only(top: 11),
                  child: Wrap(spacing: 6, runSpacing: 6, children: [
                    for (final category in shop.types.take(5))
                      Chip(
                          label: Text(category.replaceAll('_', ' '),
                              style: const TextStyle(fontSize: 11)),
                          visualDensity: VisualDensity.compact),
                  ])),
            const SizedBox(height: 12),
            if (['google_places','overture_maps'].contains(shop.origin) &&
                verifiedMerchantFor(shop) == null)
              Container(
                  padding: const EdgeInsets.all(13),
                  decoration: BoxDecoration(
                      color: const Color(0xFFFFF5E8),
                      borderRadius: BorderRadius.circular(14)),
                  child: const Row(children: [
                    Icon(Icons.info_outline, color: Color(0xFFAD713B)),
                    SizedBox(width: 9),
                    Expanded(
                        child: Text(
                            'Public directory listing. Product prices and availability are not provided by this listing. Contact the business or visit its website for current stock.',
                            style: TextStyle(fontSize: 12, color: ink))),
                  ])),
            if (shop.shopCategory == 'variety') ...[
              section('Local Business details',
                  subtitle:
                      'Information supplied by the public business directory'),
              Card(
                  color: Colors.white,
                  child: Column(children: [
                    ListTile(
                        leading:
                            const Icon(Icons.business_outlined, color: green),
                        title: const Text('Business category'),
                        subtitle: Text(shop.types.isEmpty
                            ? 'Local business'
                            : shop.types.first.replaceAll('_', ' '))),
                    ListTile(
                        leading: const Icon(Icons.place_outlined, color: green),
                        title: const Text('Address'),
                        subtitle: Text(shop.address.isNotEmpty
                            ? shop.address
                            : shop.area)),
                    if (shop.websiteUrl.startsWith('https://'))
                      ListTile(
                          leading:
                              const Icon(Icons.language_outlined, color: green),
                          title: const Text('Website'),
                          subtitle: Text(shop.websiteUrl,
                              maxLines: 1, overflow: TextOverflow.ellipsis),
                          onTap: () async {
                            final uri = Uri.tryParse(shop.websiteUrl);
                            if (uri != null && uri.scheme == 'https') {
                              await (widget.externalLauncher?.call(uri) ??
                                  launchUrl(uri,
                                      mode: LaunchMode.externalApplication));
                            }
                          }),
                  ])),
              const SizedBox(height: 12),
              Wrap(spacing: 10, runSpacing: 9, children: [
                FilledButton.icon(
                    onPressed: () => chatWithDirectory(shop),
                    icon: const Icon(Icons.chat_bubble_outline),
                    label: const Text('Chat')),
                OutlinedButton.icon(
                    onPressed: (selectedDirectoryPhone ?? shop.phone).isNotEmpty
                        ? () => contactBusiness(
                            selectedDirectoryPhone ?? shop.phone)
                        : null,
                    icon: const Icon(Icons.phone_outlined),
                    label: const Text('Call')),
              ]),
              const Padding(
                  padding: EdgeInsets.only(top: 8, bottom: 6),
                  child: Text(
                      'Verified Teyza businesses use in-app chat. Public listings may open WhatsApp if the business phone supports messaging.',
                      style: TextStyle(fontSize: 12, color: muted))),
            ] else ...[
              if ((selectedDirectoryPhone ?? shop.phone).isNotEmpty)
                TextButton.icon(
                    onPressed: () =>
                        contactBusiness(selectedDirectoryPhone ?? shop.phone),
                    icon: const Icon(Icons.call_outlined),
                    label:
                        Text('Call ' + (selectedDirectoryPhone ?? shop.phone))),
              if (shop.shopCategory == 'spaza' &&
                  verifiedMerchantFor(shop) == null)
                const Padding(
                    padding: EdgeInsets.symmetric(vertical: 8),
                    child: Text(
                        'Products can only be ordered from verified participating Teyza shops.',
                        style: TextStyle(color: muted, fontSize: 12))),
            ],
            for (final credit in shop.providerAttributions)
              Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton.icon(
                      onPressed: () async {
                        final source = Uri.tryParse(credit['url'] ?? '');
                        if (source != null && source.scheme == 'https') {
                          await launchUrl(source,
                              mode: LaunchMode.externalApplication);
                        }
                      },
                      icon: const Icon(Icons.open_in_new, size: 14),
                      label: Text('Data: ${credit['name'] ?? ''}'))),
            const SizedBox(height: 14),
            FilledButton.icon(
                onPressed: () => openDirections(
                    name: shop.name,
                    address: shop.address,
                    area: shop.area,
                    latitude: shop.lat,
                    longitude: shop.lng),
                icon: const Icon(Icons.directions_outlined),
                label: Text(shop.shopCategory == 'variety'
                    ? 'Directions to business'
                    : shop.shopCategory == 'wholesale'
                        ? 'Directions to wholesaler'
                        : 'Directions to shop')),
            const SizedBox(height: 8),
            if (shop.shopCategory == 'spaza') onlineServices(shop),
            if (verifiedMerchantFor(shop) != null &&
                shop.shopCategory != 'wholesale') ...[
              section(
                  shop.shopCategory == 'spaza'
                      ? 'This shop’s live products'
                      : 'Published Teyza services',
                  subtitle: 'Supplied by the matching verified Teyza merchant'),
              if (shop.shopCategory == 'spaza')
                for (final product
                    in verifiedMerchantFor(shop)!.rangeProducts.take(5))
                  Card(
                      color: Colors.white,
                      child: ListTile(
                          leading: SizedBox(
                              width: 55,
                              height: 55,
                              child: photo(product.picture, size: 55)),
                          title: Text(product.name),
                          subtitle: Text(rand(product.priceCents)),
                          trailing: const Icon(Icons.arrow_forward_rounded,
                              color: green),
                          onTap: () => openShop(verifiedMerchantFor(shop)!))),
              FilledButton.icon(
                  onPressed: () => openShop(verifiedMerchantFor(shop)!),
                  icon: const Icon(Icons.storefront_outlined),
                  label: Text(shop.shopCategory == 'spaza'
                      ? (_merchantCanShop(verifiedMerchantFor(shop)) ? 'Shop' : 'View business')
                      : 'Explore this business’s Teyza profile')),
            ],
            if (shop.shopCategory == 'wholesale')
              const Text(
                  'Wholesale ordering requires an approved Teyza supplier connection.',
                  style: TextStyle(color: muted, fontSize: 12)),
            const SizedBox(height: 15),
            if (verifiedMerchantFor(shop) == null)
              OutlinedButton.icon(
                  onPressed: () => claimDirectoryListing(shop),
                  icon: const Icon(Icons.add_business_outlined),
                  label: Text(
                      shop.origin == 'overture_maps' && shop.placeId.isNotEmpty
                          ? 'Own this shop? Register on the website'
                          : 'Register your business on the website')),
            const SizedBox(height: 13),
            const Text(
                'Public listings do not imply a Teyza partnership. Ordering requires a verified participating merchant.',
                textAlign: TextAlign.center,
                style: TextStyle(color: muted, fontSize: 11))
          ]);

  void chatWithShop(Shop shop, {String? message}) {
    if (!_signedIn) {
      _requestShopperSignIn(_ShopperAction.messages,
          chatShop: shop, chatMessage: message);
      return;
    }
    Navigator.push(
        context,
        MaterialPageRoute(
            builder: (_) => ShopperChatPage(
                session: session,
                initialShop: ShopperConversation(shop.id, shop.name),
                initialMessage: message)));
  }

  Future<void> openDirections(
      {required String name,
      String address = '',
      String area = '',
      double? latitude,
      double? longitude}) async {
    final uri = shopDirectionsUri(
        name: name,
        address: address,
        area: area,
        latitude: latitude,
        longitude: longitude);
    try {
      if (uri == null) throw StateError('Address unavailable');
      final opened = await (widget.externalLauncher?.call(uri) ??
          launchUrl(uri, mode: LaunchMode.externalApplication));
      if (!opened) throw StateError('Maps unavailable');
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text(
                'Could not open directions. Check your Maps app or connection and try again.')));
    }
  }

  Future<void> changeShop() async {
    final choices = live.where((s) => s.identityVerified).toList()
      ..sort((a, b) => a.name.compareTo(b.name));
    if (choices.isEmpty) {
      setState(() => selected = null);
      return;
    }
    final chosen = await showModalBottomSheet<Shop>(
        context: context,
        isScrollControlled: true,
        builder: (context) => SafeArea(
                child: ListView(shrinkWrap: true, children: [
              const Padding(
                  padding: EdgeInsets.all(18),
                  child: Text('Change shop',
                      style: TextStyle(
                          fontSize: 23, fontWeight: FontWeight.w900))),
              for (final s in choices)
                ListTile(
                    title: Text(s.name),
                    subtitle: Text(s.area),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => Navigator.of(context).pop(s)),
            ])));
    if (chosen != null && mounted) openShop(chosen);
  }

  bool _showShopCatalogue = false;

  Widget _shopCatalogueView(Shop shop) => ListView(
    key: PageStorageKey<String>('shop-catalogue-${shop.id}'),
    padding: const EdgeInsets.fromLTRB(16, 10, 16, 26),
    children: [
      Align(alignment: Alignment.centerLeft, child: TextButton.icon(
        onPressed: () => setState(() => _showShopCatalogue = false),
        icon: const Icon(Icons.arrow_back_rounded), label: const Text('Back to business'))),
      section('Shop ${shop.name}', subtitle: 'Published products and current stock'),
      TextField(onChanged: (value) => setState(() => shopProductSearch = value),
        decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Find a product')),
      const SizedBox(height: 12),
      shopRangeGrid(shop),
    ],
  );

  Widget shopPage(Shop shop) => _showShopCatalogue && _merchantCanShop(shop)
      ? _shopCatalogueView(shop) : RefreshIndicator(
      onRefresh: () => load(silent: true),
      child: ListView(
          key: PageStorageKey<String>('shop-profile-${shop.id}'),
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 26),
          children: [
            ClipRRect(
                borderRadius: BorderRadius.circular(24),
                child: SizedBox(
                    width: double.infinity,
                    height: 248,
                    child: Stack(fit: StackFit.expand, children: [
                      if (shop.photo.isNotEmpty) photo(shop.photo, size: 420)
                      else const DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(
                        begin: Alignment.topLeft, end: Alignment.bottomRight,
                        colors: [Color(0xFF003A46), Color(0xFF087780), Color(0xFF326847)])),
                        child: Center(child: Icon(Icons.storefront_rounded, size: 94, color: Color(0xFFB6F0B6)))),
                      const DecoratedBox(
                          decoration: BoxDecoration(
                              gradient: LinearGradient(
                                  begin: Alignment.topCenter,
                                  end: Alignment.bottomCenter,
                                  colors: [
                            Colors.transparent,
                            Color(0x99010F1C)
                          ]))),
                      if (shop.logo.isNotEmpty)
                        Positioned(top: 14, left: 14, child: Container(
                          width: 62, height: 62, padding: const EdgeInsets.all(6),
                          decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(16)),
                          child: Image.network(shop.logo, fit: BoxFit.contain,
                            errorBuilder: (_, __, ___) => const Icon(Icons.storefront_rounded, color: green)))),
                      if (shop.identityVerified)
                        Positioned(top: 14, right: 12, child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
                          decoration: BoxDecoration(color: const Color(0xFFF3DB84), borderRadius: BorderRadius.circular(20)),
                          child: const Text('Teyza Verified', style: TextStyle(color: Color(0xFF173D2E), fontSize: 11, fontWeight: FontWeight.w900)))),
                      Positioned(
                          left: 16,
                          bottom: 18,
                          right: 12,
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                    shop.shopCategory == 'wholesale'
                                        ? 'WHOLESALE PARTNER'
                                        : shop.shopCategory == 'variety'
                                            ? 'LOCAL BUSINESS'
                                            : 'YOUR NEIGHBOURHOOD SHOP',
                                    style: const TextStyle(
                                        color: Color(0xFFBFF7DE),
                                        fontSize: 10,
                                        fontWeight: FontWeight.w900,
                                        letterSpacing: 1.2)),
                                const SizedBox(height: 6),
                                Text(shop.name,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 24,
                                        fontWeight: FontWeight.w900,
                                        shadows: [
                                          Shadow(
                                              color: Colors.black38,
                                              blurRadius: 12)
                                        ])),
                              ]))
                    ]))),
            Container(
                key: ValueKey('seller-profile-${shop.id}'),
                margin: const EdgeInsets.only(top: 10),
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(22),
                    border: Border.all(color: const Color(0xFFE9EFEB))),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(shop.name,
                          style: const TextStyle(
                              fontSize: 22,
                              fontWeight: FontWeight.w900,
                              color: ink)),
                      const SizedBox(height: 4),
                      Text(shop.address.isNotEmpty ? shop.address : shop.area,
                          style: const TextStyle(color: muted, fontSize: 12)),
                      if (distance(shop) != null)
                        Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(
                                distance(shop)!.toStringAsFixed(1) +
                                    ' km away (approx.)',
                                style: const TextStyle(
                                    color: green,
                                    fontSize: 11,
                                    fontWeight: FontWeight.w700))),
                      const SizedBox(height: 8),
                      merchantTrust(shop),
                      const SizedBox(height: 8),
                      Text(shopHoursLabel(shop.hours),
                          style: const TextStyle(
                              color: green,
                              fontWeight: FontWeight.w700,
                              fontSize: 12)),
                      const SizedBox(height: 13),
                      if (_merchantCanShop(shop)) ...[
                        SizedBox(width: double.infinity, child: FilledButton.icon(
                          key: ValueKey('shop-selling-cta-${shop.id}'),
                          onPressed: () => setState(() {shopProductSearch = ''; _showShopCatalogue = true;}),
                          icon: const Icon(Icons.shopping_bag_outlined), label: const Text('Shop'))),
                        const SizedBox(height: 10),
                      ],
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        if (shop.liveChat &&
                            ShopperChatApi.isTeyzaShop(shop.id))
                          FilledButton.icon(
                              icon: const Icon(Icons.chat_bubble_outline),
                              label: const Text('Message shop'),
                              onPressed: () => chatWithShop(shop)),
                        OutlinedButton.icon(
                            onPressed: () => openDirections(
                                name: shop.name,
                                address: shop.address,
                                area: shop.area,
                                latitude: shop.latitude,
                                longitude: shop.longitude),
                            icon: const Icon(Icons.directions_outlined),
                            label: const Text('Directions to shop')),
                        if (shop.phone.isNotEmpty)
                          OutlinedButton.icon(
                              onPressed: () => contactBusiness(shop.phone),
                              icon: const Icon(Icons.phone_outlined),
                              label: const Text('Call'))
                      ])
                    ])),
            if (shop.shopCategory == 'spaza' &&
                shop.rangeProducts.isNotEmpty) ...[
              section('Featured in this shop',
                  subtitle: 'Available products published by ' + shop.name),
              SizedBox(
                  key: ValueKey('shop-${shop.id}-featured-rail'),
                  height: 157,
                  child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      physics: const BouncingScrollPhysics(),
                      itemCount: math.min(8, shop.rangeProducts.length),
                      separatorBuilder: (_, __) => const SizedBox(width: 10),
                      itemBuilder: (context, index) {
                        final item = shop.rangeProducts[index];
                        return SizedBox(
                            width: 142,
                            child: Material(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(17),
                                child: InkWell(
                                    borderRadius: BorderRadius.circular(17),
                                    onTap: () => setState(
                                        () => shopProductSearch = item.name),
                                    child: Padding(
                                        padding: const EdgeInsets.all(9),
                                        child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              Expanded(
                                                  child: Center(
                                                      child: photo(item.picture,
                                                          size: 95,
                                                          icon: Icons
                                                              .local_grocery_store_outlined))),
                                              Text(item.name,
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: const TextStyle(
                                                      color: ink,
                                                      fontWeight:
                                                          FontWeight.w800,
                                                      fontSize: 12)),
                                              Text(
                                                  item.priceCents > 0
                                                      ? rand(item.priceCents)
                                                      : 'Ask for price',
                                                  style: const TextStyle(
                                                      color: Color(0xFFE87531),
                                                      fontSize: 13,
                                                      fontWeight:
                                                          FontWeight.w900)),
                                            ])))));
                      })),
            ],
            if (shop.shopCategory == 'variety') ...[
              section('Products & services',
                  subtitle:
                      'Offerings published by this verified Teyza business'),
              if (shop.serviceHighlights.isEmpty)
                const Padding(
                    padding: EdgeInsets.all(14),
                    child: Text(
                        'No offerings published yet. Contact the business for details.')),
              for (final service in shop.serviceHighlights)
                Card(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                      if ((service['imageUrl'] ?? '')
                          .toString()
                          .startsWith('https://'))
                        Image.network(service['imageUrl'] as String,
                            height: 160,
                            fit: BoxFit.cover,
                            errorBuilder: (_, error, stack) => const SizedBox(
                                height: 80,
                                child: Icon(Icons.design_services_outlined))),
                      ListTile(
                          leading: const Icon(Icons.design_services_outlined,
                              color: green),
                          title:
                              Text((service['name'] ?? 'Offering').toString()),
                          subtitle: Text((service['kind'] == 'product' ? 'Product · ' : 'Service · ') +
                              (service['type'] ?? '').toString() + '\n' +
                              (service['description'] ?? '').toString() + '\n' +
                              businessOfferTerms(service)),
                          isThreeLine: true),
                      if (shop.liveChat)
                        TextButton.icon(
                            onPressed: () => chatWithShop(shop),
                            icon: const Icon(Icons.chat_bubble_outline),
                            label: Text(service['kind'] == 'product' ? 'Enquire about this product' : 'Enquire about this service'))
                    ])),
            ],
            section('About this shop',
                subtitle: 'A closer look at ' +
                    shop.name +
                    ' · independently managed on Teyza'),
            if(shop.identityVerified && shop.businessListingIntroduction.isNotEmpty && (shop.vpsCommerce||shop.enhancedListingActive))
              Card(child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[const Text('About my business',style:TextStyle(fontWeight:FontWeight.w800)),const SizedBox(height:8),Text(shop.businessListingIntroduction)]))),
            Material(
                key: ValueKey('teyza-premium-about-${shop.id}'),
                color: Colors.white,
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(24),
                    side: const BorderSide(color: Color(0xFFE7EBE5))),
                clipBehavior: Clip.antiAlias,
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Container(
                          padding: const EdgeInsets.fromLTRB(17, 18, 17, 17),
                          decoration: const BoxDecoration(
                              gradient: LinearGradient(colors: [
                            Color(0xFFFFF1E2),
                            Color(0xFFFAFBF6)
                          ])),
                          child: Row(children: [
                            Container(
                                width: 62,
                                height: 62,
                                decoration: BoxDecoration(
                                    color: const Color(0xFFFFFFFF),
                                    borderRadius: BorderRadius.circular(17)),
                                clipBehavior: Clip.antiAlias,
                                child: shop.photo.isNotEmpty
                                    ? photo(shop.photo, size: 90)
                                    : const Icon(Icons.storefront_rounded,
                                        color: green, size: 30)),
                            const SizedBox(width: 13),
                            Expanded(
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                  Text(shop.name,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                          color: ink,
                                          fontSize: 18,
                                          fontWeight: FontWeight.w900)),
                                  const SizedBox(height: 7),
                                  Text(
                                      shop.shopCategory == 'variety'
                                          ? 'Local business'
                                          : shop.shopCategory == 'wholesale'
                                              ? 'Wholesale supplier'
                                              : 'Community spaza shop',
                                      style: const TextStyle(
                                          color: muted, fontSize: 12)),
                                  const SizedBox(height: 5),
                                  Row(children: [
                                    Icon(
                                        shop.identityVerified
                                            ? Icons.verified_rounded
                                            : Icons.info_outline_rounded,
                                        size: 15,
                                        color: shop.identityVerified
                                            ? green
                                            : muted),
                                    const SizedBox(width: 5),
                                    Expanded(
                                        child: Text(
                                            shop.identityVerified
                                                ? 'Teyza Verified'
                                                : 'Business verification not confirmed',
                                            style: TextStyle(
                                                color: shop.identityVerified
                                                    ? green
                                                    : muted,
                                                fontWeight: FontWeight.w800,
                                                fontSize: 11)))
                                  ])
                                ]))
                          ])),
                      Padding(
                          padding: const EdgeInsets.fromLTRB(15, 12, 15, 2),
                          child: Wrap(spacing: 7, runSpacing: 7, children: [
                            Chip(
                                avatar: const Icon(Icons.place_outlined,
                                    size: 17, color: green),
                                label: Text(
                                    shop.area.isNotEmpty
                                        ? shop.area
                                        : 'Local area',
                                    style: const TextStyle(fontSize: 11)),
                                visualDensity: VisualDensity.compact),
                            if (shop.pickup)
                              const Chip(
                                  avatar: Icon(Icons.shopping_bag_outlined,
                                      size: 17, color: green),
                                  label: Text('Collect in store',
                                      style: TextStyle(fontSize: 11)),
                                  visualDensity: VisualDensity.compact),
                            if (shop.delivery)
                              const Chip(
                                  avatar: Icon(Icons.local_shipping_outlined,
                                      size: 17, color: green),
                                  label: Text('Delivery available',
                                      style: TextStyle(fontSize: 11)),
                                  visualDensity: VisualDensity.compact)
                          ])),
                      ListTile(
                          key: ValueKey('shop-about-address-${shop.id}'),
                          leading: const Icon(Icons.location_on_outlined,
                              color: green),
                          title: const Text('Visit us',
                              style: TextStyle(fontWeight: FontWeight.w800)),
                          subtitle: Text(shop.address.isNotEmpty
                              ? shop.address
                              : shop.area),
                          trailing: const Icon(Icons.directions_outlined,
                              color: green),
                          onTap: () => openDirections(
                              name: shop.name,
                              address: shop.address,
                              area: shop.area,
                              latitude: shop.latitude,
                              longitude: shop.longitude)),
                      ListTile(
                          leading:
                              const Icon(Icons.schedule_outlined, color: green),
                          title: const Text('Opening hours',
                              style: TextStyle(fontWeight: FontWeight.w800)),
                          subtitle: Text(shopHoursLabel(shop.hours),
                              style: const TextStyle(color: muted))),
                      if (shop.hours.length == 7)
                        ExpansionTile(
                            tilePadding:
                                const EdgeInsets.symmetric(horizontal: 16),
                            title: const Text('See weekly opening times',
                                style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700,
                                    color: ink)),
                            children: [
                              for (var day = 0; day < 7; day++)
                                Padding(
                                    padding: const EdgeInsets.symmetric(
                                        horizontal: 18, vertical: 5),
                                    child: Row(children: [
                                      Expanded(
                                          child: Text(
                                              const [
                                                'Monday',
                                                'Tuesday',
                                                'Wednesday',
                                                'Thursday',
                                                'Friday',
                                                'Saturday',
                                                'Sunday'
                                              ][day],
                                              style: const TextStyle(
                                                  fontSize: 12, color: ink))),
                                      Text(
                                          shop.hours[day].closed
                                              ? 'Closed'
                                              : '${shop.hours[day].open} – ${shop.hours[day].close}',
                                          style: const TextStyle(
                                              fontSize: 12, color: muted)),
                                    ]))
                            ]),
                      Padding(
                          padding: const EdgeInsets.fromLTRB(15, 4, 15, 16),
                          child: Row(children: [
                            Expanded(
                                child: OutlinedButton.icon(
                                    onPressed: () => openDirections(
                                        name: shop.name,
                                        address: shop.address,
                                        area: shop.area,
                                        latitude: shop.latitude,
                                        longitude: shop.longitude),
                                    icon: const Icon(Icons.near_me_outlined,
                                        size: 18),
                                    label: const Text('Directions'))),
                            if (shop.liveChat &&
                                ShopperChatApi.isTeyzaShop(shop.id)) ...[
                              const SizedBox(width: 9),
                              Expanded(
                                  child: FilledButton.icon(
                                      style: FilledButton.styleFrom(
                                          backgroundColor: green),
                                      onPressed: () => chatWithShop(shop),
                                      icon: const Icon(Icons.chat_outlined,
                                          size: 18),
                                      label: const Text('Message shop')))
                            ]
                          ]))
                    ])),
            if (shop.shopCategory == 'spaza') merchantServices(shop),
            if (shop.shopCategory == 'wholesale')
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 16),
                  child: Text(
                      'Wholesaler listing only. Products and supplier prices are not shown in the public shopper app.',
                      style: TextStyle(color: muted, fontSize: 13))),
            if (shop.shopCategory == 'spaza' && shop.rangeProducts.isEmpty)
              empty(
                  'No published products yet',
                  shop.liveChat && ShopperChatApi.isTeyzaShop(shop.id)
                      ? 'The seller can publish saved stock from My Products. You can also message the shop.'
                      : 'This shop has not published products on Teyza yet.'),
            if (shop.shopCategory == 'spaza' &&
                shop.rangeProducts.isNotEmpty) ...[
              section(
                  shop.products.isEmpty ? 'Sold here' : 'Available products',
                  subtitle: 'Stock published by ' +
                      shop.name +
                      ' · browse and shop here'),
              Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: TextField(
                      key: ValueKey('search-${shop.id}'),
                      onChanged: (value) =>
                          setState(() => shopProductSearch = value),
                      decoration: const InputDecoration(
                          hintText: 'Search this shop’s products',
                          prefixIcon: Icon(Icons.search),
                          border: OutlineInputBorder()))),
              if (shop.rangeProducts
                  .any((p) => cataloguePhotoKey(p.picture) != null))
                const Padding(
                    padding: EdgeInsets.only(bottom: 12),
                    child: Text(
                        'Reference photos show product types. Brands and packaging may differ.',
                        style: TextStyle(fontSize: 11, color: muted))),
              shopRangeGrid(shop)
            ]
          ]));
  Widget shopRangeGrid(Shop shop) => LayoutBuilder(builder: (context, c) {
        final products = shop.rangeProducts
            .where((p) => p.name
                .toLowerCase()
                .contains(shopProductSearch.toLowerCase().trim()))
            .toList();
        if (products.isEmpty)
          return const Padding(
              padding: EdgeInsets.all(18),
              child: Text(
                  'This shop has no matching products. Try another search.'));
        final large = MediaQuery.textScalerOf(context).scale(14) > 18;
        return GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: products.length,
            gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: large
                    ? 1
                    : c.maxWidth > 680
                        ? 4
                        : 2,
                mainAxisSpacing: 12,
                crossAxisSpacing: 12,
                mainAxisExtent: 290 +
                    (MediaQuery.textScalerOf(context).scale(14) - 14) * 6),
            itemBuilder: (context, index) {
              final p = products[index];
              final canOrder = canAddFromShop(shop, p);
              final added = basketShop?.id == shop.id ? (cart[p.id] ?? 0) : 0;
              return Material(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(20),
                  child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                                child: ClipRRect(
                                    borderRadius: BorderRadius.circular(15),
                                    child:
                                        Stack(fit: StackFit.expand, children: [
                                      const ColoredBox(
                                          color: Color(0xFFFFF5E9)),
                                      Center(
                                          child: photo(p.picture,
                                              size: 128,
                                              icon:
                                                  Icons.shopping_bag_outlined)),
                                      if (canOrder)
                                        const Positioned(
                                            top: 5,
                                            right: 5,
                                            child: Icon(Icons.check_circle,
                                                color: Color(0xFF11825E),
                                                size: 19)),
                                    ]))),
                            const SizedBox(height: 8),
                            Text(p.name,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                    fontWeight: FontWeight.w900, fontSize: 13)),
                            const SizedBox(height: 5),
                            Text(
                                p.priceCents > 0
                                    ? rand(p.priceCents)
                                    : 'Ask shop for price',
                                style: TextStyle(
                                    fontSize: p.priceCents > 0 ? 18 : 13,
                                    color: p.priceCents > 0
                                        ? const Color(0xFFE87531)
                                        : ink,
                                    fontWeight: FontWeight.w900)),
                            Text(
                                !p.inStock
                                    ? 'Out of stock'
                                    : p.priceCents > 0
                                        ? '${p.stock} in stock'
                                        : 'Ask about availability',
                                style: TextStyle(
                                    color:
                                        p.inStock ? muted : Colors.deepOrange,
                                    fontSize: 11)),
                            const SizedBox(height: 6),
                            SizedBox(
                                width: double.infinity,
                                child: FilledButton(
                                    key: ValueKey(
                                        'add-product-${shop.id}-${p.id}'),
                                    onPressed: canOrder
                                        ? () => quantityForShop(shop, p, 1)
                                        : shop.liveChat
                                            ? () => chatWithShop(shop,
                                                message: 'Hi, is ' +
                                                    p.name +
                                                    ' available?')
                                            : null,
                                    style: FilledButton.styleFrom(
                                        padding: const EdgeInsets.symmetric(
                                            horizontal: 5, vertical: 7)),
                                    child: Text(
                                        canOrder
                                            ? (added == 0
                                                ? '+ Add'
                                                : 'Add more ($added)')
                                            : 'Ask this shop',
                                        maxLines: 1,
                                        style: const TextStyle(fontSize: 12))))
                          ])));
            });
      });
  Widget empty(String title, String message) => Card(
      color: Colors.white,
      child: Padding(
          padding: const EdgeInsets.all(22),
          child: Column(children: [
            const Icon(Icons.storefront_outlined, color: green, size: 40),
            Text(title,
                style:
                    const TextStyle(fontWeight: FontWeight.bold, fontSize: 18)),
            Text(message,
                style: const TextStyle(color: muted),
                textAlign: TextAlign.center)
          ])));

  Future<void> requestOrder() async {
    final shop = basketShop;
    if (shop == null || basketItems.isEmpty || _checkoutOpening) return;
    if (!shop.onlineOrdersEnabled || !shop.onlineOrdersReady) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text(
              'This shop is not taking online orders right now. Your basket is kept here.')));
      return;
    }
    if (!_signedIn) {
      _requestShopperSignIn(_ShopperAction.checkout);
      return;
    }
    final uid = session.userId;
    _checkoutOpening = true;
    try {
      final done = await Navigator.push<bool>(
          context,
          MaterialPageRoute(
              builder: (_) => ShopperCheckoutPage(
                  session: session,
                  api: widget.sellerMobileApi ?? (shop.vpsCommerce ? VpsCommerceApi(session) : null),
                  shopId: shop.id,
                  shopName: shop.name,
                  delivery: shop.delivery,
                  collection: shop.pickup,
                  deliveryFeeCents: shop.deliveryFeeCents,
                  acceptsCard: shop.acceptsCard == true,
                  cashAccepted: shop.cashAccepted,
                  onlineOrdersEnabled:
                      shop.onlineOrdersEnabled && shop.onlineOrdersReady,
                  onlinePaymentsEnabled: shop.onlinePaymentsEnabled,
                  onlinePaymentsReady: shop.onlinePaymentsReady,
                  onlinePaymentsReason: shop.onlinePaymentsReason,
                  savedDeliveryAddress: deliveryProfile?.address ??
                      rememberedLocation?.address ??
                      '',
                  savedPhone:
                      deliveryProfile?.phone ?? session.phoneNumber ?? '',
                  cashDiscountPercent: shop.cashDiscountPercent,
                  items: basketItems
                      .map((p) => {
                            'id': p.id,
                            'name': p.name,
                            'quantity': cart[p.id] ?? 0,
                            'priceCents': p.priceCents
                          })
                      .toList())));
      if (done == true && mounted && session.userId == uid) {
        setState(() {
          cart.clear();
          basketShop = null;
        });
        navigateToTab(3);
      }
    } finally {
      _checkoutOpening = false;
    }
  }

  Widget basketPage({VoidCallback? refresh}) =>
      ListView(padding: const EdgeInsets.fromLTRB(17, 22, 17, 30), children: [
        const Text('Your basket',
            style: TextStyle(
                fontSize: 25, color: ink, fontWeight: FontWeight.w900)),
        const SizedBox(height: 5),
        Text(
            basketShop == null
                ? 'Discover a participating shop to get started'
                : 'Items from ' + basketShop!.name,
            style: const TextStyle(color: muted, fontSize: 13)),
        const SizedBox(height: 16),
        if (basketShop == null || basketItems.isEmpty)
          Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                  color: Colors.white, borderRadius: BorderRadius.circular(22)),
              child: Column(children: [
                SvgPicture.asset('assets/illustrations/grocery-basket.svg',
                    width: 190, height: 150, fit: BoxFit.contain),
                const SizedBox(height: 14),
                const Text('Your basket is empty',
                    style: TextStyle(
                        color: ink, fontSize: 18, fontWeight: FontWeight.w800)),
                const SizedBox(height: 5),
                const Text('Select a participating Teyza shop and add items.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: muted, fontSize: 12))
              ]))
        else ...[
          ...basketItems.map((p) => Container(
              margin: const EdgeInsets.only(bottom: 11),
              padding: const EdgeInsets.all(11),
              decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(20),
                  boxShadow: const [
                    BoxShadow(
                        color: Color(0x0B010F1C),
                        blurRadius: 10,
                        offset: Offset(0, 3))
                  ]),
              child: Row(children: [
                photo(p.picture, size: 77, icon: Icons.shopping_bag),
                const SizedBox(width: 12),
                Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      Text(p.name,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                              color: ink,
                              fontSize: 14,
                              fontWeight: FontWeight.w800)),
                      const SizedBox(height: 4),
                      Text('Unit ' + rand(p.priceCents),
                          style: const TextStyle(color: muted, fontSize: 11)),
                      const SizedBox(height: 7),
                      Text(rand(p.priceCents * (cart[p.id] ?? 0)),
                          style: const TextStyle(
                              color: deep,
                              fontSize: 15,
                              fontWeight: FontWeight.w900))
                    ])),
                Container(
                    decoration: BoxDecoration(
                        color: const Color(0xFFF4F8F6),
                        borderRadius: BorderRadius.circular(16)),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      IconButton(
                          tooltip: 'Remove one ' + p.name,
                          onPressed: () {
                            quantityForShop(basketShop!, p, -1);
                            refresh?.call();
                          },
                          icon: const Icon(Icons.remove_rounded,
                              color: ink, size: 16),
                          constraints:
                              const BoxConstraints(minHeight: 35, minWidth: 34),
                          padding: EdgeInsets.zero),
                      Text((cart[p.id] ?? 0).toString(),
                          style: const TextStyle(
                              color: ink,
                              fontSize: 13,
                              fontWeight: FontWeight.w800)),
                      IconButton(
                          tooltip: 'Add one ' + p.name,
                          onPressed: (cart[p.id] ?? 0) >= p.stock
                              ? null
                              : () {
                                  quantityForShop(basketShop!, p, 1);
                                  refresh?.call();
                                },
                          icon: const Icon(Icons.add_rounded,
                              color: green, size: 16),
                          constraints:
                              const BoxConstraints(minHeight: 35, minWidth: 34),
                          padding: EdgeInsets.zero)
                    ]))
              ]))),
          const SizedBox(height: 7),
          Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                  color: Colors.white, borderRadius: BorderRadius.circular(20)),
              child: Column(children: [
                const Row(children: [
                  Expanded(
                      child: Text('Order summary',
                          style: TextStyle(
                              fontSize: 17,
                              color: ink,
                              fontWeight: FontWeight.w900)))
                ]),
                const SizedBox(height: 14),
                Row(children: [
                  const Text('Item subtotal', style: TextStyle(color: muted)),
                  const Spacer(),
                  Text(rand(total),
                      style: const TextStyle(
                          color: ink, fontWeight: FontWeight.w800))
                ]),
                const SizedBox(height: 10),
                Row(children: [
                  const Expanded(
                      child: Text('Fulfilment options',
                          style: TextStyle(color: muted))),
                  Text(
                      basketShop!.delivery && basketShop!.pickup
                          ? 'Delivery or collection'
                          : basketShop!.delivery
                              ? 'Delivery available'
                              : basketShop!.pickup
                                  ? 'Order to collect'
                                  : 'Not enabled',
                      style: const TextStyle(color: muted, fontSize: 12)),
                ]),
                const Divider(height: 27),
                Row(children: [
                  const Expanded(
                      child: Text('Estimated total',
                          style: TextStyle(
                              color: ink,
                              fontSize: 16,
                              fontWeight: FontWeight.w900))),
                  const SizedBox(width: 12),
                  Flexible(
                      child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerRight,
                          child: Text(rand(total),
                              style: const TextStyle(
                                  color: deep,
                                  fontSize: 23,
                                  fontWeight: FontWeight.w900))))
                ])
              ])),
          const SizedBox(height: 15),
          SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                  key: const ValueKey('basket-checkout'),
                  onPressed: (!basketShop!.pickup && !basketShop!.delivery) ||
                          !basketShop!.onlineOrdersEnabled ||
                          !basketShop!.onlineOrdersReady
                      ? null
                      : requestOrder,
                  icon: const Icon(Icons.lock_outline_rounded, size: 19),
                  label: const Text('Continue to checkout'))),
          if (!basketShop!.onlineOrdersEnabled ||
              !basketShop!.onlineOrdersReady)
            const Padding(
                padding: EdgeInsets.only(top: 10),
                child: Text(
                    'This shop is not taking online orders right now. You can keep your basket and try again later.',
                    style: TextStyle(color: muted, fontSize: 12))),
          if (!basketShop!.pickup && !basketShop!.delivery)
            const Padding(
                padding: EdgeInsets.only(top: 12),
                child: Text(
                    'This shop has not enabled delivery or collection yet. Ask the shop in Live chat.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: muted, fontSize: 12))),
          const SizedBox(height: 13),
          const Text(
              'Prices and stock must be confirmed by the shop. '
              'No payment is taken inside Teyza Shopper.',
              textAlign: TextAlign.center,
              style: TextStyle(color: muted, fontSize: 12, height: 1.4))
        ]
      ]);
  Widget infoPage() => ListView(padding: const EdgeInsets.all(22), children: [
        const Icon(Icons.storefront_rounded, size: 66, color: green),
        const SizedBox(height: 12),
        const Center(child: TeyzaWordmark(width: 180)),
        const SizedBox(height: 10),
        const Text(
            'Discover spaza shops in your area and shop their listed groceries.',
            textAlign: TextAlign.center),
        const SizedBox(height: 18),
        Card(
            child: ListTile(
                leading: const Icon(Icons.location_on_outlined),
                title: Text(locationName),
                subtitle: const Text('Change shopping area'),
                onTap: areaSheet)),
        const Card(
            child: ListTile(
                leading: Icon(Icons.verified_outlined),
                title: Text('Real spaza listings'),
                subtitle: Text(
                    'Online-listed shops show real names but no unconfirmed stock. '
                    'Only registered merchants can publish actual inventory and prices.'))),
        const Card(
            child: ListTile(
                leading: Icon(Icons.lock_outline),
                title: Text('Location privacy'),
                subtitle: Text(
                    'GPS is optional. Approximate coordinates are used to look up '
                    'online shops when you choose location discovery.'))),
        const Card(
            child: ListTile(
                leading: Icon(Icons.payment_outlined),
                title: Text('No online payment yet'),
                subtitle: Text(
                    'Contact real shops directly if they enable order enquiries.'))),
        const Text('Shop owners publish verified stock at teyza.co.za.',
            textAlign: TextAlign.center,
            style: TextStyle(color: muted, fontSize: 12)),
      ]);
}

typedef _NearbyPickerResult = ({
  Area? area,
  List<OnlineShop> places,
  List<Shop> merchants,
  String? error,
  String category,
});

/// Shows real nearby shops right inside "Where are you shopping?".
class _NearbySpazaPicker extends StatefulWidget {
  final Area? initialArea;
  final List<OnlineShop> initialOnline;
  final List<Shop> initialMerchants;
  final String? initialError;
  final bool initialLoading;
  final String initialType;
  final Future<_NearbyPickerResult> Function() onLocate, onRefresh;
  final Future<_NearbyPickerResult> Function(String) onChooseCategory;
  final Future<_NearbyPickerResult> Function(Area) onChooseArea;
  final ValueChanged<OnlineShop> onOpenOnline;
  final ValueChanged<Shop> onOpenMerchant;
  const _NearbySpazaPicker(
      {required this.initialArea,
      required this.initialOnline,
      required this.initialMerchants,
      required this.initialError,
      required this.initialLoading,
      required this.initialType,
      required this.onChooseCategory,
      required this.onLocate,
      required this.onChooseArea,
      required this.onRefresh,
      required this.onOpenOnline,
      required this.onOpenMerchant});
  @override
  State<_NearbySpazaPicker> createState() => _NearbySpazaPickerState();
}

class _NearbySpazaPickerState extends State<_NearbySpazaPicker> {
  Area? current;
  List<OnlineShop> found = [];
  List<Shop> selling = [];
  String? error;
  String query = '';
  bool busy = false;
  bool showAreas = false;
  String currentType = 'spaza';

  @override
  void initState() {
    super.initState();
    current = widget.initialArea;
    currentType = widget.initialType;
    found = widget.initialOnline;
    selling = widget.initialMerchants;
    error = widget.initialError;
    if (current != null && (widget.initialLoading || found.isEmpty)) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _perform(widget.onRefresh);
      });
    }
  }

  Future<void> _perform(Future<_NearbyPickerResult> Function() request) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final updated = await request();
      if (!mounted) return;
      setState(() {
        current = updated.area;
        currentType = updated.category;
        found = updated.places;
        selling = updated.merchants;
        error = updated.error;
        showAreas = false;
      });
    } catch (_) {
      if (mounted)
        setState(
            () => error = 'Unable to find nearby shops. Try another area.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget _shopThumb(OnlineShop shop) {
    final placeholder = SvgPicture.asset('assets/illustrations/shop-front.svg',
        width: 62, height: 62, fit: BoxFit.cover);
    final src = shop.displayPhotoUrl;
    return ClipRRect(
        borderRadius: BorderRadius.circular(15),
        child: src == null
            ? placeholder
            : Image.network(src,
                width: 62,
                height: 62,
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => placeholder));
  }

  double? _distance(double? lat, double? lng) {
    if (current == null || lat == null || lng == null) return null;
    return km(current!.lat, current!.lng, lat, lng);
  }

  String _distanceLabel(double? value) {
    if (value == null) return '';
    return ' · ' + value.toStringAsFixed(1) + ' km away';
  }

  @override
  Widget build(BuildContext context) {
    final term = query.trim().toLowerCase();
    final filteredOnline = found
        .where((shop) =>
            shop.shopCategory == currentType &&
            (term.isEmpty ||
                (shop.name + ' ' + shop.area + ' ' + shop.address)
                    .toLowerCase()
                    .contains(term)))
        .toList()
      ..sort((a, b) => (_distance(a.lat, a.lng) ?? double.infinity)
          .compareTo(_distance(b.lat, b.lng) ?? double.infinity));
    final filteredMerchants = selling
        .where((shop) =>
            term.isEmpty ||
            (shop.name + ' ' + shop.area).toLowerCase().contains(term))
        .where((shop) => shop.shopCategory == currentType)
        .toList()
      ..sort((a, b) => (_distance(a.latitude, a.longitude) ?? double.infinity)
          .compareTo(_distance(b.latitude, b.longitude) ?? double.infinity));
    final combined =
        mergeNearbyListings(filteredMerchants, filteredOnline, area: current);
    final googleResults =
        filteredOnline.any((shop) => shop.origin == 'google_places');

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Padding(
          padding: const EdgeInsets.fromLTRB(20, 2, 20, 12),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Where are you shopping?',
                style: TextStyle(
                    fontSize: 25, fontWeight: FontWeight.w900, color: ink)),
            const SizedBox(height: 4),
            Text(
                current == null
                    ? 'Find a nearby spaza shop by location or suburb.'
                    : (currentType == 'spaza'
                            ? 'Spaza shops near '
                            : currentType == 'wholesale'
                                ? 'Wholesalers near '
                                : 'Local Businesses near ') +
                        current!.label,
                style: const TextStyle(color: muted, fontSize: 13)),
            const SizedBox(height: 11),
            Wrap(spacing: 8, runSpacing: 7, children: [
              ChoiceChip(
                  label: const Text('Spaza Shops'),
                  selected: currentType == 'spaza',
                  onSelected: busy
                      ? null
                      : (_) =>
                          _perform(() => widget.onChooseCategory('spaza'))),
              ChoiceChip(
                  label: const Text('Wholesalers'),
                  selected: currentType == 'wholesale',
                  onSelected: busy
                      ? null
                      : (_) =>
                          _perform(() => widget.onChooseCategory('wholesale'))),
              ChoiceChip(
                  label: const Text('Local Businesses'),
                  selected: currentType == 'variety',
                  onSelected: busy
                      ? null
                      : (_) =>
                          _perform(() => widget.onChooseCategory('variety'))),
            ]),
            const SizedBox(height: 10),
            SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: busy ? null : () => _perform(widget.onLocate),
                  icon: const Icon(Icons.my_location),
                  label: Text(current == null
                      ? 'Find shops near me'
                      : 'Update my GPS location'),
                )),
            const SizedBox(height: 8),
            OutlinedButton.icon(
                onPressed:
                    busy ? null : () => setState(() => showAreas = !showAreas),
                icon: const Icon(Icons.location_city_outlined),
                label: Text(current == null
                    ? 'Choose suburb instead'
                    : 'Change area: ' + current!.label)),
            if (showAreas)
              Container(
                  margin: const EdgeInsets.only(top: 8),
                  height: 170,
                  decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(13)),
                  child: ListView(
                      children: areas
                          .map((a) => ListTile(
                              dense: true,
                              leading: const Icon(Icons.place_outlined,
                                  color: green),
                              title: Text(a.label),
                              subtitle: Text(a.city),
                              onTap: busy
                                  ? null
                                  : () =>
                                      _perform(() => widget.onChooseArea(a))))
                          .toList())),
            if (current != null) ...[
              const SizedBox(height: 9),
              TextField(
                  onChanged: (v) => setState(() => query = v),
                  decoration: InputDecoration(
                      hintText: 'Search nearby shops',
                      prefixIcon: const Icon(Icons.search),
                      isDense: true,
                      filled: true,
                      fillColor: Colors.white,
                      border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(14),
                          borderSide: BorderSide.none))),
            ],
          ])),
      Expanded(
          child: busy
              ? const Center(
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                  CircularProgressIndicator(),
                  SizedBox(height: 12),
                  Text('Finding spaza shops in your area...',
                      style: TextStyle(color: muted)),
                ]))
              : current == null
                  ? const Center(
                      child: Padding(
                          padding: EdgeInsets.all(22),
                          child:
                              Column(mainAxisSize: MainAxisSize.min, children: [
                            Icon(Icons.storefront_outlined,
                                size: 52, color: green),
                            SizedBox(height: 12),
                            Text('See shops around you',
                                style: TextStyle(
                                    fontSize: 21,
                                    fontWeight: FontWeight.w900,
                                    color: ink)),
                            SizedBox(height: 6),
                            Text(
                                'Use GPS or select a suburb to find real spaza shops.',
                                textAlign: TextAlign.center,
                                style: TextStyle(color: muted)),
                          ])))
                  : ListView(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                      children: [
                          if (error != null)
                            Card(
                                color: const Color(0xFFFFF2E6),
                                child: Padding(
                                    padding: const EdgeInsets.all(12),
                                    child: Text(error!,
                                        style: const TextStyle(color: ink)))),
                          const Padding(
                              padding: EdgeInsets.only(top: 12, bottom: 8),
                              child: Text('NEARBY LISTINGS',
                                  style: TextStyle(
                                      fontSize: 13,
                                      color: ink,
                                      fontWeight: FontWeight.w900))),
                          for (final entry in combined)
                            Card(
                                color: Colors.white,
                                child: ListTile(
                                    contentPadding: const EdgeInsets.symmetric(
                                        horizontal: 12, vertical: 5),
                                    leading: entry.merchant?.photo
                                                .startsWith('https://') ==
                                            true
                                        ? ClipRRect(
                                            borderRadius:
                                                BorderRadius.circular(12),
                                            child: Image.network(entry.merchant!.photo,
                                                width: 62,
                                                height: 62,
                                                fit: BoxFit.cover,
                                                errorBuilder: (_, __, ___) => const Icon(
                                                    Icons.storefront_outlined,
                                                    color: green)))
                                        : entry.directory != null
                                            ? _shopThumb(entry.directory!)
                                            : const Icon(Icons.storefront_outlined,
                                                color: green),
                                    title: Text(entry.name,
                                        style: const TextStyle(
                                            fontWeight: FontWeight.w800)),
                                    subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                      Text(
                                          entry.merchant?.address.isNotEmpty ==
                                                  true
                                              ? entry.merchant!.address
                                              : entry.directory?.address
                                                          .isNotEmpty ==
                                                      true
                                                  ? entry.directory!.address
                                                  : entry.merchant?.area ??
                                                      entry.directory?.area ??
                                                      '',
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis),
                                      Text(
                                          'Nearby shop' +
                                              _distanceLabel(_distance(
                                                  entry.lat, entry.lng)),
                                          style: const TextStyle(
                                              fontSize: 11, color: muted)),
                                      if (entry.merchant?.identityVerified ==
                                          true)
                                        const Text('✓ Teyza Verified',
                                            style: TextStyle(
                                                color: green,
                                                fontSize: 11,
                                                fontWeight: FontWeight.w800)),
                                    ]),
                                    trailing: const Icon(Icons.chevron_right, color: green),
                                    onTap: () => entry.merchant != null ? widget.onOpenMerchant(entry.merchant!) : widget.onOpenOnline(entry.directory!))),
                          if (combined.isEmpty)
                            Padding(
                                padding: const EdgeInsets.symmetric(
                                    vertical: 30, horizontal: 12),
                                child: Column(children: [
                                  const Icon(Icons.search_off,
                                      size: 47, color: green),
                                  const SizedBox(height: 10),
                                  Text(
                                      term.isNotEmpty
                                          ? 'No matching shop found'
                                          : 'No nearby listings found right now',
                                      textAlign: TextAlign.center,
                                      style: const TextStyle(
                                          fontWeight: FontWeight.bold,
                                          fontSize: 17)),
                                  const SizedBox(height: 8),
                                  const Text(
                                      'Try refreshing, using GPS, or selecting another suburb.',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(color: muted)),
                                ])),
                          if (found.isNotEmpty && !googleResults)
                            const Padding(
                                padding: EdgeInsets.only(top: 12),
                                child: Text(
                                    'Public directory information may be incomplete. '
                                    'Overture Maps Foundation and contributors (docs.overturemaps.org/attribution/) for Overture results. © OpenStreetMap contributors (ODbL) for OpenStreetMap results.',
                                    style:
                                        TextStyle(color: muted, fontSize: 11))),
                        ])),
      Padding(
          padding: const EdgeInsets.fromLTRB(18, 3, 18, 13),
          child: Row(children: [
            const Expanded(
                child: Text(
                    'Shop locations are approximate. Prices and stock appear only for registered Teyza shops.',
                    style: TextStyle(fontSize: 11, color: muted))),
            IconButton(
                tooltip: 'Refresh nearby shops',
                onPressed: busy || current == null
                    ? null
                    : () => _perform(widget.onRefresh),
                icon: const Icon(Icons.refresh, color: green))
          ]))
    ]);
  }
}
