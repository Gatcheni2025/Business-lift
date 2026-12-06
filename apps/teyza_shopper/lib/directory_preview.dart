// Explicitly limited internal-testing entrypoint. The production main.dart
// and all seller/account/payment authorization remain unchanged.
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'business_categories.dart';
import 'nearby_marketplace.dart';
import 'nearby_offer_sheet.dart';
import 'shop_directions.dart';
import 'shopper_design.dart';
import 'shopper_discovery.dart';
import 'teyza_native_map.dart';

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
List<NearbyMapBusiness> composeDirectoryPreview(List<OnlineShop> records, {
  required void Function(OnlineShop, String, String, LatLng) show,
  required void Function(OnlineShop, LatLng) directions,
}) {
  final result = <NearbyMapBusiness>[];
  final ids = <String>{};
  for (final item in records) {
    if (item.origin != 'overture_maps' || item.id.trim().isEmpty ||
        item.name.trim().isEmpty || !validNearbyPoint(item.lat, item.lng) ||
        !ids.add(item.id)) continue;
    final category = teyzaDiscoveryClassification(shopCategory: item.shopCategory,
      placeTypes: item.types, name: item.name);
    final label = teyzaDiscoveryCategoryLabel(category.$2);
    final point = LatLng(item.lat!, item.lng!);
    void open() => show(item, category.$1, label, point);
    result.add(NearbyMapBusiness(id: 'directory-' + item.id, name: item.name,
      category: category.$1, description: label, address: item.address,
      point: point, onProfile: open, onOffers: open, onOpenDetails: open,
      onDirections: () => directions(item, point),
      offerLabel: nearbyOfferLabel(category.$1, canShop: false)));
  }
  return result;
}

class TeyzaDirectoryScreen extends StatefulWidget {
  final LatLng? initialPoint;
  final NearbyDirectoryLoader? loader;
  final bool nativeMap;
  final Duration requestSpacing;
  final Widget? accountHeader;
  final bool showPreviewBanner;
  const TeyzaDirectoryScreen({super.key, this.initialPoint, this.loader, required this.nativeMap,
    required this.requestSpacing, this.accountHeader, this.showPreviewBanner=true});
  @override
  State<TeyzaDirectoryScreen> createState() => _DirectoryScreenState();
}

class _DirectoryScreenState extends State<TeyzaDirectoryScreen> {
  LatLng? _point;
  String _label = 'Choose your location';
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
    _point = widget.initialPoint;
    if (_point != null) _label = 'Selected area';
    else WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_choose());
    });
  }

  Future<void> _choose() async {
    if (_choosing || _locating) return;
    _choosing = true;
    try {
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

  Future<void> _show(OnlineShop item, String group, String label, LatLng point) async {
    if (!mounted || _offerOpen) return;
    _offerOpen = true;
    try {
      final service = !nearbyProductBusiness(group);
      await showNearbyOffers(context, item.name, () async => NearbyOfferData(
        heading: service ? 'Services & offerings' : 'Products & offerings',
        description: label, address: item.address, accent: teyzaMapCategoryColor(group),
        service: service, canBuy: false,
        unavailable: widget.showPreviewBanner ? 'Directory preview only. Live merchant services are not connected.' : 'This business has no verified online offerings available yet.',
        online: 'Online orders not available',
        delivery: 'Delivery not connected', collection: 'Collection not connected',
        payment: 'Payments disabled', empty: 'No verified live offerings in this preview.',
        mapPreview: widget.nativeMap ? TeyzaNativeMap(
          center: point, origin: point, radius: 1, confirmed: true,
          preview: true, cameraRevision: 0, topInset: 0, bottomInset: 0,
          businesses: [TeyzaMapPoint('selected-business', point, group, false)],
          selected: 'selected-business', focus: point,
          onSelect: (_) {}, onCenterChanged: (_) {}, onPan: () {}) : null,
        directions: () => unawaited(_directions(item, point))));
    } finally { _offerOpen = false; }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(child: Column(children: [
      if(widget.accountHeader!=null) widget.accountHeader!,
      if(widget.showPreviewBanner) Container(key: const ValueKey('internal-preview-banner'),
        width: double.infinity, color: const Color(0xFFFFE9BC),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: const Text('INTERNAL TEST · Directory only. Login, orders, chat and payments disabled.',
          textAlign: TextAlign.center, style: TextStyle(fontSize: 12,
            fontWeight: FontWeight.w700, color: Color(0xFF603B00)))),
      if (_locating) const LinearProgressIndicator(),
      Expanded(child: TeyzaNearbyMarketplace(
        origin: _point ?? const LatLng(-28.5, 25),
        locationLabel: _label, locationConfirmed: _point != null,
        originIsGps: _gps, nativeMap: widget.nativeMap,
        requestSpacing: widget.requestSpacing,
        onChooseLocation: () => unawaited(_choose()),
        loadDirectory: widget.loader ?? (point, kind, radius) => findOnlineShops(
          latitude: point.latitude, longitude: point.longitude,
          category: kind, radiusKm: radius),
        compose: (rows) => composeDirectoryPreview(rows,
          show: (item, group, label, point) => unawaited(_show(item, group, label, point)),
          directions: (item, point) => unawaited(_directions(item, point))))),
    ])));
}
