import 'package:flutter/material.dart';
import 'package:geocoding/geocoding.dart';
import 'package:latlong2/latlong.dart';
import 'directory_location.dart';

Future<List<DirectoryLocation>> resolveLocalArea(String query) async {
  final found = await locationFromAddress(
    '$query, South Africa',
  ).timeout(const Duration(seconds: 9));
  final result = <DirectoryLocation>[];
  for (final place in found.take(4)) {
    if (!place.latitude.isFinite ||
        !place.longitude.isFinite ||
        place.latitude < -35 ||
        place.latitude > -22 ||
        place.longitude < 16 ||
        place.longitude > 34)
      continue;
    final addresses = await placemarkFromCoordinates(
      place.latitude,
      place.longitude,
    ).timeout(const Duration(seconds: 5));
    final mark = addresses
        .where((e) => e.isoCountryCode?.toUpperCase() == 'ZA')
        .firstOrNull;
    if (mark == null) continue;
    final label = {
      for (final s in [
        mark.subLocality,
        mark.locality,
        mark.subAdministrativeArea,
        mark.administrativeArea,
      ])
        if (s != null && s.trim().isNotEmpty) s.trim(),
    }.join(', ');
    if (label.isEmpty || result.any((r) => r.address == label)) continue;
    result.add(
      DirectoryLocation(
        LatLng(place.latitude, place.longitude),
        label,
        locality: mark.locality ?? query,
        subLocality: mark.subLocality ?? '',
      ),
    );
  }
  return result;
}

class LocalAreaPicker extends StatefulWidget {
  final Map<String, LatLng> presets;
  final Future<List<DirectoryLocation>> Function(String) resolve;
  final bool allowReturn;
  const LocalAreaPicker({
    super.key,
    required this.presets,
    this.allowReturn = false,
    this.resolve = resolveLocalArea,
  });
  @override
  State<LocalAreaPicker> createState() => _AreaState();
}

class _AreaState extends State<LocalAreaPicker> {
  String query = '', message = '';
  List<DirectoryLocation> remote = [];
  bool busy = false;
  int generation = 0;
  Future<void> find() async {
    if (query.length < 2 || busy) return;
    final n = ++generation;
    setState(() {
      busy = true;
      message = '';
      remote = [];
    });
    try {
      final rows = await widget.resolve(query);
      if (mounted && n == generation)
        setState(() {
          remote = rows;
          if (rows.isEmpty) message = 'Try including a town or province.';
        });
    } catch (_) {
      if (mounted && n == generation)
        setState(
          () => message =
              'Could not look up that area. Try adding the province or select a listed area.',
        );
    } finally {
      if (mounted && n == generation) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final places = <String, DirectoryLocation>{
      for (final e in widget.presets.entries)
        if (e.key.toLowerCase().contains(query.toLowerCase()))
          e.key: DirectoryLocation(e.value, e.key, locality: e.key),
      for (final location in remote) location.address: location,
    };
    return Scaffold(
      appBar: AppBar(title: const Text('Explore another area')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const Text(
              'Browse across South Africa. Your saved location and delivery address stay the same.',
            ),
            const SizedBox(height: 14),
            TextField(
              key: const ValueKey('area-name'),
              textInputAction: TextInputAction.search,
              maxLength: 80,
              decoration: InputDecoration(
                labelText: 'Suburb, township or town',
                hintText: 'e.g. Soweto, Gauteng',
                suffixIcon: IconButton(
                  tooltip: 'Find area',
                  icon: const Icon(Icons.search),
                  onPressed: find,
                ),
              ),
              onSubmitted: (_) => find(),
              onChanged: (text) => setState(() {
                generation++;
                busy = false;
                query = text.trim();
                remote = [];
                message = '';
              }),
            ),
            if (busy) const LinearProgressIndicator(),
            if (message.isNotEmpty) Text(message),
            if (query.length >= 2)
              TextButton(
                onPressed: busy ? null : find,
                child: Text('Search South Africa for “$query”'),
              ),
            if (widget.allowReturn)
              ListTile(
                leading: const Icon(Icons.my_location),
                title: const Text('Back to my area'),
                onTap: () => Navigator.pop(context, 'home'),
              ),
            ListTile(
              leading: const Icon(Icons.gps_fixed),
              title: const Text('Use my current location'),
              onTap: () => Navigator.pop(context, 'gps'),
            ),
            const Divider(),
            for (final e in places.entries)
              ListTile(
                leading: const Icon(Icons.place_outlined),
                title: Text(e.key),
                onTap: () => Navigator.pop(context, e.value),
              ),
          ],
        ),
      ),
    );
  }
}
