// Presentation policy only. Never grants access to chat, orders or settlement.
String _words(Object? value) => (value ?? '').toString().toLowerCase()
    .replaceAll(RegExp(r'[^a-z0-9]+'), ' ').trim();

bool marketFixture(Object? name, [Object? description]) {
  final key = _words(name);
  return const {'meva essentials', 'teyza test', 'test business',
    'demo store', 'dummy store', 'test shop'}.contains(key) ||
    RegExp(r'^teyza ?test ?\d*$').hasMatch(key) ||
    RegExp(r'^this is a (test|demo|dummy) business\b').hasMatch(_words(description));
}

bool hiddenMarketRow(Map row) =>
    const ['isDemo', 'isDemoShowcase', 'isTest', 'testMode', 'isSample', 'isDummy']
        .any((key) => row[key] == true) ||
    marketFixture(row['name'], row['aboutBusiness'] ?? row['description'] ?? row['about']);

final _grocery = RegExp(
    r'\b(spaza|tuck ?shop|grocer(y|ies)|supermarket|convenience store|'
    r'food|takeaways?|bakery|butchery|dairy|eggs|pantry|meat|drinks|'
    r'beverages|snacks|staples|tea coffee|fruit veg|fresh produce|'
    r'fruit and vegetables|restaurant|fast food|frozen foods)\b');

bool grocerySource(Object? value) => _grocery.hasMatch(_words(value));

bool retailProduct(Object? category, Object? name) {
  final key = _words(category);
  final item = _words(name);
  if (item.isEmpty || marketFixture(item) ||
      RegExp(r'^(test|sample|demo|dummy) (item|product) ?\d*$').hasMatch(item)) {
    return false;
  }
  if (const {'fresh','veg fruit','fruit vegetables','foodstuffs','confectionery','fruit','vegetables','butchery','soft drinks','bread','produce','frozen'}.contains(key)) return false;
  if (key != 'pet food' && grocerySource(key)) return false;
  return !RegExp(r'^(bread|white bread|brown bread|milk|eggs|rice|sugar|maize meal|cooking oil|flour|orange juice|bananas?)( \d.*)?$').hasMatch(item);
}

// Keep the authenticated Local tools consistent with the public catalogue.
// Preserve private order history and seller inventory outside this nearby feed.
Map<String, dynamic> shopperNearby(Map<String, dynamic> raw) {
  final result = Map<String, dynamic>.of(raw);
  final hidden = <Object?>{}, grocery = <Object?>{};
  for (final key in ['shops','products','slots','feed','cards','reviews']) {
    final rows = raw[key];
    if (rows is! List) continue;
    result[key] = rows.whereType<Map<String, dynamic>>().where((row) {
      if (key == 'shops') {
        if (hiddenMarketRow(row)) {
          hidden.add(row['id']);
          return false;
        }
        if (['shopCategory','businessType','category','kind','name']
            .any((field) => grocerySource(row[field]))) grocery.add(row['id']);
        return true;
      }
      if (hidden.contains(row['shop']) || hiddenMarketRow(row)) return false;
      if (key == 'products') {
        return !grocery.contains(row['shop']) &&
            retailProduct(row['category'],row['name']);
      }
      if (key == 'feed' && (grocery.contains(row['shop']) ||
          (row['price'] != null && !retailProduct(row['category'], row['title'])))) {
        return false;
      }
      return true;
    }).toList();
  }
  // Retain the real shop's contact details without a misleading purchase CTA.
  if (grocery.isNotEmpty) {
    result['shops'] = [
      for (final shop in result['shops'] as List<Map<String, dynamic>>)
        if (grocery.contains(shop['id'])) {...shop, 'selling': false} else shop,
    ];
  }
  return result;
}
