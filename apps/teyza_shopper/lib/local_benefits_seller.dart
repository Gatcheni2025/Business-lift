part of 'local_benefits.dart';

extension _Business on _LocalState {
  LocalRow get info => data['info'] as LocalRow? ?? {};
  Future<void> configure() async {
    final days = (info['days'] as List?)?.join(',') ?? '';
    final f = await form(
      'Business settings',
      [
        _F(
          'tagline',
          'Short public introduction',
          optional: true,
          initial: _s(info['tagline']),
          max: 180,
        ),
        _F(
          'online',
          'Public business web page',
          options: ['Off', 'On'],
          initial: info['online'] == true ? 'On' : 'Off',
        ),
        _F(
          'wholesale',
          'Accept wholesale requests',
          options: ['Off', 'On'],
          initial: info['wholesale'] == true ? 'On' : 'Off',
        ),
        _F(
          'days',
          'Trading days',
          hint: '1,2,3,4,5,6',
          initial: days,
          optional: true,
        ),
        _F(
          'opens',
          'Opening time',
          kind: 'time',
          initial: _hhmm(info['opens'] as int? ?? 480),
        ),
        _F(
          'closes',
          'Closing time',
          kind: 'time',
          initial: _hhmm(info['closes'] as int? ?? 1020),
        ),
        _F(
          'alert',
          'Low stock threshold',
          kind: 'threshold',
          initial: _s(info['alert'], '5'),
        ),
      ],
      'Save settings',
      note:
          'Monday is 1 and Sunday is 7. Separate days with commas. Leave blank for unknown hours. Equal times mean open all day. Times are SAST.',
    );
    if (f == null) return;
    final nums = _s(f['days'])
        .split(',')
        .where((s) => s.trim().isNotEmpty)
        .map((s) => int.tryParse(s.trim()) ?? 0)
        .toSet();
    if (nums.any((n) => n < 1 || n > 7)) {
      toast('Choose trading days from 1 to 7');
      return;
    }
    await mutate('settings', {
      ...f,
      'days': nums.toList(),
      'tagline': f['tagline'] ?? '',
      'wholesale': f['wholesale'] == 'On',
      'online': f['online'] == 'On',
    }, 'Business settings saved');
  }

  Future<void> publish(String kind) async {
    final status = kind == 'status', deal = kind == 'deal';
    final f = await form(
      status
          ? 'New status'
          : deal
          ? 'New special'
          : 'Birthday reward',
      [
        _F(
          'title',
          status
              ? 'What’s happening?'
              : deal
              ? 'Product, size and offer'
              : 'What will the customer receive?',
          max: 240,
        ),
        if (deal) _F('price', 'Offer price in rand', kind: 'money'),
        if (!status)
          _F(
            'hours',
            'Valid for hours',
            kind: 'number',
            initial: deal ? '24' : '720',
          ),
        if (status)
          _F(
            'file',
            'Include media',
            options: ['Text only', 'Photo', 'Short video'],
          ),
      ],
      status ? 'Continue' : 'Publish',
      note: status
          ? 'One status a day. Visible for 24 hours. Photos and videos must be under 8 MB. Videos play for up to 15 seconds.'
          : deal
          ? 'Set the duration from 1 to 168 hours. Honour the advertised price in store.'
          : 'Honour this gift in store. One claim per shopper per year, on their birthday. Up to 8 760 hours.',
    );
    if (f == null || !mounted) return;
    final source = f.remove('file');
    if (status) {
      try {
        if (source != 'Text only') {
          final picker = ImagePicker();
          final file = source == 'Photo'
              ? await picker.pickImage(
                  source: ImageSource.gallery,
                  maxWidth: 1280,
                  imageQuality: 82,
                )
              : await picker.pickVideo(
                  source: ImageSource.gallery,
                  maxDuration: const Duration(seconds: 15),
                );
          if (file == null || !mounted) return;
          if (await file.length() > 8388608) {
            toast('Choose a smaller file, up to 8 MB.');
            return;
          }
          f['media'] = base64Encode(await file.readAsBytes());
        }
        if (!mounted) return;
        final yes = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Publish for 24 hours?'),
            content: Text(_s(f['title']) + '\n' + _s(source)),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Publish'),
              ),
            ],
          ),
        );
        if (yes != true) return;
      } catch (_) {
        toast('Could not read the selected file.');
        return;
      }
    }
    await mutate('post', {'kind': kind, ...f}, 'Published');
  }

  Future<void> appointment() async {
    final f = await form(
      'Add an appointment',
      [
        _F('title', 'Service'),
        _F('date', 'Date', kind: 'date'),
        _F('time', 'Start time', kind: 'time'),
        _F('minutes', 'Duration in minutes', kind: 'number', initial: '30'),
        _F('price', 'Price in rand', kind: 'price'),
      ],
      'Add slot',
      note:
          'South African time. Choose 10 to 720 minutes. Existing appointments cannot overlap.',
    );
    if (f == null) return;
    final start = DateTime.parse(
      "${f['date']}T00:00:00+02:00",
    ).add(Duration(minutes: f['time'] as int));
    await mutate('slot', {
      'title': f['title'],
      'start': start.millisecondsSinceEpoch,
      'minutes': f['minutes'],
      'price': f['price'],
    }, 'Appointment published');
  }

  Future<void> counter(bool family) async {
    final f = await form(
      family ? 'Family collection' : 'Redeem a voucher',
      [_F('code', family ? 'Collection code' : 'Voucher code', max: 36)],
      family ? 'Verify and use code' : 'Redeem now',
      note: family
          ? 'Use only at handover. Match the returned order number in Orders, then mark it complete.'
          : 'Use only when handing over the reward. A redeemed code cannot be used again.',
    );
    if (f == null) return;
    final r = await mutate(family ? 'collect' : 'redeem', f);
    if (r != null && mounted)
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(family ? 'Collection authorised' : 'Redeemed'),
          content: SelectableText(
            family
                ? 'Order ${r['order_id']}\nCheck this order and mark it complete in Orders.'
                : _s(r['benefit']),
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Done'),
            ),
          ],
        ),
      );
  }

  List<Widget> overview() {
    final stats = data['stats'] as LocalRow? ?? {};
    final low = rows(
      'stock',
    ).where((p) => (p['stock'] as int) <= (info['alert'] as int? ?? 5));
    final figures = {
      'Orders': stats['orders'],
      'Completed': stats['completed'],
      'Views': stats['view'],
      'Calls': stats['call'],
      'Directions': stats['directions'],
      'Chats': stats['chat'],
      'Enquiries': stats['enquiries'],
      'Followers': stats['followers'],
      'Repeat buyers': stats['returning_count'],
      'Rating': info['rating'] ?? '—',
    };
    return [
      Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          color: _forest,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _s(info['name'], 'Business overview'),
              style: const TextStyle(color: _lime, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 8),
            Text(
              localMoney(stats['sales']),
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.bold,
                fontSize: 32,
              ),
            ),
            const Text(
              'Completed sales · last 30 days',
              style: TextStyle(color: Colors.white),
            ),
          ],
        ),
      ),
      if (info.isEmpty)
        _card(
          'Listing unavailable',
          'Check your listing approval, map publication and location consent before publishing.',
          [],
        ),
      _heading(
        'Business insights',
        'Orders, enquiries and actions cover 30 days. Actions count one tap per customer per day in Local. Followers, repeat buyers and ratings are overall totals.',
      ),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final e in figures.entries)
            Container(
              width: 138,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(16),
                color: Colors.white,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _s(e.value, '0'),
                    style: const TextStyle(
                      color: _forest,
                      fontSize: 22,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(e.key),
                ],
              ),
            ),
        ],
      ),
      _heading('At the counter'),
      Wrap(
        spacing: 8,
        children: [
          _btn('Family collection', () => counter(true), primary: true),
          _btn('Redeem voucher', () => counter(false)),
        ],
      ),
      _heading(
        'Stock alerts',
        'Published products with ${info['alert'] ?? 5} units or fewer.',
      ),
      if (low.isEmpty) _empty('No low-stock products to show.'),
      for (final p in low)
        _card(
          _s(p['name']),
          "${p['stock']} left · ${localMoney(p['price'])}",
          [if (located) _btn('Find suppliers', () {
            matchText.text = _s(p['name']);
            supplying = false;
            switchTo('Wholesale');
          })],
          icon: Icons.inventory_outlined,
        ),
      Wrap(
        spacing: 6,
        children: [
          if (widget.products != null)
            _btn('Manage stock', () {
              Navigator.pop(context);
              widget.products!();
            }, primary: true),
          _btn('Set alert level', configure),
        ],
      ),
    ];
  }

  List<Widget> leads({bool wholesaleOnly=false}) {
    final items = rows('leads').where((a) => !wholesaleOnly || a['topic']=='wholesale').toList();
    final stock = rows('stock');
    final hints = <String,String>{};
    if (wholesaleOnly) {
      for (final a in items) {
        final item = matchingStock(a,stock);
        if (item != null) {
          hints[_s(a['id'])] = "Stock match · ${item['name']} · ${item['stock']} available";
        } else if (matchesSupply(_s(a['title']),_s(info['tagline']))) {
          hints[_s(a['id'])] = 'Matches your business introduction';
        }
      }
      int rank(LocalRow a) => a['selected'] != null && a['invoiced']==null ? 0 :
          a['quote'] != null ? 3 : hints.containsKey(_s(a['id'])) ? 1 : 2;
      items.sort((a,b) {
        final order = rank(a).compareTo(rank(b));
        return order != 0 ? order : _s(a['expires']).compareTo(_s(b['expires']));
      });
    }
    return [
    _heading(
      wholesaleOnly ? 'Buyer requests' : 'Customers looking for you',
      'Quote a total for the requested quantity. Your invoice reaches the buyer inside Teyza. No automatic charge.',
    ),
    if (items.isEmpty) _empty('No open requests in your area.'),
    for (final a in items)
      _card(
        _s(a['title']),
        [
          "${a['qty']} × · ${a['topic']} · ${a['method']} · ${a['km']} km",
          if (hints.containsKey(_s(a['id']))) hints[_s(a['id'])]!,
          if (a['budget'] != null) 'Budget ${localMoney(a['budget'])}',
          if (a['quote'] != null)
            'Quoted ${localMoney(a['amount'])} · ${a['details']}',
          if (a['invoiced'] != null)
            'Invoice ${a['quote']} · ${_time(a['invoiced'])}'
          else if (a['selected'] != null)
            'Offer accepted'
          else
            'Closes ${_time(a['expires'])}',
        ].join('\n'),
        [
          if (a['quote'] == null && a['topic'] == 'wholesale')
            _btn('Prepare quote', () => wholesaleQuote(a), primary: true)
          else if (a['quote'] == null)
            _btn('Send quote', () async {
              final f = await form(
                'Quote for ${a['title']}',
                [
                  _F('amount', 'Total in rand', kind: 'money'),
                  _F('details', 'Availability and terms', max: 340),
                ],
                'Send quote',
                note:
                    'One quote per request. Include collection or delivery costs.',
              );
              if (f != null)
                await mutate('quote', {'id': a['id'], ...f}, 'Quote sent');
            }, primary: true),
          if (a['selected'] != null && a['invoiced'] == null)
            _btn(
              'Issue invoice',
              () => confirm(
                'Issue invoice?',
                'The customer will receive an invoice for ${localMoney(a['amount'])}.',
                'invoice',
                {'id': a['quote']},
              ),
              primary: true,
            ),
        ],
        icon: Icons.request_quote_outlined,
      ),
  ];
  }
  List<Widget> publishing() => [
    _heading(
      'Publish locally',
      'Reach shoppers browsing your area. Followers also see these posts in Alerts.',
    ),
    Wrap(
      spacing: 8,
      children: [
        _btn('Post a special', () => publish('deal'), primary: true),
        _btn('Post status', () => publish('status')),
        _btn('Birthday offer', () => publish('birthday')),
      ],
    ),
    _heading('Active posts'),
    if (rows('feed').isEmpty) _empty('No live posts yet.'),
    for (final p in rows('feed').where((p) => _future(p['expires'])))
      _card(_s(p['title']), "${p['kind']} · Ends ${_time(p['expires'])}", [
        if (p['mime'] != null) _btn('Preview', () => viewMedia(p)),
        _btn(
          'Withdraw',
          () => confirm(
            'Withdraw this post?',
            'It will be removed from the feed.',
            'withdraw',
            {'id': p['id']},
          ),
        ),
      ], icon: Icons.campaign_outlined),
  ];
  List<Widget> loyalty() {
    final c = data['card'] as LocalRow?;
    return [
      _heading(
        'Digital loyalty cards',
        'Reward completed purchases automatically. Your business provides each reward. Refunds do not qualify.',
      ),
      if (c != null)
        _card(
          _s(c['reward']),
          "Every ${c['target']} ${c['unit'] == 'visit' ? 'completed orders' : 'rand spent'}",
          [
            _btn(
              'Close card',
              () => confirm(
                'Close this card?',
                'New purchases will stop earning points on it. Honour existing earned rewards.',
                'end_program',
                {'id': c['id']},
              ),
            ),
          ],
          icon: Icons.loyalty,
        )
      else
        _btn('Create a loyalty card', () async {
          final f = await form('New loyalty card', [
            _F('unit', 'Earn by', options: ['Completed orders', 'Rand spent']),
            _F('target', 'Threshold', kind: 'number', initial: '5'),
            _F('reward', 'Reward', hint: 'One free coffee'),
          ], 'Activate card');
          if (f != null)
            await mutate('program', {
              ...f,
              'unit': f['unit'] == 'Completed orders' ? 'visit' : 'rand',
            });
        }, primary: true),
      _btn('Redeem a voucher', () => counter(false)),
    ];
  }

  List<Widget> seller() {
    final link = '$localOrigin/b/${widget.owner}';
    switch (tab) {
      case 'Overview':
        return overview();
      case 'Publish':
        return publishing();
      case 'Loyalty':
        return loyalty();
      case 'Requests':
        return leads();
      case 'Appointments':
        return [
          _heading(
            'Appointment calendar',
            'Times are shown in SAST. Bookings are confirmed immediately.',
          ),
          _btn('Add appointment slot', appointment, primary: true),
          for (final b in rows('slots'))
            _card(
              _s(b['title']),
              "${_time(b['start_at'])} – ${_time(b['end_at'])}\n${localMoney(b['price'])} · ${b['booked'] == true ? 'Booked' : 'Available'}",
              [
                _btn(
                  'Cancel slot',
                  () => confirm(
                    'Cancel this slot?',
                    b['booked'] == true
                        ? 'The booking will show as cancelled for the shopper.'
                        : 'The slot will disappear from the calendar.',
                    'remove_slot',
                    {'id': b['id']},
                  ),
                ),
              ],
              icon: Icons.event,
            ),
        ];
      case 'Customers':
        return [
          _heading(
            'My customers',
            'Private customer references protect personal information. Publish updates for all followers from the Publish tab.',
          ),
          if (rows('customers').isEmpty)
            _empty('No followers or customers yet.'),
          for (final c in rows('customers'))
            _card(
              "Customer ${c['alias']}",
              "${c['purchases']} completed orders${c['following'] == true ? ' · Follower' : ''}${c['last'] != null ? '\nLast order · ${_time(c['last'])}' : ''}",
              [],
              icon: Icons.person_outline,
            ),
        ];
      case 'Wholesale':
        return wholesale();
      case 'Reviews':
        return [
          _heading(
            'Verified reviews',
            'Only shoppers with completed Teyza orders can review a purchase.',
          ),
          if (rows('reviews').isEmpty) _empty('No verified reviews yet.'),
          for (final r in rows('reviews'))
            _card(
              "${r['stars']} / 5",
              _s(r['detail']) +
                  (r['reply'] == null ? '' : '\nYour reply · ${r['reply']}'),
              [
                _btn(r['reply'] == null ? 'Reply' : 'Edit reply', () async {
                  final f = await form('Public reply', [
                    _F('reply', 'Message', max: 300, initial: _s(r['reply'])),
                  ], 'Publish');
                  if (f != null) await mutate('reply', {'id': r['id'], ...f});
                }),
                _btn(
                  'Report',
                  () => mutate('report', {
                    'id': r['id'],
                    'kind': 'review',
                  }, 'Review reported'),
                ),
              ],
              icon: Icons.star_border,
            ),
        ];
      default:
        return [
          _heading(
            'My public business page',
            'Show your approved listing, specials and available products. You can turn your page off in settings.',
          ),
          _card(
            _s(info['name'], 'My business'),
            _s(info['tagline'], _s(info['about'])),
            [
              _btn('Edit business settings', configure, primary: true),
              if (info['online'] == true) ...[
                _btn('Copy link', () => copy(link)),
                _btn(
                  'Open page',
                  () => launchUrl(
                    Uri.parse(link),
                    mode: LaunchMode.externalApplication,
                  ),
                ),
              ],
            ],
            body: info['online'] == true
                ? Column(
                    children: [
                      QrImageView(
                        data: link,
                        size: 220,
                        backgroundColor: Colors.white,
                      ),
                      SelectableText(link),
                    ],
                  )
                : const Text('Web page is off'),
          ),
        ];
    }
  }
}
