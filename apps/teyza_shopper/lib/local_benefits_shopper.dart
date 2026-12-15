part of 'local_benefits.dart';

extension _Shopping on _LocalState {
  Future<void> interact(LocalRow s, String action) async {
    final key = _s(s['id']), name = _s(s['name']);
    if (key.isEmpty) return;
    if (['view', 'call', 'directions', 'chat'].contains(action))
      unawaited(
        send('visit', {
          'shop': key,
          'kind': action,
        }).then<void>((_) {}, onError: (Object _) {}),
      );
    if (action == 'chat') {
      await widget.chat?.call(key, name);
      return;
    }
    if (action == 'view') {
      if (mounted) openShop(s);
      return;
    }
    if (action == 'call' &&
        RegExp(r'^\+27[0-9]{9}$').hasMatch(_s(s['phone']))) {
      if (!await launchUrl(Uri(scheme: 'tel', path: _s(s['phone']))))
        toast('Could not open the dialler');
      return;
    }
    if (s['lat'] is! num || s['lon'] is! num) {
      toast('Shop location unavailable');
      return;
    }
    final point = LatLng(
      (s['lat'] as num).toDouble(),
      (s['lon'] as num).toDouble(),
    );
    if (action == 'buy') {
      widget.buy?.call(key, name, point);
      return;
    }
    if (action == 'directions') {
      final uri = Uri.https('www.google.com', '/maps/dir/', {
        'api': '1',
        'destination': '${point.latitude},${point.longitude}',
      });
      if (!await launchUrl(uri, mode: LaunchMode.externalApplication))
        toast('Could not open directions');
    }
  }

  Widget buy(LocalRow s) => _btn(
    s['pickup'] == true ? 'Reserve & collect' : 'Shop here',
    () => interact(s, 'buy'),
    primary: true,
  );
  String trading(LocalRow s) {
    final state = tradingNow(s, DateTime.now());
    if (state == null) return 'Hours unavailable';
    final hours = s['opens'] == s['closes']
        ? '24 hours'
        : '${_hhmm(s['opens'] as int)} – ${_hhmm(s['closes'] as int)}';
    return "${state ? 'Open now' : 'Closed'} · $hours";
  }

  Widget business(LocalRow s) {
    final follow = rows('favs').any((f) => f['id'] == s['id']);
    return _card(
      (s['promoted'] == true ? 'Featured · ' : '') + _s(s['name']),
      [
        if (s['rating'] != null) '★ ${s['rating']}  ',
        if (s['km'] != null) '${s['km']} km',
        _s(s['area']),
        trading(s),
        _s(s['tagline']),
      ].where((v) => v.isNotEmpty).join(' · '),
      [
        ...mapButton(s['id']),
        _btn('View business', () => interact(s, 'view'), primary: true),
        _btn(
          follow ? 'Unfollow' : 'Follow',
          () => mutate('follow', {
            'id': s['id'],
            'enabled': !follow,
          }, follow ? 'Removed from favourites' : 'See updates in Alerts'),
        ),
        if (widget.chat != null) _btn('Chat', () => interact(s, 'chat')),
        if (s['selling'] == true && widget.buy != null) buy(s),
        _btn('Hide',()=>confirm('Hide this business?', 'Unfollow and hide posts in Local. You can undo this under Alerts.','mute',{'shop':s['id'],'enabled':true})),
      ],
    );
  }

  void openShop(LocalRow s) {
    final key = s['id'];
    final reviews = nearby('reviews').where((r) => r['shop'] == key);
    final programs = nearby('cards').where((r) => r['shop'] == key);
    final slots = nearby('slots').where((r) => r['shop'] == key);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (ctx) => FractionallySizedBox(
        heightFactor: .82,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            _heading(_s(s['name']), _s(s['about'], _s(s['tagline']))),
            Text([_s(s['address']), trading(s)].join('\n')),
            Wrap(
              spacing: 6,
              children: [
                if (s['phone'] != null) _btn('Call', () => interact(s, 'call')),
                _btn('Directions', () => interact(s, 'directions')),
                if (widget.chat != null)
                  _btn('Chat', () => interact(s, 'chat')),
                if (s['selling'] == true && widget.buy != null) buy(s),
              ],
            ),
            for (final c in programs)
              _card(
                'Loyalty card',
                "${c['reward']} after ${c['target']} ${c['unit'] == 'visit' ? 'completed orders' : 'rand spent'}",
                [],
                icon: Icons.loyalty,
              ),
            if (slots.isNotEmpty) _heading('Available appointments'),
            for (final b in slots) booking(b, ctx),
            _heading('Verified reviews'),
            if (!nearby('shops').any((e) => e['id'] == key))
              _empty(
                'Search for this shop under Businesses to see its latest details.',
              )
            else if (reviews.isEmpty)
              _empty('No verified reviews yet.'),
            for (final r in reviews)
              _card(
                "${r['stars']} / 5",
                _s(r['detail']) +
                    (r['reply'] == null
                        ? ''
                        : '\nBusiness reply · ${r['reply']}'),
                [
                  _btn('Report', () {
                    Navigator.pop(ctx);
                    mutate('report', {
                      'id': r['id'],
                      'kind': 'review',
                    }, 'Review reported');
                  }),
                ],
                icon: Icons.star_outline,
              ),
          ],
        ),
      ),
    );
  }

  Widget booking(LocalRow b, [BuildContext? sheet]) => _card(
    _s(b['title']),
    "${_s(shop(b['shop'])['name'])}\n${_time(b['start_at'])} SAST · ${localMoney(b['price'])}",
    [
      if(sheet==null)...mapButton(b['shop']),
      _btn('Book appointment', () {
        if (sheet != null) Navigator.pop(sheet);
        confirm(
          'Book this appointment?',
          '${_time(b['start_at'])} SAST · ${localMoney(b['price'])}. Pay directly at the business.',
          'book',
          {'id': b['id'], 'price': b['price']},
        );
      }, primary: true),
    ],
    icon: Icons.event_available,
  );
  Future<void> viewMedia(LocalRow p) async {
    final url = Uri.parse('$localOrigin/media/${p['id']}');
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        content: SingleChildScrollView(
          child: p['mime'] == 'video/mp4'
              ? _StatusVideo(url)
              : Image.network(
                  url.toString(),
                  errorBuilder: (_, _, _) => const Text('Image unavailable'),
                ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  Widget post(LocalRow p) {
    final s = shop(p['shop']);
    final gift = p['kind'] == 'birthday';
    return _card(
      (p['promoted'] == true ? 'Featured · ' : '') + _s(p['title']),
      [
        _s(p['name'], _s(s['name'])),
        if (gift) 'Birthday offer',
        if (p['price'] != null) localMoney(p['price']),
        'Ends ${_time(p['expires'])}',
      ].join(' · '),
      [
        if (p['mime'] != null)
          _btn(
            p['mime'] == 'video/mp4' ? 'Watch video' : 'View photo',
            () => viewMedia(p),
            primary: true,
          ),
        if (gift && data['bday']?['today'] == true)
          _btn(
            'Claim birthday offer',
            () => mutate('birthday_claim', {
              'id': p['id'],
            }, 'Voucher added to Rewards'),
            primary: true,
          ),
        if(s.isNotEmpty)...mapButton(p['shop']),
        if(embedded&&s['selling']==true&&widget.buy!=null)buy(s),
        if (s.isNotEmpty) _btn('View business', () => interact(s, 'view')),
        _btn(
          'Report',
          () => mutate('report', {
            'id': p['id'],
            'kind': 'post',
          }, 'Post reported'),
        ),
      ],
      icon: gift
          ? Icons.cake_outlined
          : p['kind'] == 'status'
          ? Icons.auto_stories
          : Icons.local_offer_outlined,
    );
  }

  Widget areaControls() => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        search.isNotEmpty
            ? 'National search · $search'
            : 'Around ${widget.area}',
        style: const TextStyle(color: _forest, fontWeight: FontWeight.bold),
      ),
      SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            for (final km in [1, 3, 5, 10, 20, 30, 50])
              Padding(
                padding: const EdgeInsets.only(right: 6),
                child: ChoiceChip(
                  label: Text('$km km'),
                  selected: km == radius && search.isEmpty,
                  onSelected: busy
                      ? null
                      : (_) {
                          radius = km;
                          search = '';
                          unawaited(refresh());
                        },
                ),
              ),
          ],
        ),
      ),
      if (search.isNotEmpty)
        _btn('Return to my radius', () {
          search = '';
          unawaited(refresh());
        }),
    ],
  );
  Widget today() {
    final list = nearby('feed').where((p) => _future(p['expires'])).toList();
    if(embedded)return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      if(list.isEmpty)_empty('No current deals in this area. Try a wider search.'),
      for(final item in list.where((p)=>p['kind']!='status'))post(item),
      if(list.any((p)=>p['kind']=='status'))_heading('Shop updates'),
      for(final item in list.where((p)=>p['kind']=='status'))post(item),
    ]);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(19),
          decoration: BoxDecoration(
            color: _forest,
            borderRadius: BorderRadius.circular(22),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'What do you need?',
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 24,
                  fontWeight: FontWeight.bold,
                ),
              ),
              const Text(
                'Ask nearby businesses for prices and availability.',
                style: TextStyle(color: Colors.white, height: 1.4),
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  backgroundColor: _lime,
                  foregroundColor: _forest,
                ),
                icon: const Icon(Icons.radar),
                label: const Text('Find it for me'),
                onPressed: () {
                  switchTo('Find it for me');
                  requestItem();
                },
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        areaControls(),
        Wrap(
          spacing: 8,
          children: [
            _btn('Compare prices', () => switchTo('Prices')),
            _btn('Open now', () {
              openOnly = true;
              switchTo('Businesses');
            }),
            _btn('Family shopping', () => switchTo('Receipts')),
          ],
        ),
        _heading('Teyza Status', 'Updates disappear after 24 hours.'),
        if (!list.any((p) => p['kind'] == 'status'))
          _empty('No recent updates in this area.'),
        for (final p in list.where((p) => p['kind'] == 'status')) post(p),
        _heading(
          'Deals near you',
          'Confirm the offer with the business before you buy.',
        ),
        if (!list.any((p) => p['kind'] != 'status'))
          _empty('No live specials here yet. Try another radius.'),
        for (final p in list.where((p) => p['kind'] != 'status')) post(p),
      ],
    );
  }

  List<Widget> prices() {
    final groups = <String, List<LocalRow>>{};
    for (final p in nearby('products')) {
      if (!productKey(p).contains(query.toLowerCase().trim())) continue;
      (groups[productKey(p)] ??= []).add(p);
    }
    for (final g in groups.values) {
      g.sort((a, b) => (a['price'] as int).compareTo(b['price'] as int));
    }
    return [
      areaControls(),
      _heading(
        'Compare prices',
        'Grouped by listed name and category. Check pack sizes. To reserve, choose collection in the shop and wait for confirmation.',
      ),
      TextField(
        onChanged: (v) => update(() => query = v),
        decoration: const InputDecoration(
          prefixIcon: Icon(Icons.search),
          labelText: 'Search for products',
        ),
      ),
      const SizedBox(height: 12),
      if (groups.isEmpty)
        _empty('No matching products. Try another area or request quotes.'),
      for (final list in groups.values)
        _card(
          _s(list.first['name']),
          _s(list.first['category']),
          [],
          icon: Icons.compare_arrows,
          body: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final p in list) ...[
                Text(
                  "${p['promoted'] == true ? 'Featured · ' : ''}${localMoney(p['price'])} · ${shop(p['shop'])['name']} · ${shop(p['shop'])['km']} km",
                  style: const TextStyle(fontWeight: FontWeight.bold),
                ),
                if (p['available'] == true && widget.buy != null)
                  buy(shop(p['shop']))
                else if (p['available'] != true)
                  const Text('Out of stock'),
                if (p['available'] != true || p['watching'] == true)
                  _btn(
                    p['watching'] == true
                        ? 'Stop watching'
                        : 'Notify when in stock',
                    () => mutate('watch', {
                      'id': p['id'],
                      'enabled': p['watching'] != true,
                    }, 'Stock alerts updated'),
                  ),
                if (p != list.last) const Divider(),
              ],
            ],
          ),
        ),
    ];
  }

  List<Widget> stores() {
    final list = nearby(
      'shops',
    ).where((s) => !openOnly || tradingNow(s, DateTime.now()) == true);
    if(embedded)return [
      if(list.isEmpty)_empty('No participating shops here yet. Try another area.'),
      for(final s in list)business(s),
    ];
    return [
      areaControls(),
      _heading(
        'Search across South Africa',
        'Find an approved shop by name or area. Browse remotely and collect locally.',
      ),
      TextFormField(
        key:ValueKey(search),initialValue: search,
        textInputAction: TextInputAction.search,
        decoration: const InputDecoration(
          labelText: 'Shop, suburb or town',
          prefixIcon: Icon(Icons.travel_explore),
        ),
        onChanged: (v) => query = v,
        onFieldSubmitted: (_) => runSearch(),
      ),
      Wrap(
        spacing: 6,
        children: [
          _btn('Search nationally', runSearch, primary: true),
          FilterChip(
            label: const Text('Open now'),
            selected: openOnly,
            onSelected: (v) => update(() => openOnly = v),
          ),
        ],
      ),
      if (list.isEmpty)
        _empty(
          openOnly
              ? 'No businesses with confirmed opening hours in this search.'
              : 'No businesses found. Try another name or area.',
        ),
      for (final s in list) business(s),
    ];
  }

  void runSearch() {
    if (busy) return;
    if (query.trim().length < 3) {
      toast('Enter at least three characters');
      return;
    }
    search = query.trim();
    unawaited(refresh());
  }

  List<Widget> alerts() => [
    for (final s in rows('muted'))
      _card(_s(s['name']),'Hidden from Local',[
        _btn('Show again',()=>mutate('mute', {'shop':s['id'],'enabled':false})),
      ]),

    if(embedded)...[
      for(final p in nearby('products').where((p)=>p['available']!=true&&p['watching']!=true))
        _card(_s(p['name']),_s(shop(p['shop'])['name'])+' · Out of stock',[
          ...mapButton(p['shop']),
          _btn('Notify when in stock',()=>mutate('watch',{'id':p['id'],'enabled':true},'Stock alerts updated')),
        ]),
    ],
    _heading('Back in stock', 'Check availability for items you follow.'),
    if (rows('watches').isEmpty)
      _empty('No products on your watch list yet.'),
    for (final w in rows('watches'))
      _card(
        _s(w['name']),
        "${w['business']} · ${w['available'] == true ? 'Available now' : 'Still unavailable'}",
        [
          if(shop(w['shop']).isNotEmpty)...mapButton(w['shop']),
          if(embedded&&w['available']==true&&shop(w['shop']).isNotEmpty)buy(shop(w['shop'])),
          _btn(
            'Stop watching',
            () => mutate('watch', {'id': w['id'], 'enabled': false}),
          ),
        ],
      ),
    _heading(
      'Following',
      'Latest posts and catalogue changes from your favourite shops.',
    ),
    for (final p in rows('notices').where((p) => _future(p['expires'])))
      post(p),
    for (final p in rows('newStock'))
      _card(
        _s(p['name']),
        "Updated · ${p['business']} · ${localMoney(p['price'])}",
        [],
        icon: Icons.inventory_2_outlined,
      ),
    if (rows('favs').isEmpty)
      _empty('Follow a business to see its updates here.'),
    for (final s in rows('favs')) business(s),
  ];
  List<Widget> rewards() => [
    if(embedded)for(final c in nearby('cards').where((p)=>!rows('cards').any((r)=>r['shop']==p['shop'])))
      _card(_s(shop(c['shop'])['name']),_s(c['reward']),[
        ...mapButton(c['shop']),
        _btn('Follow shop',()=>mutate('follow',{'id':c['shop'],'enabled':true},'Shop followed')),
      ]),
    _heading(
      'Birthday treats',
      'Save only your month and day to claim one participating offer per business each year.',
    ),
    _card('My birthday', _s(data['bday']?['md'], 'Not set'), [
      if (data['bday'] == null)
        _btn('Add birthday', () async {
          final f = await form('Birthday rewards', [
            _F('md', 'Month and day', kind: 'birthday', hint: 'MM-DD', max: 5),
          ], 'Save birthday');
          if (f != null) await mutate('birthday', f);
        })
      else
        _btn('Remove birthday', () => mutate('birthday', {'md': null})),
    ], icon: Icons.cake_outlined),
    for (final p in nearby(
      'feed',
    ).where((p) => p['kind'] == 'birthday' && _future(p['expires'])))
      post(p),
    _heading(
      'Loyalty cards',
      'Participating businesses fund these rewards. Completed Teyza orders earn stamps or spend points.',
    ),
    if (rows('cards').isEmpty)
      _empty('Follow a participating shop or complete a qualifying order.'),
    for (final c in rows('cards'))
      _card(
        _s(c['name']),
        "${c['reward']} · ${c['target']} ${c['unit'] == 'visit' ? 'orders' : 'rand spent'}\n${c['points']} lifetime points · ${c['issued']} issued${c['ended'] != null ? ' · Card closed' : ''}",
        [
          if(shop(c['shop']).isNotEmpty)...mapButton(c['shop']),
          if ((c['available'] as int) > 0)
            _btn(
              'Get voucher',
              () => mutate('earn', {'id': c['id']}),
              primary: true,
            ),
        ],
        icon: Icons.loyalty,
        body: LinearProgressIndicator(
          value: (c['available'] as int) > 0
              ? 1.0
              : (c['points'] as int) %
                    (c['target'] as int) /
                    (c['target'] as int),
        ),
      ),
    _heading('My shop vouchers'),
    for (final v in rows('vouchers'))
      _card(
        _s(v['benefit']),
        "${v['name']} · ${v['used'] == null ? 'Available' : 'Redeemed'}",
        [
          if(shop(v['shop']).isNotEmpty)...mapButton(v['shop']),
          if (v['used'] == null)
            _btn(
              'Show voucher',
              () => showCode(
                _s(v['benefit']),
                _s(v['id']),
                'Show this to ${v['name']} when redeeming. Keep the code private.',
              ),
            ),
        ],
        icon: Icons.confirmation_number_outlined,
      ),
  ];
  List<Widget> receipts() => [
    _card(
      'Shop for family',
      'Search by their town, choose a shop, then order for collection and pay online. Once the order is ready, create a private code for your family member.',
      [_btn('Find a shop', () => switchTo('Businesses'), primary: true)],
      icon: Icons.family_restroom,
    ),
    _heading('Collection & digital receipts'),
    if (rows('receipts').isEmpty)
      _empty('Your collection requests and completed orders will appear here.'),
    for (final r in rows('receipts'))
      _card(
        _s(r['name'], 'Teyza order'),
        "${r['status']} · ${_time(r['updated_at'])}\n${localMoney(r['total'])}",
        [
          if(shop(r['shop']).isNotEmpty)...mapButton(r['shop']),
          if (r['eligible'] == true) ...[
            if (r['stars'] == null)
              _btn('Write review', () async {
                final f = await form('Review this order', [
                  _F('stars', 'Stars', options: ['5', '4', '3', '2', '1']),
                  _F('detail', 'Your public review', max: 300),
                ], 'Publish review');
                if (f != null)
                  await mutate('review', {
                    ...f,
                    'id': r['id'],
                    'stars': int.parse(f['stars'] as String),
                  });
              }),
            _btn('Warranty', () async {
              final f = await form('Warranty reminder', [
                _F(
                  'note',
                  'Warranty details',
                  initial: _s(r['note']),
                  max: 300,
                ),
                _F('expires', 'Expiry date', kind: 'date'),
              ], 'Save privately');
              if (f != null) await mutate('warranty', {...f, 'id': r['id']});
            }),
          ],
          if (r['paid'] == true &&
              r['mode'] == 'collection' &&
              r['status'] == 'ready' &&
              r['used'] == null) ...[
            _btn(
              _future(r['code_expires'])
                  ? 'Replace code'
                  : 'Family collection code',
              () async {
                final pass = await mutate('family', {'id': r['id']});
                if (pass != null)
                  await showCode(
                    'Family collection',
                    _s(pass['code']),
                    'Share privately only with the collector. Valid until ${_time(pass['expires'])}. Older codes stop working.',
                  );
              },
              primary: true,
            ),
            if (_future(r['code_expires']))
              _btn(
                'Revoke code',
                () => mutate('family', {'id': r['id'], 'revoke': true}),
              ),
          ],
        ],
        icon: Icons.receipt_long,
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SelectableText('Order ${r['id']}'),
            for (final i in _rows(r['items']))
              Text(
                "${i['name']} × ${i['quantity']} · ${localMoney(i['priceCents'])} each",
              ),
            if (r['total'] != r['subtotal'])
              Text(
                "Delivery · ${localMoney((r['total'] as int) - (r['subtotal'] as int))}",
              ),
            if (r['note'] != null)
              Text("Warranty · ${r['expires']} · ${r['note']}"),
            if (r['used'] != null)
              Text('Collection code checked · ${_time(r['used'])}'),
          ],
        ),
      ),
  ];
  List<Widget> shopper() {
    switch (tab) {
      case 'Today':
        return [today()];
      case 'Find it for me':
        return [
          _heading(
            'Find it for me',
            'Requests go to businesses around ${widget.area}. Choose the radius in the form.',
          ),
          _btn('Ask for quotes', requestItem, primary: true),
          if (rows('requests').isEmpty)
            _empty(
              'Compare offers here. Choosing a quote does not take payment.',
            ),
          ...myRequests(),
        ];
      case 'Prices':
        return prices();
      case 'Businesses':
        return stores();
      case 'Bookings':
        return [
          _heading('My bookings', 'All times are South African time.'),
          if (rows('bookings').isEmpty) _empty('No bookings yet.'),
          for (final b in rows('bookings'))
            _card(
              _s(b['title']),
              "${b['name']} · ${_time(b['start_at'])} · ${localMoney(b['price'])}${b['cancelled'] == true ? ' · Cancelled by the business' : ''}",
              [
                if(shop(b['shop']).isNotEmpty)...mapButton(b['shop']),
                if (_future(b['start_at']) && b['cancelled'] != true)
                  _btn(
                    'Cancel appointment',
                    () => confirm(
                      'Cancel appointment?',
                      'This slot will reopen for others.',
                      'cancel',
                      {'id': b['id']},
                    ),
                  ),
              ],
              icon: Icons.calendar_today,
            ),
          _heading('Available appointments'),
          if (nearby('slots').isEmpty)
            _empty('No upcoming slots in this area.'),
          for (final b in nearby('slots').where((b) => _future(b['start_at'])))
            booking(b),
        ];
      case 'Alerts':
        return alerts();
      case 'Rewards':
        return rewards();
      default:
        return receipts();
    }
  }
}
