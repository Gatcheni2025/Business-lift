import 'package:flutter/material.dart';
import 'package:geocoding/geocoding.dart';
import 'package:latlong2/latlong.dart';
import 'directory_location.dart';
import 'shopper_design.dart';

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
  final String? currentArea;
  final int? radius;
  final List<int> radii;
  const LocalAreaPicker({
    super.key,
    required this.presets,
    this.allowReturn = false,
    this.currentArea,
    this.radius,
    this.radii = const [],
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
      backgroundColor: const Color(0xfff4f8f6),
      appBar: AppBar(
        backgroundColor: const Color(0xfff4f8f6),
        title: const Text(
          'Explore another area',
          style: TextStyle(color: TeyzaDesign.ink, fontWeight: FontWeight.bold),
        ),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const Text(
              'Search by name',
              style: TextStyle(
                fontSize: 19,
                color: TeyzaDesign.ink,
                fontWeight: FontWeight.bold,
              ),
            ),
            const SizedBox(height: 4),
            const Text(
              'Browse anywhere in South Africa without changing your saved location or delivery address.',
              style: TextStyle(color: TeyzaDesign.muted),
            ),
            const SizedBox(height: 14),
            TextField(
              key: const ValueKey('area-name'),
              textInputAction: TextInputAction.search,
              maxLength: 80,
              decoration: InputDecoration(
                filled: true,
                fillColor: Colors.white,
                counterText: '',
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
            if (query.isEmpty &&
                widget.currentArea != null &&
                widget.radii.isNotEmpty)
              Container(
                margin: const EdgeInsets.only(top: 18, bottom: 8),
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
                decoration: BoxDecoration(
                  color: Colors.white,
                  border: Border.all(color: TeyzaDesign.border),
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Search further away',
                      style: TextStyle(
                        color: TeyzaDesign.ink,
                        fontWeight: FontWeight.bold,
                        fontSize: 19,
                      ),
                    ),
                    const SizedBox(height: 5),
                    Text(
                      'Distance from ' + widget.currentArea!,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: TeyzaDesign.muted),
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 7,
                      children: [
                        for (final km in widget.radii)
                          ChoiceChip(
                            key: ValueKey('area-radius-$km'),
                            label: Text('$km km',style:const TextStyle(fontFamily:'PT Sans',fontSize:15)),
                            padding: const EdgeInsets.symmetric(horizontal:6),
                            labelPadding: const EdgeInsets.symmetric(horizontal:8),
                            selected: km == widget.radius,
                            showCheckmark: false,
                            selectedColor: TeyzaDesign.forest,
                            backgroundColor: const Color(0xffedf6f1),
                            labelStyle: TextStyle(
                              color: km == widget.radius
                                  ? Colors.white
                                  : TeyzaDesign.forest,
                              fontWeight: FontWeight.bold,
                            ),
                            side: BorderSide.none,
                            onSelected: (_) => Navigator.pop(context, km),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            if (widget.allowReturn && query.isEmpty)
              ListTile(
                leading: const Icon(Icons.my_location),
                title: const Text('Back to my area'),
                onTap: () => Navigator.pop(context, 'home'),
              ),
            if(query.isEmpty) ListTile(
              leading: const Icon(Icons.gps_fixed),
              title: const Text('Use my current location'),
              onTap: () => Navigator.pop(context, 'gps'),
            ),
            if(places.isNotEmpty) const Divider(),
            if(places.isNotEmpty) Padding(
              padding: const EdgeInsets.only(top: 8, bottom: 4),
              child: Text(
                query.isEmpty ? 'Popular areas' : 'Matching areas',
                style: const TextStyle(
                  color: TeyzaDesign.ink,
                  fontWeight: FontWeight.bold,
                  fontSize: 18,
                ),
              ),
            ),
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
