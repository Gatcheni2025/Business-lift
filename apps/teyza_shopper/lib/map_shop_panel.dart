part of 'nearby_marketplace.dart';

const _actions = [
  ('Today', 'Deals', Icons.local_offer_outlined),
  ('Find it for me', 'Get quotes', Icons.forum_outlined),
  ('Bookings', 'Bookings', Icons.calendar_month_outlined),
  ('Alerts', 'Stock alerts', Icons.notifications_active_outlined),
  ('Rewards', 'Loyalty', Icons.loyalty_outlined),
  ('Receipts', 'Receipts', Icons.receipt_long_outlined),
  ('Businesses', 'Follow shops', Icons.storefront_outlined),
  ('sell', 'My business', Icons.add_business_outlined),
];

class _MapPanelState {
  final input = TextEditingController();
  final focus = FocusNode();
  final scroll = ScrollController();
  String mode = '';
  String? uid, problem, group, chosen;
  int version = 0;
  bool loading = false, nearest = false, delivery = false, buying = false;
  List<MapOffer> offers = [];
  List<LocalRow> places = [];
  void invalidate() {
    version++;
    offers = [];
    places = [];
    chosen = null;
    problem = null;
    loading = false;
    buying = false;
  }

  void reset() {
    invalidate();
    mode = '';
    group = null;
    delivery = false;
    nearest = false;
    uid = null;
  }

  void dispose() {
    version++;
    input.dispose();
    focus.dispose();
    scroll.dispose();
  }
}

extension _MapPanel on _TeyzaNearbyMarketplaceState {
  void _startShopping(String action) async {
    final api = widget.shopping;
    if (api == null || _shop.buying) return;
    if (action == 'sell') {
      api.seller();
      return;
    }
    if (action.isEmpty || action == _shop.mode && action != 'Prices') {
      _closeShopping();
      return;
    }
    if (!widget.locationConfirmed) {
      widget.onChooseLocation();
      return;
    }
    FocusScope.of(context).unfocus();
    if (action != 'Prices' && !api.signedIn) {
      if (!await api.signIn() || !mounted || !api.signedIn) return;
    }
    _edit(() {
      _resetPremiumSheet();
      _tab = 0;
      _shop.reset();
      _shop.mode = action;
      if (action == 'Prices') {
        _shop.input.text = _query.trim();
        _shop.input.selection = TextSelection.collapsed(
          offset: _shop.input.text.length,
        );
      }
      _selected = null;
      _mapMoved = false;
      _closeUserView = false;
    });
    _resetCarousel();
    _reloadShopping();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_shopping) return;
      _fitRadius();
      if (_pricing &&
          _shop.input.text.isEmpty &&
          (_radius <= 20 || api.signedIn))
        _shop.focus.requestFocus();
    });
  }

  void _closeShopping() {
    _shop.focus.unfocus();
    _edit(() {
      _resetPremiumSheet();
      _shop.reset();
      _selected = null;
      _nativeFocus = null;
      _closeUserView =
          !widget.browsingArea &&
          _center == widget.origin &&
          _radius == nearbyDefaultRadius;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !_shopping) _fitRadius();
    });
  }

  void _reloadShopping() {
    _edit(() {
      _shop.invalidate();
      _selected = null;
      _nativeFocus = null;
      _shop.group = null;
      if (_radius > 20) _shop.delivery = false;
      _shop.uid = widget.shopping!.signedIn
          ? widget.shopping!.session.userId
          : null;
    });
    if (_pricing) unawaited(_loadPrices());
  }

  Future<void> _loadPrices() async {
    final api = widget.shopping!, epoch = _shop.version;
    if (_radius > 20 && !api.signedIn) return;
    _edit(() => _shop.loading = true);
    try {
      final result = await api
          .prices(_center, _radius)
          .timeout(const Duration(seconds: 35));
      if (!mounted || epoch != _shop.version) return;
      _edit(() {
        _shop.offers = result;
        _shop.loading = false;
      });
    } catch (_) {
      if (!mounted || epoch != _shop.version) return;
      _edit(() {
        _shop.problem =
            'Could not load prices. Check your connection and try again.';
        _shop.loading = false;
      });
    }
  }

  List<MapOffer> get _matches => findMapOffers(
    _shop.offers,
    _center,
    _shop.input.text,
    nearest: _shop.nearest,
    deliveryOnly: _shop.delivery,
  );
  List<MapOffer> _groupRows(List<MapOffer> matches) => _shop.group == null
      ? matches
      : matches.where((e) => e.group == _shop.group).toList();

  List<NearbyMapBusiness> _shoppingPins() {
    final pins = <String, NearbyMapBusiness>{};
    void add(String id, String label, LatLng point, {String? price}) {
      pins[id] = NearbyMapBusiness(
        id: id,
        name: label,
        price: price,
        category: 'retail',
        description: label,
        point: point,
        verified: true,
        onProfile: () {},
        onDirections: () {},
      );
    }

    if (_pricing) {
      for (final e in _groupRows(_matches)) {
        if (!pins.containsKey(e.shopId) || e.key == _shop.chosen) {
          add(
            e.shopId,
            localMoney(e.cents) + ' · ' + e.shopName,
            e.point,
            price: localMoney(e.cents),
          );
        }
      }
    } else {
      for (final s in _shop.places) {
        if (s['lat'] is! num ||
            s['lon'] is! num ||
            s['id'] is! String ||
            s['name'] is! String)
          continue;
        final lat = (s['lat'] as num).toDouble(),
            lon = (s['lon'] as num).toDouble();
        if (validNearbyPoint(lat, lon))
          add(s['id'], s['name'], LatLng(lat, lon));
      }
    }
    return pins.values.toList();
  }

  Marker _priceMarker(NearbyMapBusiness item, {LatLng? at}) {
    final point = at ?? item.point;
    final west = point.longitude < _center.longitude;
    return Marker(
      point: point,
      width: 144,
      height: 76,
      child: Stack(
        alignment: Alignment.center,
        children: [
          Positioned(
            left: west ? 2 : 70,
            top: 0,
            width: 72,
            height: 44,
            child: Semantics(
              button: true,
              label: item.name,
              child: GestureDetector(
                key: ValueKey('nearby-marker-' + item.id),
                behavior: HitTestBehavior.opaque,
                onTap: () => _select(item),
                child: Align(
                  alignment: Alignment.topCenter,
                  child: Container(
                    height: 30,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 7,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: TeyzaDesign.forest,
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: Colors.white, width: 2),
                      boxShadow: const [
                        BoxShadow(color: Color(0x20000000), blurRadius: 5),
                      ],
                    ),
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        item.price!,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 14,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          GestureDetector(
            onTap: () => _select(item),
            child: Container(
              width: 14,
              height: 14,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: TeyzaDesign.forest,
                border: Border.all(color: Colors.white, width: 2),
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _focusShop(NearbyMapBusiness pin, {String? offer}) {
    FocusScope.of(context).unfocus();
    if (_pricing) {
      final match = _groupRows(_matches)
          .where((e) => e.shopId == pin.id && (offer == null || offer == e.key))
          .firstOrNull;
      if (match == null) return;
      _shop.chosen = match.key;
      if (_shop.scroll.hasClients) _shop.scroll.jumpTo(0);
    }
    _edit(() {
      _selected = pin.id;
      _nativeFocus = pin.point;
      _closeUserView = false;
      _mapMoved = false;
      _cameraRevision++;
    });
    if (!widget.nativeMap) _focusFallback(pin.point);
  }

  void _selectShop(String id, {String? offer}) {
    final pin = _shoppingPins().where((e) => e.id == id).firstOrNull;
    if (pin != null) _focusShop(pin, offer: offer);
  }

  void _filterPrices(VoidCallback change) {
    _edit(() {
      change();
      _selected = null;
      _shop.chosen = null;
    });
    if (_shop.scroll.hasClients) _shop.scroll.jumpTo(0);
    if (_nativeFocus != null) _fitRadius();
  }

  List<Widget> _shoppingActions() => [
    for (final item in _actions)
      Padding(
        padding: const EdgeInsets.only(right: 6),
        child: ChoiceChip(
          key: ValueKey('map-action-' + item.$1),
          selected: item.$1 == _shop.mode,
          backgroundColor: Colors.white,
          selectedColor: TeyzaDesign.forest,
          side: BorderSide(color: item.$1 == _shop.mode ? TeyzaDesign.forest : TeyzaDesign.border),
          showCheckmark: false,
          shape: const StadiumBorder(),
          avatar: Icon(
            item.$3,
            size: 17,
            color: _shop.mode == item.$1 ? Colors.white : TeyzaDesign.forest,
          ),
          label: Text(
            item.$2,
            style: TextStyle(
              fontFamily: 'PT Sans',
              fontWeight: FontWeight.bold,
              color: _shop.mode == item.$1 ? Colors.white : TeyzaDesign.forest,
              fontSize: 13,
            ),
          ),
          onSelected: (_) => _startShopping(item.$1),
        ),
      ),
  ];

  Widget _priceSearch() => TextField(
    key: const ValueKey('price-product-search'),
    controller: _shop.input,
    focusNode: _shop.focus,
    textInputAction: TextInputAction.search,
    onChanged: (_) => _filterPrices(() => _shop.group = null),
    onSubmitted: (_) {
      _shop.focus.unfocus();
      _fitRadius();
    },
    decoration: InputDecoration(
      hintText: 'Product, e.g. headphones',
      prefixIcon: const Icon(Icons.search, color: TeyzaDesign.forest),
      isDense: true,
      filled: false,
      border: InputBorder.none,
      contentPadding: const EdgeInsets.symmetric(vertical: 12),
      suffixIcon: _shop.input.text.isEmpty
          ? null
          : IconButton(
              tooltip: 'Clear product',
              icon: const Icon(Icons.close, size: 19),
              onPressed: () {
                _shop.input.clear();
                _filterPrices(() => _shop.group = null);
                _shop.focus.requestFocus();
              },
            ),
    ),
  );

  Future<void> _buyOffer(MapOffer e) async {
    if (_shop.buying) return;
    _shop.focus.unfocus();
    final epoch = _shop.version;
    _edit(() => _shop.buying = true);
    try {
      final message = await widget.shopping!.buy(
        e,
        _shop.delivery,
        () =>
            mounted &&
            epoch == _shop.version &&
            ModalRoute.of(context)?.isCurrent == true &&
            _groupRows(_matches).any((row) => row.key == e.key),
      );
      if (!mounted || epoch != _shop.version) return;
      if (message != null) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(message)));
        _reloadShopping();
      }
    } catch (_) {
      if (mounted && epoch == _shop.version)
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Could not confirm stock. Please try again.'),
          ),
        );
    } finally {
      if (mounted && epoch == _shop.version) _edit(() => _shop.buying = false);
    }
  }

  Widget _shopPanel() {
    final api = widget.shopping!, epoch = _shop.version;
    return Material(
      key: const ValueKey('map-shopping-panel'),
      color: TeyzaDesign.ivory,
      elevation: 4,
      shadowColor: TeyzaDesign.forest.withValues(alpha: .12),
      borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          _premiumHandle(),
          SizedBox(
            height: 48,
            child: Row(
              children: [
                const SizedBox(width: 15),
                Expanded(
                  child: Text(
                    _pricing
                        ? 'Price check'
                        : _actions.firstWhere((a) => a.$1 == _shop.mode).$2,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.bold,
                      color: TeyzaDesign.ink,
                    ),
                  ),
                ),
                Text(
                  '$_radius km',
                  style: const TextStyle(
                    color: TeyzaDesign.muted,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                IconButton(
                  tooltip: 'Refresh',
                  icon: const Icon(Icons.refresh, size: 21),
                  onPressed: _shop.buying ? null : _reloadShopping,
                ),
                IconButton(
                  key: const ValueKey('close-map-panel'),
                  tooltip: 'Back to shops',
                  onPressed: _closeShopping,
                  icon: const Icon(Icons.close),
                ),
              ],
            ),
          ),
          Expanded(
            child: _pricing
                ? _pricePanel()
                : LocalBenefits(
                    key: ValueKey(epoch),
                    session: api.session,
                    centre: _center,
                    km: _radius,
                    area: _center == widget.origin
                        ? widget.locationLabel
                        : 'this map area',
                    initialTab: _shop.mode,
                    request: api.request,
                    chat: api.chat,
                    buy: api.openShop,
                    onPickAction: _startShopping,
                    onShowShop: (id) => _selectShop(id),
                    selectedShop: _selected,
                    onClearShop: () {
                      _edit(() => _selected = null);
                      _fitRadius();
                    },
                    onPlaces: (places) {
                      if (!mounted || _shop.version != epoch) return;
                      _edit(() {
                        _shop.places = places;
                        if (!places.any((s) => s['id'] == _selected))
                          _selected = null;
                      });
                    },
                  ),
          ),
        ],
      ),
    );
  }

  Widget _pricePanel() {
    if (_radius > 20 && !widget.shopping!.signedIn)
      return Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(18),
          child: Column(
            children: [
              Text(
                'Sign in to compare prices up to $_radius km away. You can search up to 20 km as a guest.',
                textAlign: TextAlign.center,
              ),
              FilledButton(
                onPressed: () async {
                  if (await widget.shopping!.signIn() && mounted && _pricing)
                    _reloadShopping();
                },
                child: const Text('Sign in'),
              ),
              TextButton(
                onPressed: () => _changeRadius(20),
                child: const Text('Search within 20 km'),
              ),
            ],
          ),
        ),
      );
    if (_shop.loading) return const Center(child: CircularProgressIndicator());
    if (_shop.problem != null)
      return Center(
        child: SingleChildScrollView(
          child: Column(
            children: [
              Text(_shop.problem!, textAlign: TextAlign.center),
              TextButton(
                onPressed: _reloadShopping,
                child: const Text('Try again'),
              ),
            ],
          ),
        ),
      );
    final matches = _matches;
    final offers = _groupRows(matches);
    final selected = offers.indexWhere((e) => e.key == _shop.chosen);
    if (selected > 0) offers.insert(0, offers.removeAt(selected));
    final groups = <String, String>{
      for (final e in matches) e.group: e.productName,
    };
    final next = nextNearbyRadius(_radius);
    final same =
        offers.length > 1 && offers.every((e) => e.group == offers.first.group);
    final minPrice = same ? offers.map((e) => e.cents).reduce(math.min) : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          height: 44,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            children: [
              _sortChip(
                _shop.nearest ? 'Nearest' : 'Lowest price',
                true,
                () => _filterPrices(() => _shop.nearest = !_shop.nearest),
                icon: Icons.swap_vert_rounded,
              ),
              if (_radius <= 20)
                _sortChip(
                  'Delivery',
                  _shop.delivery,
                  () => _filterPrices(() {
                    _shop.delivery = !_shop.delivery;
                    _shop.group = null;
                  }),
                  icon: Icons.local_shipping_outlined,
                ),
              if (groups.length > 1 || _shop.group != null)
                for (final g in groups.entries)
                  _sortChip(
                    g.value,
                    _shop.group == g.key,
                    () => _filterPrices(
                      () => _shop.group = _shop.group == g.key ? null : g.key,
                    ),
                  ),
            ],
          ),
        ),
        if (_shop.buying) const LinearProgressIndicator(minHeight: 2),
        Expanded(
          child: offers.isEmpty
              ? ListView(
                  padding: const EdgeInsets.symmetric(
                    vertical: 8,
                    horizontal: 15,
                  ),
                  children: [
                    Text(
                      _shop.delivery
                          ? 'No matching items with delivery.'
                          : 'No matching in-stock products in this area.',
                      style: const TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 16,
                      ),
                    ),
                    Wrap(
                      spacing: 8,
                      children: [
                        if (_shop.delivery)
                          TextButton(
                            onPressed: () =>
                                _filterPrices(() => _shop.delivery = false),
                            child: const Text('Show collection too'),
                          ),
                        if (next != null)
                          TextButton(
                            onPressed: () => _changeRadius(next),
                            child: Text('Try $next km'),
                          ),
                        TextButton(
                          onPressed: () => _startShopping('Find it for me'),
                          child: const Text('Ask for quotes'),
                        ),
                        TextButton(
                          onPressed: () => _startShopping('Alerts'),
                          child: const Text('Stock alerts'),
                        ),
                      ],
                    ),
                  ],
                )
              : ListView.builder(
                  controller: _shop.scroll,
                  padding: const EdgeInsets.fromLTRB(12, 3, 12, 14),
                  keyboardDismissBehavior:
                      ScrollViewKeyboardDismissBehavior.onDrag,
                  itemCount: offers.length + 1,
                  itemBuilder: (context, i) {
                    if (i == 0)
                      return Padding(
                        padding: const EdgeInsets.fromLTRB(2, 4, 0, 6),
                        child: Text(
                          _radius > 20
                              ? 'Check stock and delivery with each seller.'
                              : same
                              ? 'Item prices exclude delivery. Check your address at checkout.'
                              : 'Check the pack size. Item prices exclude delivery.',
                          style: const TextStyle(
                            color: TeyzaDesign.muted,
                            fontSize: 12,
                          ),
                        ),
                      );
                    final e = offers[i - 1];
                    return _offerRow(e, minPrice == e.cents);
                  },
                ),
        ),
      ],
    );
  }

  Widget _sortChip(
    String label,
    bool on,
    VoidCallback press, {
    IconData? icon,
  }) => Padding(
    padding: const EdgeInsets.only(right: 7),
    child: ChoiceChip(
      key: ValueKey('price-filter-' + label),
      avatar: icon == null
          ? null
          : Icon(icon, size: 17, color: on ? Colors.white : TeyzaDesign.forest),
      selected: on,
      showCheckmark: false,
      side: BorderSide.none,
      selectedColor: TeyzaDesign.forest,
      backgroundColor: const Color(0xffeaf4f0),
      label: Text(
        label,
        style: TextStyle(
          fontFamily: 'PT Sans',
          color: on ? Colors.white : TeyzaDesign.forest,
          fontWeight: FontWeight.bold,
          fontSize: 13,
        ),
      ),
      onSelected: (_) => press(),
    ),
  );

  Widget _offerRow(MapOffer e, bool cheapest) {
    final selected = _shop.chosen == e.key;
    final km = nearbyDistanceKm(_center, e.point);
    final distance = km < 1
        ? (km * 1000).round().toString() + ' m'
        : km.toStringAsFixed(1) + ' km';
    final options = !e.confirmed
        ? 'Check availability'
        : [
            if (e.deliveryCents != null)
              'Delivery ' + localMoney(e.deliveryCents),
            if (e.pickup) 'Free collection',
          ].join(' · ');
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: selected ? TeyzaDesign.softMint : Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(
            color: selected ? TeyzaDesign.teal : TeyzaDesign.border,
            width: selected ? 1.6 : 1,
          ),
        ),
        child: InkWell(
          key: ValueKey('map-offer-' + e.key),
          borderRadius: BorderRadius.circular(16),
          onTap: () => _selectShop(e.shopId, offer: e.key),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 7, 10, 6),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        e.productName,
                        style: const TextStyle(
                          fontSize: 17,
                          color: TeyzaDesign.ink,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      localMoney(e.cents),
                      style: const TextStyle(
                        color: TeyzaDesign.forest,
                        fontSize: 20,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ],
                ),
                Row(
                  children: [
                    const Icon(
                      Icons.storefront_outlined,
                      size: 16,
                      color: TeyzaDesign.forest,
                    ),
                    const SizedBox(width: 4),
                    Expanded(
                      child: Text(
                        e.shopName + ' · ' + distance,
                        style: const TextStyle(
                          color: TeyzaDesign.ink,
                          fontSize: 14,
                        ),
                      ),
                    ),
                    if (cheapest)
                      const Text(
                        'Best price',
                        style: TextStyle(
                          fontSize: 12,
                          color: TeyzaDesign.leaf,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  options,
                  style: const TextStyle(
                    color: TeyzaDesign.muted,
                    fontSize: 13,
                  ),
                ),
                Row(
                  children: [
                    Expanded(
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton.icon(
                          key: ValueKey('map-locate-' + e.key),
                          onPressed: () => _selectShop(e.shopId, offer: e.key),
                          icon: Icon(
                            selected
                                ? Icons.location_on
                                : Icons.location_on_outlined,
                            size: 18,
                          ),
                          label: Text(selected ? 'On map' : 'Show on map'),
                          style: TextButton.styleFrom(
                            padding: EdgeInsets.zero,
                            foregroundColor: TeyzaDesign.forest,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 4),
                    Flexible(
                      child: FilledButton.icon(
                        key: ValueKey('map-buy-' + e.key),
                        onPressed: _shop.buying ? null : () => _buyOffer(e),
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(90, 39),
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          backgroundColor: TeyzaDesign.forest,
                        ),
                        icon: const Icon(
                          Icons.shopping_basket_outlined,
                          size: 18,
                        ),
                        label: Text(e.confirmed ? 'Buy' : 'Check stock'),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

