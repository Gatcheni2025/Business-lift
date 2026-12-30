import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import 'package:mapbox_maps_flutter/mapbox_maps_flutter.dart' as mb;
import 'shopper_splash.dart';

const _accessToken = String.fromEnvironment('TEYZA_MAPBOX_ACCESS_TOKEN');
const teyzaShopperStreetZoom=16.3;
final teyzaMapboxEnabled = const bool.fromEnvironment('TEYZA_MAPBOX_ENABLED') &&
    _accessToken.startsWith('pk.');

void configureTeyzaMapbox() {
  if (teyzaMapboxEnabled) mb.MapboxOptions.setAccessToken(_accessToken);
}

// Shared palette for Mapbox layers, filter chips and category labels.
const teyzaMapCategoryColors = <String, String>{
  'spaza': '#16743a', 'retail': '#007c83', 'food': '#bc5100',
  'beauty': '#983daf', 'wholesale': '#274eb2', 'manufacturing': '#7151b8',
  'home': '#a36613', 'auto': '#455a64', 'professional': '#3447a4',
  'logistics': '#1475b8', 'events': '#bb326b', 'services': '#087b68',
};
Color teyzaMapCategoryColor(String category) => Color(int.parse(
  'FF' + (teyzaMapCategoryColors[category] ?? '#005d4c').substring(1), radix: 16));
List<Object> teyzaMapColorExpression() => [
  'match', ['get', 'category'],
  for (final entry in teyzaMapCategoryColors.entries) ...[entry.key, entry.value],
  '#005d4c',
];
// Category pictograms from the existing Mapbox Streets sprite; circles remain a safe fallback.
const _categorySprites=<Object>['match',['get','category'],'spaza','grocery','retail','shop','food','restaurant','beauty','hairdresser','wholesale','shop','manufacturing','industry','home','hardware','auto','car','professional','commercial','logistics','warehouse','events','theatre','services','hospital','shop'];

class TeyzaMapPoint {
  final String id, category, name;
  final String? price;
  final LatLng coordinate;
  final bool verified;
  const TeyzaMapPoint(this.id, this.coordinate, this.category, this.verified, {this.name = '', this.price});
}

Map<String, Object?> _collection(List<Map<String, Object?>> features) =>
  {'type': 'FeatureCollection', 'features': features};

Map<String, Object?> _point(LatLng p, Map<String, Object?> properties) => {
  'type': 'Feature', 'properties': properties,
  'geometry': {'type': 'Point', 'coordinates': [p.longitude, p.latitude]},
};

/// Select non-overlapping pins in screen space without moving shop coordinates.
/// Search adjacent grid cells as well so two shops on a cell edge never stack.
/// Mapbox handles its own text collisions. Flutter markers include a name plate.
Set<String> teyzaCompactPins(Iterable<TeyzaMapPoint> points, double zoom,
    {bool flutterMap = false}) {
  final scale = (flutterMap ? 256.0 : 512.0) * math.pow(2, zoom);
  final width = flutterMap ? 156.0 : 44.0;
  final height = flutterMap ? 84.0 : 44.0;
  final occupied = <(int, int), Offset>{};
  final compact = <String>{};
  bool overlaps(Offset point, int x, int y) {
    for (var i = x - 1; i <= x + 1; i++) {
      for (var j = y - 1; j <= y + 1; j++) {
        final other = occupied[(i, j)];
        if (other != null && (point.dx - other.dx).abs() < width &&
            (point.dy - other.dy).abs() < height) return true;
      }
    }
    return false;
  }
  // Preserve the current ordering within each priority group.
  for (final verified in [true, false]) {
    for (final p in points) {
      if (p.verified != verified || p.price != null) continue;
      final lat = p.coordinate.latitude.clamp(-85.0, 85.0) * math.pi / 180;
      final pixel = Offset(scale * p.coordinate.longitude / 360,
          scale * math.log(math.tan(math.pi / 4 + lat / 2)) / (2 * math.pi));
      final x = (pixel.dx / width).floor();
      final y = (pixel.dy / height).floor();
      if (overlaps(pixel, x, y)) {
        compact.add(p.id);
      } else {
        occupied[(x, y)] = pixel;
      }
    }
  }
  return compact;
}

String teyzaMapPointsJson(Iterable<TeyzaMapPoint> points, {String? selected,
    bool selectionOnly = false, bool focusSelection = false, double? zoom}) {
  // Keep other shops at their true coordinates and allow price comparisons.
  final dim = focusSelection && !selectionOnly && selected != null &&
      points.any((point) => point.id == selected && point.price == null);
  final compact = zoom != null && !selectionOnly && !dim
      ? teyzaCompactPins(points, zoom) : const <String>{};
  return jsonEncode(_collection([
    for (final p in points)
      if (selectionOnly ? p.id == selected : p.id != selected)
        _point(p.coordinate, {
          if (dim) 'muted': true,
          if (compact.contains(p.id)) 'compact': true,
          'businessId': p.id, 'category': p.category, 'verified': p.verified, 'name': p.name, if(p.price!=null) 'price': p.price,
        }),
  ]));
}

/// A geodesic circle in metres, not an arbitrary number of map pixels.
String teyzaRadiusJson(LatLng center, int radiusKm, {required bool confirmed}) {
  if (!confirmed) return jsonEncode(_collection([]));
  const radians = math.pi / 180;
  final lat = center.latitude * radians, lon = center.longitude * radians;
  final distance = radiusKm / 6371.0088;
  List<double> vertex(int index) {
    final angle = index * 2 * math.pi / 96;
    final a = math.asin(math.sin(lat) * math.cos(distance) +
      math.cos(lat) * math.sin(distance) * math.cos(angle));
    final b = lon + math.atan2(math.sin(angle) * math.sin(distance) * math.cos(lat),
      math.cos(distance) - math.sin(lat) * math.sin(a));
    return [((b / radians + 540) % 360) - 180, a / radians];
  }
  return jsonEncode(_collection([
    {'type': 'Feature', 'properties': <String, Object?>{},
      'geometry': {'type': 'Polygon', 'coordinates': [
        [for (var i = 0; i < 96; i++) vertex(i), vertex(0)],
      ]}},
  ]));
}

/// Web Mercator fallback when Mapbox has not returned a fitted zoom yet.
/// The visible map area excludes controls and the business sheet.
double teyzaRadiusFitZoom(LatLng center,int radiusKm,double width,double height){
  final lat=radiusKm/111.195;
  final lon=lat/math.max(.15,math.cos(center.latitude*math.pi/180));
  double y(double latitude){
    final a=latitude.clamp(-85.0,85.0).toDouble()*math.pi/180;
    return math.log(math.tan(math.pi/4+a/2))/(2*math.pi);
  }
  final xSpan=math.max(1e-9,2*lon/360);
  final ySpan=math.max(1e-9,(y(center.latitude+lat)-y(center.latitude-lat)).abs());
  final scale=math.min(math.max(1.0,width)/(512*xSpan),math.max(1.0,height)/(512*ySpan));
  return (math.log(scale)/math.ln2).clamp(3.0,17.0).toDouble();
}

class TeyzaNativeMap extends StatefulWidget {
  final LatLng center, origin;
  final int radius, cameraRevision;
  final bool confirmed, originIsGps, browsingArea, preview, namedPins, closeUserView;
  final double topInset, bottomInset;
  final List<TeyzaMapPoint> businesses;
  final String? selected;
  final LatLng? focus;
  final ValueChanged<String> onSelect;
  final ValueChanged<LatLng> onCenterChanged;
  final VoidCallback onPan;
  final VoidCallback? onClearSelection;
  const TeyzaNativeMap({super.key, required this.center, required this.origin,
    required this.radius, required this.confirmed, required this.businesses,
    required this.cameraRevision, required this.topInset, required this.bottomInset,
    required this.onSelect, required this.onCenterChanged, required this.onPan,
    this.selected, this.focus, this.originIsGps = false, this.browsingArea=false, this.preview = false, this.namedPins = false,
    this.closeUserView = false, this.onClearSelection});
  @override
  State<TeyzaNativeMap> createState() => _TeyzaNativeMapState();
}

class _TeyzaNativeMapState extends State<TeyzaNativeMap> {
  static const _businesses = 'teyza-businesses';
  static const _selected = 'teyza-selected';
  static const _radius = 'teyza-radius';
  static const _origin = 'teyza-origin';
  static const _clusters = 'teyza-clusters';
  static const _pins = 'teyza-pins';
  static const _active = 'teyza-active';
  mb.MapboxMap? _map;
  late final mb.CameraViewportState _initialViewport = mb.CameraViewportState(
    center: _mbPoint(widget.center), zoom: widget.preview ? 15.5 : widget.confirmed ?
      (widget.closeUserView ? teyzaShopperStreetZoom : widget.namedPins ? 14.0 : 11.0) : 5.3,
    pitch: 0, bearing: 0);
  bool _ready = false, _failed = false, _updating = false, _dirty = false;
  int _generation = 0, _appliedCamera = -1, _retry = 0;
  double _pinZoom = 14;
  final _lastData = <String, String>{};

  mb.Point _mbPoint(LatLng point) =>
    mb.Point(coordinates: mb.Position(point.longitude, point.latitude));
  LatLng _latLng(mb.Point point) =>
    LatLng(point.coordinates.lat.toDouble(), point.coordinates.lng.toDouble());

  Map<String, String> _data() => {
    _businesses: teyzaMapPointsJson(widget.businesses, selected: widget.selected,
        focusSelection: widget.namedPins && !widget.preview,
        zoom: widget.namedPins && !widget.preview ? _pinZoom : null),
    _selected: teyzaMapPointsJson(widget.businesses, selected: widget.selected, selectionOnly: true),
    _radius: teyzaRadiusJson(widget.center, widget.radius, confirmed: widget.confirmed && !widget.preview && !widget.closeUserView),
    _origin: jsonEncode(_collection(widget.confirmed && !widget.preview ? [
      _point(widget.origin, {'label': widget.originIsGps ? 'You' : widget.browsingArea ? 'Search area' : 'Your area'}),
    ] : [])),
  };

  @override
  void didUpdateWidget(covariant TeyzaNativeMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    _schedule();
  }

  Future<void> _layer(mb.MapboxMap map, String id, String type, String source,
      Map<String, Object?> paint, {List<Object>? filter, Map<String, Object?>? layout}) =>
    map.addStyleLayer(jsonEncode({
      'id': id, 'type': type, 'source': source, 'paint': paint,
      if (filter != null) 'filter': filter,
      if (layout != null) 'layout': layout,
    }), null);

  Future<void> _install() async {
    final map = _map;
    if (map == null || _ready) return;
    final gen = ++_generation;
    try {
      final data = _data();
      for (final entry in data.entries) {
        await map.addSource(mb.GeoJsonSource(id: entry.key, data: entry.value,
          cluster: entry.key == _businesses ? !widget.namedPins : null,
          clusterRadius: entry.key == _businesses && !widget.namedPins ? 48.0 : null,
          clusterMaxZoom: entry.key == _businesses && !widget.namedPins ? 18.0 : null,
          maxzoom: entry.key == _businesses ? 20.0 : null));
      }
      await _layer(map, 'teyza-radius-fill', 'fill', _radius,
        {'fill-color': '#0b5d4a', 'fill-opacity': widget.namedPins ? .035 : .13});
      await _layer(map, 'teyza-radius-edge', 'line', _radius,
        {'line-color': '#0b5d4a', 'line-opacity': widget.namedPins ? .45 : 1.0, 'line-width': 2, 'line-dasharray': [2, 2]});
      if (!widget.namedPins) await _layer(map, _clusters, 'circle', _businesses, {
        'circle-color': '#0a4d3c',
        'circle-radius': ['step', ['get', 'point_count'], 17, 15, 21, 50, 25],
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5,
      }, filter: ['has', 'point_count']);
      if (!widget.namedPins) await _layer(map, 'teyza-cluster-counts', 'symbol', _businesses,
        {'text-color': '#ffffff'}, filter: ['has', 'point_count'],
        layout: {'text-field': ['to-string', ['get', 'point_count_abbreviated']],
          'text-size': 13, 'text-allow-overlap': true, 'text-ignore-placement': true});
      final colors = <Object>['case',['get','verified'],'#0a4d3c',teyzaMapColorExpression()];
      const muted = ['has', 'muted'];
      const compact = ['has', 'compact'];
      const small = ['any', muted, compact];
      const showLabel = ['!', small];
      await _layer(map, _pins, 'circle', _businesses, {
        'circle-color': colors,
        'circle-radius': ['case', small, 5, ['get','verified'],widget.namedPins?17:13,widget.namedPins?14:10],
        'circle-opacity': ['case', muted, .28, compact, .56, 1],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-opacity': ['case', small, .5, 1],
        'circle-stroke-width': ['case', small, 1, 2.5],
      }, filter: ['!', ['has', 'point_count']], layout: {'circle-sort-key':['case',small,-1,['get','verified'],1,0]});
      await _layer(map, 'teyza-pin-labels', 'symbol', _businesses, {'text-color': '#ffffff'},
        filter: ['all', showLabel, ['!', ['has', 'point_count']]], layout: {
          'icon-image': ['image',_categorySprites], 'icon-size':1.05,'icon-allow-overlap':true,'icon-ignore-placement':true,
          'text-field': '',
          'text-size': widget.namedPins ? 16 : 10, 'text-allow-overlap': true, 'text-ignore-placement': true,
        });
      // Verification is a small gold seal. Category pictograms remain legible
      // inside the emerald pin, and no extra status is inferred from a price.
      await _layer(map, 'teyza-verified-seals', 'circle', _businesses, {
        'circle-color': '#d9b65c', 'circle-radius': widget.namedPins ? 6 : 5,
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5,
        'circle-translate': widget.namedPins ? [12, -12] : [9, -9],
        'circle-translate-anchor': 'viewport',
      }, filter: ['all', showLabel, ['==', ['get', 'verified'], true], ['!', ['has', 'point_count']]]);
      await _layer(map, 'teyza-verified-seal-checks', 'symbol', _businesses,
        {'text-color': '#0a4d3c'},
        filter: ['all', showLabel, ['==', ['get', 'verified'], true], ['!', ['has', 'point_count']]],
        layout: {'text-field': '✓', 'text-size': widget.namedPins ? 10 : 9,
          'text-offset': widget.namedPins ? [1.2, -1.2] : [1, -1],
          'text-allow-overlap': true, 'text-ignore-placement': true});
      if (widget.namedPins) await _layer(map, 'teyza-business-names', 'symbol', _businesses, {
        'text-color': '#142f29', 'text-halo-color': '#ffffff', 'text-halo-width': 2.5,
      }, filter: showLabel, layout: {'text-field': ['case',['get','verified'],'',['get','name']], 'text-size': 11,
        'symbol-sort-key':['case',['get','verified'],0,1],
        'text-offset': [0, 1.65], 'text-anchor': 'top', 'text-max-width': 12,
        'text-allow-overlap': false, 'text-ignore-placement': false});
      if(widget.namedPins) await _layer(map,'teyza-verified-labels','symbol',_businesses,{'text-color':'#0a4d3c','text-halo-color':'#ffffff','text-halo-width':2.5},filter:['all',showLabel,['==',['get','verified'],true]],layout:{
        'text-field':['case',['has','price'],['get','price'],['get','name']],
        'text-size':12, 'text-variable-anchor':['top','bottom','left','right'],
        'text-radial-offset':1.65, 'text-max-width':16,'text-allow-overlap':false});
      await _layer(map, 'teyza-location-halo', 'circle', _origin,
        {'circle-color': '#2887ef', 'circle-radius': 18, 'circle-opacity': .20});
      await _layer(map, 'teyza-location-dot', 'circle', _origin,
        {'circle-color': '#1677ee', 'circle-radius': 7,
          'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3});
      await _layer(map, 'teyza-location-label', 'symbol', _origin, {
        'text-color': '#164c93', 'text-halo-color': '#ffffff',
        'text-halo-width': 2,
      }, layout: {
        'text-field': ['get', 'label'], 'text-size': 13, 'text-offset': [0, -1.9],
        'text-anchor': 'bottom', 'text-allow-overlap': false, 'text-ignore-placement': true,
      });
      await _layer(map, 'teyza-selection-halo', 'circle', _selected,
        {'circle-color': '#0b5d4a', 'circle-radius': widget.namedPins ? 30 : 26, 'circle-opacity': widget.namedPins ? .13 : .20});
      await _layer(map, _active, 'circle', _selected,
        {'circle-color': colors, 'circle-radius': widget.namedPins ? 20 : 17, 'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 3});
      await _layer(map, 'teyza-active-label', 'symbol', _selected, {'text-color': '#ffffff'},
        layout: {'icon-image':['image',_categorySprites],'icon-size':1.25,'icon-allow-overlap':true,'icon-ignore-placement':true,'text-field': '', 'text-size': 15, 'text-allow-overlap': true,
          'text-ignore-placement': true});
      await _layer(map, 'teyza-active-verified-seal', 'circle', _selected, {
        'circle-color': '#d9b65c', 'circle-radius': 7,
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5,
        'circle-translate': [15, -15], 'circle-translate-anchor': 'viewport',
      }, filter: ['==', ['get', 'verified'], true]);
      await _layer(map, 'teyza-active-verified-check', 'symbol', _selected,
        {'text-color': '#0a4d3c'}, filter: ['==', ['get', 'verified'], true],
        layout: {'text-field': '✓', 'text-size': 11, 'text-offset': [1.36, -1.36],
          'text-allow-overlap': true, 'text-ignore-placement': true});
      if (widget.namedPins) await _layer(map, 'teyza-active-name', 'symbol', _selected, {
        'text-color': colors, 'text-halo-color': '#ffffff', 'text-halo-width': 2,
      }, layout: {'text-field': ['get','name'], 'text-size': 14, 'text-offset': [0, 1.95],
        'text-anchor': 'top', 'text-max-width': 16, 'text-allow-overlap': true});
      if (!mounted || gen != _generation) return;
      _lastData.addAll(data);
      _ready = true;
      _appliedCamera = -1;
      setState(() => _failed = false);
      _schedule();
    } catch (_) {
      if (mounted && gen == _generation) setState(() => _failed = true);
    }
  }

  Future<void> _fit(mb.MapboxMap map) async {
    if(!mounted||!identical(_map,map))return;
    if (widget.preview) {
      await map.setCamera(mb.CameraOptions(center: _mbPoint(widget.focus ?? widget.center),
        zoom: 15.5, pitch: 0, bearing: 0));
      return;
    }
    final padding = mb.MbxEdgeInsets(top: widget.topInset + 18,
      bottom: widget.bottomInset + 16, left: 22, right: 22);
    if (widget.focus != null) {
      final camera=mb.CameraOptions(center: _mbPoint(widget.focus!), zoom: 16,
        padding: padding, pitch: 0, bearing: 0);
      if(MediaQuery.disableAnimationsOf(context))await map.setCamera(camera);
      else await map.flyTo(camera,mb.MapAnimationOptions(duration:300));
      return;
    }
    if (!widget.confirmed) {
      await map.setCamera(mb.CameraOptions(center: _mbPoint(widget.center), zoom: 5.3,
        pitch: 0, bearing: 0));
      return;
    }
    if (widget.closeUserView) {
      final camera=mb.CameraOptions(center: _mbPoint(widget.center), zoom: teyzaShopperStreetZoom,
        padding: padding, pitch: 0, bearing: 0);
      if(MediaQuery.disableAnimationsOf(context))await map.setCamera(camera);
      else await map.flyTo(camera,mb.MapAnimationOptions(duration:350));
      return;
    }
    final lat = widget.radius / 111.195;
    final lon = lat / math.max(.15, math.cos(widget.center.latitude * math.pi / 180));
    final bounds = mb.CoordinateBounds(
      southwest: _mbPoint(LatLng(
        (widget.center.latitude - lat).clamp(-85.0, 85.0).toDouble(),
        (widget.center.longitude - lon).clamp(-180.0, 180.0).toDouble())),
      northeast: _mbPoint(LatLng(
        (widget.center.latitude + lat).clamp(-85.0, 85.0).toDouble(),
        (widget.center.longitude + lon).clamp(-180.0, 180.0).toDouble())),
      infiniteBounds: false);
    // Always apply the search center and the actual overlay padding explicitly.
    // A native bounds calculation is preferred; the geographic zoom fallback
    // keeps radius changes working even during a platform-view layout race.
    final center=widget.center,radius=widget.radius,revision=widget.cameraRevision;
    final viewport=context.size??MediaQuery.sizeOf(context);
    var zoom=teyzaRadiusFitZoom(center,radius,viewport.width-44,
      viewport.height-widget.topInset-widget.bottomInset-34);
    try {
      final fitted=await map.cameraForCoordinateBounds(bounds,padding,0,0,17,null);
      final candidate=fitted.zoom;
      if(candidate!=null&&candidate.isFinite&&candidate>=3&&candidate<=17)zoom=candidate;
    } catch (_) { /* Use the Mercator fit rather than losing the camera action. */ }
    if(!mounted||!identical(_map,map)||revision!=widget.cameraRevision||
       center!=widget.center||radius!=widget.radius||widget.focus!=null)return;
    final camera = mb.CameraOptions(center:_mbPoint(center),zoom:zoom,
      padding:padding,pitch:0,bearing:0);
    if (MediaQuery.disableAnimationsOf(context)) await map.setCamera(camera);
    else await map.flyTo(camera,mb.MapAnimationOptions(duration:450));
  }

  void _schedule() {
    _dirty = true;
    if (_ready && !_updating) unawaited(_sync());
  }

  Future<void> _sync() async {
    final map = _map;
    if (map == null || !_ready || _updating) return;
    _updating = true;
    final generation = _generation;
    try {
      while (mounted && _ready && generation == _generation && _dirty) {
        _dirty = false;
        final data = _data();
        for (final entry in data.entries) {
          if (entry.value == _lastData[entry.key]) continue;
          await map.setStyleSourceProperty(entry.key, 'data', entry.value);
          _lastData[entry.key] = entry.value;
        }
        final requested = widget.cameraRevision;
        if (_appliedCamera != requested) {
          await _fit(map);
          _appliedCamera = requested;
        }
      }
    } catch (_) {
      if (mounted && generation == _generation) setState(() => _failed = true);
    } finally {
      _updating = false;
      if (mounted && _ready && _dirty && !_failed) _schedule();
    }
  }

  Future<void> _tap(mb.Point point) async {
    final map = _map;
    if (map == null || !_ready) return;
    try {
      final pixel = await map.pixelForCoordinate(point);
      final features = await map.queryRenderedFeatures(
        mb.RenderedQueryGeometry.fromScreenCoordinate(pixel),
        mb.RenderedQueryOptions(layerIds: [_active, _pins, 'teyza-active-verified-seal', 'teyza-verified-seals',
          if (widget.namedPins) ...['teyza-active-name','teyza-verified-labels','teyza-business-names'] else _clusters]));
      if (!mounted) return;
      // A dot underneath the highlighted shop must never steal its tap.
      if (widget.namedPins && widget.selected != null && features.any((hit) {
        final properties = hit?.queriedFeature.feature['properties'];
        return properties is Map && properties['businessId'] == widget.selected;
      })) {
        widget.onSelect(widget.selected!);
        return;
      }
      for (final hit in features) {
        if (hit == null) continue;
        final feature = hit.queriedFeature.feature;
        final properties = feature['properties'];
        if (properties is! Map) continue;
        final id = properties['businessId'];
        if (id is String && widget.businesses.any((b) => b.id == id)) {
          widget.onSelect(id);
          return;
        }
        if (properties['point_count'] is num) {
          final geometry = feature['geometry'];
          final coords = geometry is Map ? geometry['coordinates'] : null;
          final target = coords is List && coords.length >= 2 &&
              coords[0] is num && coords[1] is num
            ? LatLng((coords[1] as num).toDouble(), (coords[0] as num).toDouble())
            : _latLng(point);
          final state = await map.getCameraState();
          if (state.zoom >= 18) {
            // Coincident pins remain accessible through the list.
            widget.onCenterChanged(target);
            widget.onPan();
            return;
          }
          final camera = mb.CameraOptions(center: _mbPoint(target),
            zoom: math.min(18.0, state.zoom + 2.5),
            padding: mb.MbxEdgeInsets(top: widget.topInset + 18, left: 22,
              bottom: widget.bottomInset + 16, right: 22));
          if (!mounted) return;
          if (MediaQuery.disableAnimationsOf(context)) await map.setCamera(camera);
          else await map.flyTo(camera, mb.MapAnimationOptions(duration: 400));
          return;
        }
      }
      if (features.isEmpty && widget.selected != null) widget.onClearSelection?.call();
    } catch (_) { /* The list remains usable even if feature queries fail. */ }
  }

  void _retryMap() {
    setState(() {
      ++_generation; ++_retry; _map = null; _ready = false; _failed = false;
      _lastData.clear(); _appliedCamera = -1;
    });
  }

  @override
  void dispose() { ++_generation; _map = null; super.dispose(); }

  @override
  Widget build(BuildContext context) => Stack(children: [
    Positioned.fill(child: mb.MapWidget(
      key: ValueKey('teyza-mapbox-$_retry'),
      styleUri: 'mapbox://styles/mapbox/streets-v12',
      viewport: _initialViewport,
      onMapCreated: (map) async {
        _map = map;
        map.addInteraction(mb.TapInteraction.onMap((event) {
          if (mounted && identical(_map, map)) unawaited(_tap(event.point));
        }), interactionID: 'teyza-business-selection');
        // Keep required Mapbox logo and attribution visible above overlays.
        try {
          if (widget.preview) {
            await map.logo.updateSettings(mb.LogoSettings(position: mb.OrnamentPosition.BOTTOM_LEFT));
            await map.attribution.updateSettings(mb.AttributionSettings(position: mb.OrnamentPosition.BOTTOM_RIGHT));
          } else {
            await map.logo.updateSettings(mb.LogoSettings(
              position: mb.OrnamentPosition.TOP_LEFT, marginTop: widget.topInset + 6));
            await map.attribution.updateSettings(mb.AttributionSettings(
              position: mb.OrnamentPosition.TOP_LEFT, marginTop: widget.topInset + 6,
              marginLeft: 90));
          }
          await map.compass.updateSettings(mb.CompassSettings(enabled: false));
          await map.scaleBar.updateSettings(mb.ScaleBarSettings(enabled: false));
        } catch (_) { /* Do not disable required attribution. */ }
      },
      onStyleLoadedListener: (_) => unawaited(_install()),
      onMapLoadErrorListener: (_) {
        if (mounted && !_ready) setState(() => _failed = true);
      },
      onScrollListener: (_) => widget.onPan(),
      onMapIdleListener: (_) async {
        try {
          final state = await _map?.getCameraState();
          if (!mounted || state == null) return;
          widget.onCenterChanged(_latLng(state.center));
          // Re-evaluate after zooming, never on every frame of a pan or flight.
          if (widget.namedPins && !widget.preview && (_pinZoom - state.zoom).abs() > .02) {
            _pinZoom = state.zoom;
            if (widget.selected == null) _schedule();
          }
        } catch (_) { /* Ignore stale platform views. */ }
      },
    )),
    if (!_ready && !_failed && !widget.preview)
      Positioned(top: widget.topInset + 72, left: 12, right: 76,
        child: IgnorePointer(child: Material(color: Colors.white.withValues(alpha: .94),
          borderRadius: BorderRadius.circular(18), child: const TeyzaPreloader(
            message: 'Opening the map…', compact: true)))),
    if (_failed && widget.preview) Positioned.fill(child: Material(color: const Color(0xFFF4F8F4),
      child: Center(child: TextButton.icon(onPressed: _retryMap,
        icon: const Icon(Icons.map_outlined), label: const Text('Retry map'))))),
    if (_failed && !widget.preview) Positioned(top: widget.topInset + 46, left: 16, right: 76,
      child: Material(color: Colors.white, borderRadius: BorderRadius.circular(14),
        child: Padding(padding: const EdgeInsets.all(9), child: Row(children: [
          const Expanded(child: Text('Map could not load. Business list still available.')),
          TextButton(onPressed: _retryMap, child: const Text('Retry')),
        ])))),
  ]);
}

