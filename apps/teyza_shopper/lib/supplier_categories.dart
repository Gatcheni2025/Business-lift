// Supplier paths are more reliable than titles, which often name compatible
// products. Keep merchandising tags out of the customer-facing filters.
typedef ProductCategory = ({String aisle, String section});

final _tags = RegExp(
  r'^(on promotion|just arrived|unboxed|best products|clearance|specials|sale|new arrivals|uncategorized|accessories)$',
  caseSensitive: false,
);
final _separator = RegExp(r'\s*[/|>›»]\s*');
final _punctuation = RegExp(r'[^a-z0-9]+');

Map<RegExp, String> _rules(Map<String, String> patterns) => {
  for (final rule in patterns.entries)
    RegExp(r'\b(?:' + rule.value + r')\b'): rule.key,
};

final _departments = _rules({
  'Pets': r'pets?|dogs?|cats?|aquariums?',
  'Auto': r'auto|automotive|motorcycles?|cars?|vehicles?',
  'Kids': r'toys?|kids?|children|babies|baby|montessori',
  'Jewellery': r'jewelry|jewellery|watches|watch|bracelets?|necklaces?|earrings?',
  'Bags': r'bags?|handbags?|backpacks?|luggage|wallets?',
  'Sports': r'sports?|fitness|fishing|camping|yoga|outdoors?',
  'Hardware': r'home improvement|hardware|tools?|toolkits?|screwdrivers?|wrenches|wrench',
  'Beauty': r'health|beauty|hair|wigs?|cosmetics?|makeup|skincare|grooming',
  'Fashion': r'clothing|fashion|apparel|footwear|shoes?|blouses?|dresses|dress|shirts?',
  'Crafts': r'arts and crafts|crafts?|cross stitch|sewing',
  'Tech': r'computers?|phones?|electronics?|audio|tech|networking|routers?|headphones?|earphones?|chargers?|usb|laptops?|keyboards?|bluetooth|power banks?|monitors?',
  'Stationery': r'books?|stationery|office supplies|whiteboards?|notebooks?|pen sets?',
  'Home': r'home|furniture|decor|lighting|kitchen|storage|appliances?|bedding|carpets?',
  'Garden': r'garden|gardening|agriculture|planters?',
});

final _sections = {
  'Tech': _rules({
    'Routers & Wi-Fi': r'wi fi|wifi|routers?|mesh|range extenders?|access points?',
    'Network switches': r'network switches|ethernet switches|network switch',
    'Networking': r'networking|network|ethernet|rj45|poe|fibre|fiber|patch cords?|switches',
    'Smart home': r'smart home|smart sensors?|controllers sensors|robot vacuums?|smart appliances?|wireless doorbells?',
    'Gaming': r'gaming|gamepads?|joysticks?|consoles?|game controllers?|playseats?',
    'Cables & adapters': r'cables?|adapt[eo]rs?|converters?|connectors?|hubs?|docking stations?|splitters?',
    'Power & charging': r'power banks?|chargers?|charging|batteries|battery|ups|inverters?|surge protectors?',
    'Audio': r'audio|headsets?|speakers?|headphones?|earphones?|in ears?|earbuds?|microphones?|soundbars?|megaphones?',
    'Storage': r'flash drives?|memory cards?|storage|hard drives?|ssd|ssds|hdd|enclosures?|solid state drives?',
    'Printing': r'printers?|printing|filaments?|inks?|toners?|cartridges?|scanners?',
    'Computer accessories': r'keyboards?|mice|mouse|mousepads?|stands|webcams?|peripherals?|computer accessories',
    'Computer parts': r'memory|ram|chassis|coolers?|fans?|graphics cards?|motherboards?|processors?|cpu|power supplies|pcie',
    'Screens & projection': r'monitors?|screens?|projectors?|projection|televisions?|laser pointers?|display cases?',
    'Phones & tablets': r'phones?|smartphones?|mobile|tablets?|iphone|ipad',
    'Cameras & security': r'cameras?|cctv|surveillance|security',
    'Computers': r'laptops?|notebooks?|desktops?|mini pcs?|barebone systems?',
  }),
  'Stationery': _rules({
    'Whiteboards': r'whiteboards?',
    'Classroom supplies': r'educational boards?|chalkboards?|writing slates?|abacus',
    'Boards & displays': r'boards?|display cases?|flipcharts?|sheeting|poster frames?',
    'Signs': r'signs?|signage',
    'Office equipment': r'shredders?|laminators?|laminating|binding machines?|binders?|trimmers?|cutters?|staplers?|label printers?|trolleys|lamps?',
    'Pens & paper': r'pens?|pencils?|markers?|paper|notebooks?|planners?|erasers?|rulers?',
  }),
  'Home': _rules({
    'Kitchen': r'kitchen|cookware|utensils?|kettles?|toasters?',
    'Storage': r'storage|organi[sz]ers?|shelves|racks?',
    'Décor': r'decorative|decor|tiles?|wall art|mirrors?',
    'Lighting': r'lights?|lighting|lamps?',
  }),
  'Beauty': _rules({
    'Hair care & wigs': r'hair|wigs?|extensions?|weaves?',
    'Grooming': r'grooming|shavers?|trimmers?',
    'Makeup': r'makeup|cosmetics?',
  }),
};

String? _match(Map<RegExp, String> rules, String value) {
  for (final rule in rules.entries) {
    if (rule.key.hasMatch(value)) return rule.value;
  }
  return null;
}

ProductCategory productCategory(String path, String title) {
  String words(String s) => s.toLowerCase().replaceAll(_punctuation, ' ').trim();
  final parts = path.split(_separator);
  final root = words(parts.first);
  final leaves = parts.skip(1).expand((s) => s.split(','))
      .map((s) => s.trim()).where((s) => s.isNotEmpty && !_tags.hasMatch(s))
      .map(words).toList();
  String? aisle;
  if (root.startsWith('home') && leaves.isNotEmpty) {
    final child = _match(_departments, leaves.first);
    if (child == 'Garden' || child == 'Crafts') aisle = child;
  }
  if (root == 'bags shoes' && leaves.isNotEmpty &&
      _match(_departments, leaves.first) == 'Fashion') {
    aisle = 'Fashion';
  }
  aisle ??= _match(_departments, root);
  for (final leaf in leaves) {
    aisle ??= _match(_departments, leaf);
  }
  final group = aisle ?? _match(_departments, words(title)) ?? 'More';
  final rules = _sections[group];
  if (rules == null) return (aisle: group, section: '');
  final section = _match(rules, leaves.join(' ')) ??
      _match(rules, words(title)) ?? 'Other';
  if (section == 'Other' && group == 'Home' && parts.length > 1 &&
      words(parts.last).startsWith('accessories')) {
    return (aisle: group, section: 'Home accessories');
  }
  return (aisle: group, section: section);
}
