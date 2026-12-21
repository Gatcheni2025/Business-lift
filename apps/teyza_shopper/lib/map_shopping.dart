import 'live_market_policy.dart';
import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import 'shopper_auth.dart';
import 'shopper_home.dart' show Shop;
import 'local_benefits_api.dart';
import 'local_commerce.dart';
import 'nearby_marketplace.dart' show nearbyDistanceKm, validNearbyPoint;

/// A displayed price can never authorize an order. The shop and SKU are
/// checked against the orderable catalogue again before touching the basket.
class MapOffer {
  final String shopId, shopName, productId, productName, category;
  final LatLng point;
  final int cents;
  final int? deliveryCents;
  final bool pickup, confirmed;
  const MapOffer({
    required this.shopId,
    required this.shopName,
    required this.productId,
    required this.productName,
    required this.category,
    required this.point,
    required this.cents,
    this.pickup = false,
    this.deliveryCents,
    this.confirmed = true,
  });

  String get key => '$shopId/$productId';
  String get group =>
      normaliseItem(productName) + '|' + normaliseItem(category);
}

String normaliseItem(String value) => value
    .toLowerCase()
    .trim()
    .replaceAllMapped(
      RegExp(r'(\d)\s+(kg|ml|g|l|mg|pack)\b'),
      (m) => m[1]! + m[2]!,
    )
    .replaceAll(RegExp(r'\s+'), ' ');

List<MapOffer> findMapOffers(
  Iterable<MapOffer> source,
  LatLng centre,
  String text, {
  bool deliveryOnly = false,
  bool nearest = false,
}) {
  final words = normaliseItem(text).split(' ');
  final size = RegExp(r'^\d+(?:[.,]\d+)?(?:kg|ml|g|l|mg|pack)$');
  final units = words
      .where(size.hasMatch)
      .map((w) => RegExp(r'(?:^|[^0-9a-z.,])' + RegExp.escape(w) + r'\b'))
      .toList();
  final rows = source.where((e) {
    if (deliveryOnly && e.deliveryCents == null) return false;
    final target = normaliseItem(e.productName + ' ' + e.category);
    return words.every(target.contains) &&
        units.every((size) => size.hasMatch(target));
  }).toList();
  rows.sort((a, b) {
    final price = a.cents.compareTo(b.cents);
    final distance = nearbyDistanceKm(
      centre,
      a.point,
    ).compareTo(nearbyDistanceKm(centre, b.point));
    if (nearest && distance != 0) return distance;
    if (price != 0) return price;
    return distance != 0 ? distance : a.key.compareTo(b.key);
  });
  return rows;
}

class MapShopping {
  final ShopperSession session;
  final Future<List<Shop>> Function(LatLng, int) catalogue;
  final Future<bool> Function() signIn;
  final Future<String?> Function(MapOffer, bool preferDelivery, bool Function() stillCurrent) buy;
  final void Function(String, String, LatLng) openShop;
  final Future<void> Function(String, String) chat;
  final VoidCallback share, seller;
  final LocalRequest? request;
  const MapShopping({
    required this.session,
    required this.catalogue,
    required this.buy,
    required this.signIn,
    required this.openShop,
    required this.chat,
    required this.share,
    required this.seller,
    this.request,
  });
  bool get signedIn =>
      session.userId != null &&
      session.idToken != null &&
      !session.anonymousShopper;

  Future<List<MapOffer>> prices(LatLng point, int km) async {
    if (km <= 20) {
      final live = localSaleableProducts(await catalogue(point, km), point, km);
      return [
        for (final e in live)
          MapOffer(
            shopId: e.shop.id,
            shopName: e.shop.name,
            productId: e.product.id,
            productName: e.product.name,
            category: e.product.category,
            point: LatLng(e.shop.latitude!, e.shop.longitude!),
            cents: e.product.priceCents,
            pickup: e.shop.pickup,
            deliveryCents: e.shop.delivery ? e.shop.deliveryFeeCents : null,
          ),
      ];
    }
    // Wide-area discovery uses the authenticated Local feed. It does not
    // guarantee fulfilment. Only the commerce service can confirm delivery.
    final uid = session.userId;
    if (!signedIn) throw StateError('Sign in for a wider search.');
    final result = shopperNearby(await (request ?? LocalApi(session).call)('near', {
      'lat': point.latitude,
      'lon': point.longitude,
      'km': km,
      'search': '',
    }));
    if (!signedIn || uid != session.userId) throw StateError('Account changed');
    final shops = <String, LocalRow>{};
    for (final s in (result['shops'] as List).whereType<LocalRow>()) {
      if (s['selling'] == true &&
          s['id'] is String &&
          (s['id'] as String).trim().isNotEmpty &&
          s['lat'] is num &&
          s['lon'] is num &&
          s['name'] is String &&
          (s['name'] as String).trim().isNotEmpty)
        shops[s['id']] = s;
    }
    final offers = <MapOffer>[];
    for (final p in (result['products'] as List).whereType<LocalRow>()) {
      final s = shops[p['shop']];
      if (s == null ||
          p['available'] != true ||
          p['price'] is! int ||
          p['price'] < 1 ||
          p['id'] is! String ||
          (p['id'] as String).trim().isEmpty ||
          p['name'] is! String ||
          (p['name'] as String).trim().isEmpty)
        continue;
      final lat = (s['lat'] as num).toDouble(),
          lon = (s['lon'] as num).toDouble();
      if (!validNearbyPoint(lat, lon)) continue;
      final position = LatLng(lat, lon);
      if (nearbyDistanceKm(point, position) > km) continue;
      offers.add(
        MapOffer(
          shopId: s['id'],
          shopName: s['name'],
          productId: p['id'],
          productName: p['name'],
          category: p['category'] is String ? p['category'] : '',
          point: position,
          cents: p['price'],
          pickup: s['pickup'] == true,
          confirmed: false,
        ),
      );
    }
    return offers;
  }
}
