import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'business_categories.dart';
import 'discover_businesses.dart';
import 'shopper_discovery.dart';

const nearbyMapRadii = <int>[1, 3, 5, 10, 20];
const _forest = Color(0xFF005D4C);
const _gold = Color(0xFFE7CE83);
const _mint = Color(0xFFE9F3EA);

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

class NearbyMapBusiness {
  final String id, name, category, description, address, photo, phone;
  final LatLng point;
  final bool verified;
  final VoidCallback onProfile, onDirections;
  final VoidCallback? onChat, onShop;
  final Future<String> Function()? resolvePhone;
  const NearbyMapBusiness({required this.id, required this.name,
    required this.category, required this.description, required this.point,
    required this.onProfile, required this.onDirections, this.address = '',
    this.photo = '', this.phone = '', this.verified = false, this.onChat,
    this.onShop, this.resolvePhone});
}

/// Both marker and card layers consume this exact list. Coordinate-less
/// records are excluded; a shared city name is not evidence of proximity.
List<NearbyMapBusiness> filterNearbyMapBusinesses(
    Iterable<NearbyMapBusiness> items, LatLng center, int radius,
    {String category = 'all', String query = ''}) {
  final words = query.toLowerCase().trim().split(RegExp(r'\s+'))
      .where((word) => word.isNotEmpty);
  final unique = <String, NearbyMapBusiness>{};
  for (final item in items) {
    if (item.id.isEmpty || item.name.trim().isEmpty ||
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
typedef NearbyBusinessComposer = List<NearbyMapBusiness> Function(
    List<OnlineShop> directory);

class TeyzaNearbyMarketplace extends StatefulWidget {
  final LatLng origin;
  final String locationLabel;
  final NearbyDirectoryLoader loadDirectory;
  final NearbyBusinessComposer compose;
  final VoidCallback onChooseLocation;
  final Future<bool> Function(Uri)? externalLauncher;
  final Duration requestSpacing;
  const TeyzaNearbyMarketplace({super.key, required this.origin,
    required this.locationLabel, required this.loadDirectory,
    required this.compose, required this.onChooseLocation,
    this.externalLauncher, this.requestSpacing = const Duration(milliseconds: 850)});
  @override
  State<TeyzaNearbyMarketplace> createState() => _TeyzaNearbyMarketplaceState();
}

class _TeyzaNearbyMarketplaceState extends State<TeyzaNearbyMarketplace> {
  final _map = MapController();
  final _pages = PageController(viewportFraction: .88);
  final _mapKey = GlobalKey();
  final _phones = <String, String>{};
  final _pendingPhones = <String>{};
  final _cache = <String, (DateTime, List<OnlineShop>)>{};
  late LatLng _center;
  bool _mapReady = false, _busy = false, _mapMoved = false, _expanded = false;
  int _radius = 5, _request = 0, _phoneGeneration = 0;
  String _category = 'all', _query = '';
  String? _selected;
  List<OnlineShop> _directory = [];
  List<String> _failed = [];
  bool get _tiles => nearbyTilesAllowed(_tileTemplate, _tileCredit);
  List<NearbyMapBusiness> get _results => filterNearbyMapBusinesses(
      widget.compose(_directory), _center, _radius, category: _category, query: _query);
  String _cacheKey(LatLng point, int radius) =>
      '${point.latitude.toStringAsFixed(5)},${point.longitude.toStringAsFixed(5)},$radius';
  double get _zoom => 11.5 - math.log(_radius / 5) / math.ln2;

  @override
  void initState() {
    super.initState();
    _center = widget.origin;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_refresh());
    });
  }
  @override
  void didUpdateWidget(covariant TeyzaNearbyMarketplace oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.origin != widget.origin) {
      _center = widget.origin;
      _directory = [];
      _selected = null;
      _phones.clear(); _pendingPhones.clear(); ++_phoneGeneration;
      ++_request;
      _mapMoved = false;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        _move(_center, _zoom);
        _resetPage();
        unawaited(_refresh());
      });
    }
  }
  @override
  void dispose() {
    ++_request; ++_phoneGeneration;
    _pages.dispose(); _map.dispose();
    super.dispose();
  }

  Future<void> _refresh({bool force = false}) async {
    final serial = ++_request, point = _center, radius = _radius;
    final key = _cacheKey(point, radius);
    final cached = _cache[key];
    if (!force && cached != null && DateTime.now().difference(cached.$1) < const Duration(minutes: 5)) {
      setState(() { _directory = cached.$2; _busy = false; _failed = []; });
      return;
    }
    setState(() { _busy = true; _failed = []; if (!force) _directory = []; });
    final results = <OnlineShop>[], failed = <String>[];
    const types = ['spaza', 'variety', 'wholesale'];
    for (var i = 0; i < types.length; i++) {
      // Keep the new requests sequential, not a three-request burst.
      if (i != 0 || widget.requestSpacing != Duration.zero) {
        await Future<void>.delayed(widget.requestSpacing);
      }
      if (!mounted || serial != _request) return;
      final type = types[i];
      try {
        final rows = await widget.loadDirectory(point, type, radius)
            .timeout(const Duration(seconds: 25));
        if (!mounted || serial != _request) return;
        results.addAll(rows.where((p) => p.origin == 'overture_maps' &&
            p.id.isNotEmpty && teyzaMatchesShopCategory(p, type) &&
            validNearbyPoint(p.lat, p.lng)));
      } catch (_) { failed.add(type); }
      if (!mounted || serial != _request) return;
      // Keep successful feeds visible even when another category fails.
      final partial = <String, OnlineShop>{for (final p in results) p.id: p};
      setState(() { _directory = partial.values.toList(); _failed = [...failed]; });
    }
    if (!mounted || serial != _request) return;
    if (failed.isEmpty) {
      if (_cache.length >= 8) _cache.remove(_cache.keys.first);
      _cache[key] = (DateTime.now(), List.of(_directory));
    }
    setState(() => _busy = false);
  }

  void _move(LatLng center, double zoom) {
    if (_mapReady) _map.move(center, zoom.clamp(3.0, 18.0).toDouble());
  }
  void _resetPage() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _pages.hasClients) _pages.jumpToPage(0);
    });
  }
  void _changeCenter(LatLng center) {
    if (!validNearbyPoint(center.latitude, center.longitude)) return;
    setState(() { _center = center; _selected = null; _mapMoved = false;
      _directory = []; _failed = []; });
    _resetPage(); _move(center, _zoom); unawaited(_refresh());
  }
  void _changeRadius(int? value) {
    if (value == null || value == _radius || !nearbyMapRadii.contains(value)) return;
    setState(() { _radius = value; _selected = null; _directory = []; _mapMoved = false; });
    _resetPage(); _move(_center, _zoom); unawaited(_refresh());
  }
  void _changeFilter(String category, String query) {
    setState(() { _category = category; _query = query; _selected = null; });
    _resetPage(); _move(_center, _zoom);
  }
  void _select(NearbyMapBusiness item, {bool fromCard = false}) {
    final wasSelected = _selected == item.id;
    if (!wasSelected || !fromCard) {
      setState(() { _selected = item.id; _mapMoved = false; });
      _move(item.point, math.max(15.0, _zoom));
    }
    if (!fromCard && _pages.hasClients) {
      final index = _results.indexWhere((b) => b.id == item.id);
      if (index >= 0 && (_pages.page?.round() != index)) _pages.jumpToPage(index);
    }
    if (nearbyPhone(item.phone).isEmpty && item.resolvePhone != null &&
        !_phones.containsKey(item.id) && !_pendingPhones.contains(item.id)) {
      unawaited(_resolvePhone(item));
    }
  }
  Future<void> _resolvePhone(NearbyMapBusiness item) async {
    final generation = _phoneGeneration;
    setState(() => _pendingPhones.add(item.id));
    String phone = '';
    try { phone = nearbyPhone(await item.resolvePhone!()); } catch (_) { /* No contact exposed. */ }
    if (!mounted || generation != _phoneGeneration) return;
    setState(() { _phones[item.id] = phone; _pendingPhones.remove(item.id); });
  }
  Future<void> _call(String number) async {
    final safe = nearbyPhone(number);
    if (safe.isEmpty) return;
    final uri = Uri(scheme: 'tel', path: safe);
    var ok = false;
    try { ok = await (widget.externalLauncher?.call(uri) ??
        launchUrl(uri, mode: LaunchMode.externalApplication)); } catch (_) { /* Show retry. */ }
    if (mounted && !ok) ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not open the phone dialler.')));
  }
  String _distance(NearbyMapBusiness item) {
    final km = nearbyDistanceKm(_center, item.point);
    return km < 1 ? '${(km * 1000).round()} m away' : '${km.toStringAsFixed(1)} km away';
  }
  Widget _businessImage(NearbyMapBusiness item) {
    final fallback = ColoredBox(color: item.verified ? _forest : _mint,
        child: Center(child: Icon(teyzaDiscoveryIcon(item.category), size: 40,
            color: item.verified ? _gold : _forest)));
    final uri = Uri.tryParse(item.photo);
    if (!item.verified || uri == null || uri.scheme != 'https' ||
        uri.host.isEmpty || uri.userInfo.isNotEmpty) return fallback;
    return Image.network(item.photo, fit: BoxFit.cover, width: double.infinity,
        errorBuilder: (_, __, ___) => fallback);
  }
  Marker _marker(NearbyMapBusiness item, bool selected) => Marker(point: item.point, width: selected ? 48 : 34, height: selected ? 48 : 34,
      child: Semantics(button: true, label: item.name, selected: selected,
        child: GestureDetector(key: ValueKey('nearby-marker-${item.id}'),
          onTap: () => _select(item), child: DecoratedBox(decoration: BoxDecoration(
            shape: BoxShape.circle, color: selected ? _forest : const Color(0xFF357D70),
            border: Border.all(color: item.verified ? _gold : Colors.white, width: 3),
            boxShadow: const [BoxShadow(color: Color(0x30000000), blurRadius: 5)]),
            child: Icon(teyzaDiscoveryIcon(item.category), color: Colors.white,
                size: selected ? 25 : 17)))));
  Widget _mapView(List<NearbyMapBusiness> items) => ClipRRect(
    key: _mapKey, borderRadius: BorderRadius.circular(22),
    child: SizedBox(height: _expanded ? 460 : 270, child: Stack(children: [
      Positioned.fill(child: FlutterMap(mapController: _map,
        options: MapOptions(initialCenter: _center, initialZoom: _zoom,
          minZoom: 3, maxZoom: 18, backgroundColor: const Color(0xFFE1EDE4),
          onMapReady: () { _mapReady = true; },
          onPositionChanged: (_, hasGesture) {
            if (hasGesture && !_mapMoved && mounted) setState(() => _mapMoved = true);
          }),
        children: [
          if (_tiles) TileLayer(urlTemplate: _tileTemplate,
              userAgentPackageName: 'com.asiyedriver.asiye', maxNativeZoom: 18),
          CircleLayer(circles: [CircleMarker(point: _center,
            radius: _radius * 1000.0, useRadiusInMeter: true,
            color: const Color(0x20005D4C), borderColor: const Color(0x88005D4C),
            borderStrokeWidth: 1.5)]),
          MarkerLayer(markers: [Marker(point: widget.origin, width: 26, height: 26,
            child: const Tooltip(message: 'Confirmed shopping location',
              child: Icon(Icons.my_location, color: Color(0xFF2868CC), size: 24)))]),
          // Draw selected marker last so it remains tappable above nearby pins.
          MarkerLayer(markers: [
            for (final item in items.where((b) => b.id != _selected)) _marker(item, false),
            for (final item in items.where((b) => b.id == _selected)) _marker(item, true),
          ]),
        ])),
      Positioned(top: 9, left: 9, child: Material(color: Colors.white,
        borderRadius: BorderRadius.circular(30), child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
          child: Text('${items.length} results · $_radius km',
            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12))))),
      if (_mapMoved) Positioned(top: 46, left: 10, right: 10, child: Center(
        child: FilledButton.tonalIcon(key: const ValueKey('nearby-search-map-area'),
          onPressed: () { if (_mapReady) _changeCenter(_map.camera.center); },
          icon: const Icon(Icons.search), label: const Text('Search this area')))),
      Positioned(top: 9, right: 9, child: Material(color: Colors.white,
        shape: const CircleBorder(), child: IconButton(
          tooltip: _expanded ? 'Reduce map' : 'Expand map',
          onPressed: () => setState(() => _expanded = !_expanded),
          icon: Icon(_expanded ? Icons.fullscreen_exit : Icons.fullscreen, color: _forest)))),
      Positioned(bottom: 25, right: 9, child: Material(color: Colors.white,
        shape: const CircleBorder(), child: IconButton(
          tooltip: 'Return to confirmed area', onPressed: () => _changeCenter(widget.origin),
          icon: const Icon(Icons.my_location, color: _forest)))),
      Positioned(left: 0, right: 0, bottom: 0, child: ColoredBox(color: Colors.white70,
        child: Padding(padding: const EdgeInsets.all(4), child: Text(
          _tiles ? _tileCredit : 'Coordinate preview · street tiles not configured',
          textAlign: TextAlign.center, style: const TextStyle(fontSize: 10))))),
    ])));

  Widget _card(NearbyMapBusiness item, {bool compact = false}) => Material(
    color: item.verified ? _forest : Colors.white, borderRadius: BorderRadius.circular(19),
    clipBehavior: Clip.antiAlias, child: InkWell(
      key: ValueKey(compact ? 'nearby-category-card-${item.id}' : 'nearby-card-${item.id}'),
      onTap: () {
        _select(item);
        if (compact && _mapKey.currentContext != null) {
          unawaited(Scrollable.ensureVisible(_mapKey.currentContext!,
              duration: const Duration(milliseconds: 220), alignment: .05));
        }
      }, child: Container(decoration: BoxDecoration(borderRadius: BorderRadius.circular(19),
          border: Border.all(color: item.id == _selected ? _gold : const Color(0xFFD7E6D9),
            width: item.id == _selected ? 2 : 1)),
        padding: const EdgeInsets.all(10), child: Column(crossAxisAlignment: CrossAxisAlignment.start,
          children: [Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(12),
              child: SizedBox(width: double.infinity, child: _businessImage(item)))),
            const SizedBox(height: 7),
            if (item.verified) const Text('✓ Teyza Verified', maxLines: 1,
              style: TextStyle(fontSize: 11, color: _gold, fontWeight: FontWeight.w800)),
            Text(item.name, maxLines: 2, overflow: TextOverflow.ellipsis,
              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15,
                  color: item.verified ? Colors.white : _forest)),
            Text(item.description, maxLines: 2, overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, color: item.verified ? Colors.white70 : Colors.black54)),
            Text(_distance(item), style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700,
                color: item.verified ? _gold : _forest)),
          ]))));

  Widget _details(NearbyMapBusiness item) {
    final supplied = nearbyPhone(item.phone);
    final number = supplied.isNotEmpty ? supplied : (_phones[item.id] ?? '');
    return Container(key: ValueKey('nearby-details-${item.id}'),
      padding: const EdgeInsets.all(14), decoration: BoxDecoration(color: Colors.white,
        borderRadius: BorderRadius.circular(20), border: Border.all(color: item.verified ? _gold : _mint)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          ClipRRect(borderRadius: BorderRadius.circular(13), child: SizedBox(width: 64, height: 64,
            child: _businessImage(item))), const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (item.verified) const Text('✓ Teyza Verified', style: TextStyle(color: _forest, fontWeight: FontWeight.w800)),
            Text(item.name, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900, color: _forest)),
            Text('${teyzaDiscoveryCategoryLabel(item.category)} · ${_distance(item)}',
                style: const TextStyle(fontSize: 12, color: Colors.black54)),
          ])), IconButton(tooltip: 'Close business details', onPressed: () => setState(() => _selected = null),
              icon: const Icon(Icons.close)),
        ]), const SizedBox(height: 8), Text(item.description),
        if (item.address.trim().isNotEmpty) Padding(padding: const EdgeInsets.only(top: 5),
          child: Text(item.address, style: const TextStyle(color: Colors.black54, fontSize: 12))),
        if (_pendingPhones.contains(item.id)) const Padding(padding: EdgeInsets.only(top: 6),
          child: Text('Checking public contact details…', style: TextStyle(fontSize: 12))),
        if (number.isEmpty && !_pendingPhones.contains(item.id)) const Padding(padding: EdgeInsets.only(top: 6),
          child: Text('No public phone number available', style: TextStyle(fontSize: 12, color: Colors.black54))),
        const SizedBox(height: 10), Wrap(spacing: 7, runSpacing: 7, children: [
          if (item.onChat != null) OutlinedButton.icon(key: const ValueKey('nearby-chat'),
              onPressed: item.onChat, icon: const Icon(Icons.chat_bubble_outline), label: const Text('Chat')),
          if (number.isNotEmpty) OutlinedButton.icon(key: const ValueKey('nearby-call'),
              onPressed: () => unawaited(_call(number)), icon: const Icon(Icons.call_outlined), label: const Text('Call')),
          OutlinedButton.icon(key: const ValueKey('nearby-directions'), onPressed: item.onDirections,
              icon: const Icon(Icons.directions_outlined), label: const Text('Directions')),
          if (item.onShop != null) FilledButton.icon(key: const ValueKey('nearby-shop'),
              onPressed: item.onShop, icon: const Icon(Icons.shopping_bag_outlined), label: const Text('Shop')),
        ]), SizedBox(width: double.infinity, child: TextButton(onPressed: item.onProfile,
            child: const Text('View business profile'))),
      ]));
  }
  @override
  Widget build(BuildContext context) {
    final items = _results;
    final matches = items.where((b) => b.id == _selected);
    final selected = matches.isEmpty ? null : matches.first;
    final scale = MediaQuery.textScalerOf(context).scale(1).clamp(1.0, 2.5);
    final cardHeight = 218 + (scale - 1) * 100;
    final availableGroups = <String>{for (final item in items) item.category};
    return Column(key: const ValueKey('teyza-nearby-marketplace'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [const Icon(Icons.location_on_outlined, color: _forest),
        Expanded(child: Text(_center == widget.origin ? widget.locationLabel : 'Browsing another map area', maxLines: 2, overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
        TextButton(onPressed: widget.onChooseLocation, child: const Text('Change'))]),
      const SizedBox(height: 6),
      TextField(key: const ValueKey('nearby-business-search'), onChanged: (s) => _changeFilter(_category, s),
        decoration: InputDecoration(hintText: 'Find businesses nearby', prefixIcon: const Icon(Icons.search),
          filled: true, fillColor: Colors.white, border: OutlineInputBorder(borderRadius: BorderRadius.circular(30),
            borderSide: BorderSide.none))),
      const SizedBox(height: 8),
      SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
        for (final group in teyzaDiscoveryCategories) Padding(padding: const EdgeInsets.only(right: 6),
          child: ChoiceChip(key: ValueKey('nearby-filter-${group.id}'),
            label: Text(group.label), selected: _category == group.id,
            onSelected: (_) => _changeFilter(group.id, _query))),
      ])),
      Row(children: [const Expanded(child: Text('Businesses within', style: TextStyle(fontWeight: FontWeight.w700))),
        DropdownButton<int>(key: const ValueKey('nearby-radius'), value: _radius,
          items: nearbyMapRadii.map((r) => DropdownMenuItem(value: r, child: Text('$r km'))).toList(),
          onChanged: _changeRadius)]),
      _mapView(items),
      Align(alignment: Alignment.centerRight, child: TextButton.icon(
        onPressed: _busy ? null : () => unawaited(_refresh(force: true)),
        icon: const Icon(Icons.refresh, size: 17), label: const Text('Refresh nearby'))),
      if (_busy) const LinearProgressIndicator(),
      if (_failed.isNotEmpty) Row(children: [const Expanded(child: Text('Some business categories could not refresh. Other results remain available.')),
        TextButton(onPressed: _busy ? null : () => unawaited(_refresh(force: true)), child: const Text('Retry'))]),
      if (selected != null) Padding(padding: const EdgeInsets.only(top: 10), child: _details(selected)),
      const SizedBox(height: 14),
      Text('Explore nearby', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900, color: _forest)),
      Text('Within $_radius km of the search centre · straight-line distance', style: const TextStyle(fontSize: 12, color: Colors.black54)),
      if (items.isEmpty && !_busy) const Padding(padding: EdgeInsets.all(16),
          child: Text('No matching businesses in this radius. Try another category or increase the distance.')),
      if (items.isNotEmpty) SizedBox(height: cardHeight.toDouble(), child: PageView.builder(
        key: const ValueKey('nearby-swipe-cards'), controller: _pages, itemCount: items.length,
        onPageChanged: (i) { if (i < items.length) _select(items[i], fromCard: true); },
        itemBuilder: (_, i) => Padding(padding: const EdgeInsets.fromLTRB(0, 8, 8, 8), child: _card(items[i])))),
      if (_category == 'all') for (final group in teyzaDiscoveryCategories.where((g) => availableGroups.contains(g.id))) ...[
        const SizedBox(height: 14), Text(teyzaDiscoveryCategoryLabel(group.id),
          style: const TextStyle(color: _forest, fontSize: 17, fontWeight: FontWeight.w800)),
        SizedBox(height: cardHeight.toDouble(), child: ListView(scrollDirection: Axis.horizontal,
          children: [for (final item in items.where((b) => b.category == group.id).take(10))
            SizedBox(width: 174, child: Padding(padding: const EdgeInsets.fromLTRB(0, 8, 8, 8),
              child: _card(item, compact: true)))])),
      ],
      const Padding(padding: EdgeInsets.only(top: 7, bottom: 15), child: Text(
        'Business directory: Overture Maps. Verified merchant details supplied by Teyza. Results may be limited by directory coverage.',
        style: TextStyle(fontSize: 11, color: Colors.black54))),
    ]);
  }
}
