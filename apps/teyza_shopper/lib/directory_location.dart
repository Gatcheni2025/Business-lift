import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'nearby_marketplace.dart';
import 'shopper_design.dart';

const directoryLocationKey = 'teyza_confirmed_discovery_location_v1';

class DirectoryLocation {
  final LatLng point;
  final String address;
  final String locality,subLocality;
  const DirectoryLocation(this.point,this.address,{this.locality='',this.subLocality=''});
  List<String> get verifiedAreas=><String>{
    for(final a in [subLocality,locality])if(a.trim().length>=2&&a.trim().length<=80)a.trim()
  }.toList();
  String get displayAddress => address.trim().isNotEmpty ? address :
    'Address unavailable · ${point.latitude.toStringAsFixed(5)}, ${point.longitude.toStringAsFixed(5)}';
  String encode() => jsonEncode({'lat': point.latitude, 'lon': point.longitude, 'address': address,'locality':locality,'subLocality':subLocality});
  static DirectoryLocation? decode(String? raw) {
    if (raw == null) return null;
    try {
      final data = jsonDecode(raw);
      if (data is! Map || data['lat'] is! num || data['lon'] is! num || data['address'] is! String) return null;
      final lat = (data['lat'] as num).toDouble(), lon = (data['lon'] as num).toDouble();
      if (!validNearbyPoint(lat, lon)) return null;
      String field(String k)=>data[k] is String?data[k] as String:'';
      return DirectoryLocation(LatLng(lat,lon),data['address'] as String,locality:field('locality'),subLocality:field('subLocality'));
    } catch (_) { return null; }
  }
}

Future<DirectoryLocation?> restoreDirectoryLocation() async {
  try {
    final prefs = await SharedPreferences.getInstance();
    return DirectoryLocation.decode(prefs.getString(directoryLocationKey));
  } catch (_) { return null; }
}

Future<bool> saveDirectoryLocation(DirectoryLocation value) async {
  try {
    final prefs = await SharedPreferences.getInstance();
    return await prefs.setString(directoryLocationKey, value.encode());
  } catch (_) { return false; }
}

Future<DirectoryLocation> captureDirectoryLocation({bool requestPermission = true,ValueChanged<LatLng>? onFix}) async {
  if (!await Geolocator.isLocationServiceEnabled()) throw StateError('Turn on device location.');
  var permission = await Geolocator.checkPermission();
  if (requestPermission && permission == LocationPermission.denied) permission = await Geolocator.requestPermission();
  if (permission != LocationPermission.always && permission != LocationPermission.whileInUse) {
    throw StateError('Allow location access in your device settings.');
  }
  final current = await Geolocator.getCurrentPosition(locationSettings:
    const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 20)));
  if (!validNearbyPoint(current.latitude, current.longitude)) throw StateError('Invalid GPS position.');
  final point = LatLng(current.latitude, current.longitude);
  // Camera can use the live fix immediately, without waiting for geocoding.
  onFix?.call(point);
  var address='',locality='',subLocality='';
  try {
    // Native platform reverse geocoding: no Google Places or legacy backend.
    final places = await placemarkFromCoordinates(point.latitude, point.longitude)
      .timeout(const Duration(seconds: 8));
    if (places.isNotEmpty) {
      final place = places.first;
      locality=place.locality?.trim()??'';subLocality=place.subLocality?.trim()??'';
      final street = place.street?.trim() ?? '';
      final thoroughfare = [place.subThoroughfare, place.thoroughfare]
        .whereType<String>().map((s) => s.trim()).where((s) => s.isNotEmpty).join(' ');
      final parts = <String>[];
      for (final value in [street.isNotEmpty ? street : thoroughfare,
        place.subLocality, place.locality, place.administrativeArea, place.postalCode]) {
        final part = value?.trim() ?? '';
        if (part.isNotEmpty && !parts.any((s) => s.toLowerCase() == part.toLowerCase())) parts.add(part);
      }
      address = parts.join(', ');
    }
  } catch (_) { /* Never invent an address. */ }
  return DirectoryLocation(point,address,locality:locality,subLocality:subLocality);
}

class DirectoryLocationConfirmation extends StatefulWidget {
  final Future<DirectoryLocation> Function() capture;
  final VoidCallback? browse;
  const DirectoryLocationConfirmation({super.key, required this.capture,this.browse});
  @override
  State<DirectoryLocationConfirmation> createState() => _DirectoryLocationConfirmationState();
}
class _DirectoryLocationConfirmationState extends State<DirectoryLocationConfirmation> {
  bool _useGps = true, _busy = true;
  DirectoryLocation? _result;
  String? _error;
  @override
  void initState() {
    super.initState();
    unawaited(_capture());
  }
  Future<void> _capture() async {
    setState(() { _busy = true; _error = null; _result = null; });
    try {
      final result = await widget.capture();
      if (mounted) setState(() => _result = result);
    } catch (_) {
      if (mounted) setState(() => _error = 'Location is unavailable. Turn on GPS and allow location access, then try again.');
    } finally { if (mounted) setState(() => _busy = false); }
  }
  @override
  Widget build(BuildContext context) => SafeArea(top: false,
    child: SingleChildScrollView(padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Center(child: TeyzaWordmark(width: 135)),
        const SizedBox(height: 16),
        Center(child: Container(width: 86, height: 86, decoration: BoxDecoration(
          gradient: TeyzaDesign.brandGradient, borderRadius: BorderRadius.circular(30)),
          child: const Icon(Icons.location_on_rounded, size: 47, color: Colors.white))),
        const SizedBox(height: 12),
        Text('Confirm your location', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 12),
        CheckboxListTile(key: const ValueKey('directory-use-my-location'), value: _useGps,
          controlAffinity: ListTileControlAffinity.leading, contentPadding: EdgeInsets.zero,
          title: const Text('Use my location'), onChanged: (value) => setState(() => _useGps = value == true)),
        const SizedBox(height: 8),
        DecoratedBox(decoration: BoxDecoration(color: const Color(0xFFEAF5EF), borderRadius: BorderRadius.circular(18)),
          child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('YOUR CURRENT ADDRESS', style: TextStyle(color: Color(0xFF005D4C), fontSize: 11, fontWeight: FontWeight.w800)),
            const SizedBox(height: 7),
            if (_busy) const LinearProgressIndicator()
            else Text(_error ?? _result?.displayAddress ?? 'Address unavailable',
              key: const ValueKey('directory-current-address'), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
            if (_error != null) TextButton(onPressed: _capture, child: const Text('Try again')),
          ]))),
        const SizedBox(height: 20),
        FilledButton(key: const ValueKey('directory-confirm-location'),
          onPressed: _useGps && !_busy && _result != null ? () => Navigator.pop(context, _result) : null,
          child: const Padding(padding: EdgeInsets.symmetric(vertical: 10), child: Text('Confirm'))),
        const SizedBox(height: 6),
        if(widget.browse!=null) TextButton.icon(onPressed:widget.browse,icon:const Icon(Icons.travel_explore),label:const Text('Search another area')),
        const Text('We remember your confirmed location on this device. You can change it anytime.',
          textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: Color(0xFF53675D))),
      ])));
}
