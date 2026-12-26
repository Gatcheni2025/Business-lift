/// Public, token-free Shop navigation. A link never authorizes a purchase;
/// the exact domestic offer is resolved against the current catalogue in-app.
class ShopDeepLink {
  final String? productId;
  const ShopDeepLink(this.productId);

  static ShopDeepLink? parse(String route) {
    if (route.length > 512) return null;
    final uri = Uri.tryParse(route);
    if (uri == null || uri.hasFragment || uri.path != '/shop') return null;
    // Flutter platform routes may carry the original custom URI or just its
    // relative path and query. No other authority, scheme or path is accepted.
    final ownedScheme =
        uri.scheme == 'teyza' ||
        (const bool.fromEnvironment('TEYZA_FULL_SANDBOX') &&
            uri.scheme == 'teyza-test');
    final owned =
        ownedScheme &&
        uri.host == 'open' &&
        !uri.hasPort &&
        uri.userInfo.isEmpty;
    final relative = !uri.hasScheme && !uri.hasAuthority;
    if (!owned && !relative) return null;
    try {
      final values = uri.queryParametersAll;
      if (values.keys.any((key) => key != 'product')) return null;
      final ids = values['product'];
      final id = ids?.length == 1 ? ids!.single : null;
      // A missing, invalid or ambiguous ID still opens Shop, not an item.
      return ShopDeepLink(
        id != null && RegExp(r'^[a-f0-9]{64}$').hasMatch(id) ? id : null,
      );
    } on FormatException {
      return null;
    }
  }
}
