import 'local_benefits_api.dart';

/// Score only the authorised rows already returned by Teyza Local.
/// A product suggestion is not a supplier quote or a stock reservation.
Set<String> supplyTerms(String text) {
  final normal = text.toLowerCase()
      .replaceAllMapped(RegExp(r'(\d)\s*[x×]\s*(\d)'), (m) => '${m[1]}pack ${m[2]}')
      .replaceAllMapped(
          RegExp(r'(\d+(?:[.,]\d+)?)\s*(kg|kilograms?|grams?|g|ml|millilitres?|litres?|l)\b'),
          (m) {
            final unit = m[2]!;
            final scale = unit.startsWith('k') || unit.startsWith('l') ? 1000 : 1;
            final n = double.tryParse(m[1]!.replaceAll(',', '.'));
            if (n == null || !n.isFinite || n > 1000000) return m[0]!;
            final suffix = unit.startsWith('m') || unit.startsWith('l') ? 'ml' : 'g';
            return ' ${(n * scale * 1000).round()}$suffix ';
          });
  return RegExp(r'[a-z0-9]+').allMatches(normal).map((m) => m[0]!)
      .where((w) => !const {'a','the','and','for','of','in','bulk','please','need','supply','supplies'}.contains(w))
      .map((w) => w.length > 3 && w.endsWith('s') && !w.endsWith('ss')
          ? w.substring(0, w.length - 1) : w)
      .toSet();
}

bool matchesSupply(String request, String listing) {
  final want = supplyTerms(request);
  if (!want.any((w) => RegExp(r'^[a-z]').hasMatch(w))) return false;
  final have = supplyTerms(listing);
  if (!have.containsAll(want)) return false;
  // A multipack is a different buying unit.
  final packs = RegExp(r'^\d+pack$');
  return !have.any((term) => packs.hasMatch(term) && !want.contains(term));
}

class SupplySuggestion {
  final LocalRow shop;
  final LocalRow? product;
  const SupplySuggestion(this.shop, this.product);
}

/// One result per opted-in business. Prices are never inferred from a profile.
List<SupplySuggestion> nearbySuppliers({
  required String owner, required List<LocalRow> shops, required List<LocalRow> products,
  required String query, required int km, int? targetCents,
}) {
  final byShop = <String,LocalRow>{};
  final term = query.trim();
  if (term.isNotEmpty) {
    for (final p in products) {
      final id = p['shop'], price = p['price'];
      if (id is! String || price is! int || price < 1 || p['available'] != true ||
          !matchesSupply(term, p['name']?.toString() ?? '')) continue;
      if (!byShop.containsKey(id) || price < (byShop[id]!['price'] as int)) byShop[id] = p;
    }
  }
  final found = <String,SupplySuggestion>{};
  for (final s in shops) {
    final id = s['id'], distance = s['km'];
    if (s['wholesale'] != true || id is! String || id.isEmpty || id == owner ||
        distance is! num || !distance.isFinite || distance < 0 || distance > km) continue;
    final p = byShop[id];
    if (term.isNotEmpty && p == null &&
        !matchesSupply(term, [s['name'],s['tagline'],s['about']].whereType<String>().join(' '))) continue;
    found[id] = SupplySuggestion(s,p);
  }
  return found.values.toList()..sort((a,b) {
    if ((a.product == null) != (b.product == null)) return a.product == null ? 1 : -1;
    if (targetCents!=null && a.product!=null && b.product!=null) {
      final price=(a.product!['price'] as int).compareTo(b.product!['price'] as int);
      if(price!=0)return price;
    }
    return (a.shop['km'] as num).compareTo(b.shop['km'] as num);
  });
}

LocalRow? matchingStock(LocalRow request, List<LocalRow> stock) {
  final qty = request['qty'];
  if (qty is! int || qty < 1) return null;
  return stock.where((p) => p['stock'] is int && (p['stock'] as int) >= qty &&
      matchesSupply(request['title']?.toString() ?? '', p['name']?.toString() ?? '')).firstOrNull;
}

int? supplyTotal(int qty, int? price, int? delivery) {
  if (qty < 1 || qty > 1000000 || price == null || price < 1 || delivery == null || delivery < 0) return null;
  final total = qty * price + delivery;
  return total <= 5000000 ? total : null;
}

String supplyPriceLabel(int cost,int price) => price<cost
    ? 'Indicative saving ${localMoney(cost-price)} per unit before delivery'
    : price==cost?'Matches current cost before delivery':'Listed price is ${localMoney(price-cost)} above current cost; request a bulk quote';
