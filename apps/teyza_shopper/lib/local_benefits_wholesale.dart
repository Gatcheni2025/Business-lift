part of 'local_benefits.dart';

extension _Wholesale on _LocalState {
  bool get located => info['id'] == widget.owner && info['lat'] is num &&
      info['lon'] is num && info['lat'] >= -35 && info['lat'] <= -22 &&
      info['lon'] >= 16 && info['lon'] <= 34;

  // Fetch only public offerings around the server-returned business location.
  // The VPS rechecks the owner and computes actual recipients when sending.
  Future<void> loadSupply() async {
    if (!mounted || !valid || !owner) return;
    final version = ++matchVersion;
    final ready = located;
    update(() {
      matchLoading = ready;
      matchFailed = false;
      matchData = {};
    });
    if (!ready) return;
    try {
      final response = await send('near', {
        'lat': info['lat'], 'lon': info['lon'], 'km': matchKm, 'search': '',
      });
      if (mounted && valid && version == matchVersion) {
        update(() => matchData = response);
      }
    } catch (_) {
      if (mounted && valid && version == matchVersion) update(() => matchFailed = true);
    } finally {
      if (mounted && version == matchVersion) update(() => matchLoading = false);
    }
  }

  Future<void> compareSupply(LocalRow request) async {
    final qty = request['qty'];
    if (qty is! int || qty <= 0) return;
    final value = await form('Compare your costs', [
      _F('cost', 'Current cost per unit (R)', kind: 'price', initial: widget.sourcingProduct!=null&&matchesSupply(_s(widget.sourcingProduct!['name']),_s(request['title']))&&widget.sourcingProduct!['costCents'] is int ? ((widget.sourcingProduct!['costCents'] as int)/100).toStringAsFixed(2):''),
      _F('delivery', 'Current delivery per order (R)', kind: 'price', initial: '0'),
    ], 'Compare', note: 'For $qty units. These figures stay on this screen and are never sent to suppliers.');
    if (!mounted || !valid || value == null) return;
    final total = (value['cost'] as int) * qty + (value['delivery'] as int);
    final quotes = rows('quotes').where((q) => q['request'] == request['id'] && q['amount'] is int).toList()
      ..sort((a,b) => (a['amount'] as int).compareTo(b['amount'] as int));
    if (quotes.isEmpty) { toast('Refresh to check the latest quotes.'); return; }
    await showModalBottomSheet<void>(
      context: context, useSafeArea: true, showDragHandle: true,
      builder: (ctx) => ListenableBuilder(listenable: widget.session, builder: (_,child) {
        if (!mounted || !valid) return const Text('Sign in again to compare quotes.');
        return ListView(shrinkWrap:true,padding:const EdgeInsets.all(18),children:[
          _heading('Your current total · ${localMoney(total)}',
            'Check pack sizes and what each supplier includes in delivery before choosing.'),
          for (final q in quotes)
            _card('${q['name']} · ${localMoney(q['amount'])}', [
              if (q['amount'] == total) 'Same total'
              else if (q['amount'] < total) 'Save ${localMoney(total - q['amount'])} per order'
              else '${localMoney(q['amount'] - total)} more per order',
              _s(q['details']),
            ].join('\n'), [], icon: Icons.compare_arrows),
        ]);
      }),
    );
  }

  Future<void> wholesaleQuote(LocalRow lead) async {
    final qty = lead['qty'];
    if (!mounted || !valid || qty is! int || qty < 1 || lead['quote'] != null) return;
    final delivery = lead['method'] == 'Delivery';
    final f = await form('Quote for ${lead['title']}', [
      _F('price','Price per unit (R)',kind:'money'),
      if (delivery) _F('delivery','Delivery per order (R)',kind:'price',initial:'0'),
      _F('terms','Availability and terms',max:245),
    ], 'Review quote', note:'$qty units · ${lead['method']}. Confirm the pack size or service unit with the buyer.');
    if (f == null || !mounted || !valid) return;
    final fee = delivery ? f['delivery'] as int : 0;
    final amount = supplyTotal(qty, f['price'] as int, fee);
    if (amount == null) {
      toast('The total including delivery must be between R0.01 and R50 000.');
      return;
    }
    final details = [
      '$qty × ${localMoney(f['price'])}',
      if (delivery) 'Delivery ${localMoney(fee)}' else _s(lead['method']),
      _s(f['terms']),
    ].join(' · ');
    await confirm('Send quote for ${localMoney(amount)}?',
      '${lead['title']}\n$details\n\nYou can send one quote for this request.',
      'quote', {'id':lead['id'],'amount':amount,'details':details});
  }

  List<Widget> wholesale() {
    final incoming = rows('leads').where((r) => r['topic']=='wholesale').toList();
    final open = incoming.where((r) => r['quote']==null).length;
    String countLabel(int number,String label) => number == 1 ? '1 $label' : '$number ${label}s';
    final count = rows('requests').where((r) => r['live']==true).length;
    return [
      _heading('Find suppliers & buyers', located
          ? [_s(info['name']), _s(info['area'])].where((s)=>s.isNotEmpty).join(' · ')
          : 'Confirm your business location on the dashboard to find nearby matches.'),
      SegmentedButton<bool>(
        segments: const [
          ButtonSegment(value:false,label:Text('I buy')),
          ButtonSegment(value:true,label:Text('I supply')),
        ],
        showSelectedIcon:false, selected:{supplying},
        onSelectionChanged:busy ? null : (values) {
          update(()=>supplying=values.first);
          if (!supplying) unawaited(loadSupply());
        }),
      const SizedBox(height:10),
      if (supplying) ...[
        _card(info['wholesale']==true ? 'Receiving wholesale requests' : 'Receive requests from buyers',
          info['wholesale']==true
            ? '$open awaiting a quote. Requests matching your stock or business introduction appear first.'
            : 'In supplier settings, turn on “Accept wholesale requests”. List your products or services in your public introduction.',
          [_btn('Supplier settings',configure,primary:info['wholesale']!=true)],
          icon: Icons.storefront_outlined),
        ...leads(wholesaleOnly:true),
      ] else ...[
        if (count > 0 || rows('quotes').isNotEmpty)
          _heading('My requests · $count open', 'Compare totals and check delivery terms before choosing a quote.'),
        if (rows('requests').isNotEmpty)
          ExpansionTile(
            key:const ValueKey('supply-responses'),
            title: Text("${countLabel(rows('requests').length,'request')} · ${countLabel(rows('quotes').length,'quote')}"),
            tilePadding:EdgeInsets.zero,
            children:myRequests(),
          ),
        if (located) ...[
          if(widget.sourcingProduct case final LocalRow p)
            _card('Your target: ${_s(p['name'])}','Selling ${localMoney(p['priceCents'])} · Current cost ${localMoney(p['costCents'])} per unit. Your cost stays private. Compare the same pack size and include delivery.',[],icon:Icons.lock_outline),

          const SizedBox(height:10),
          TextField(key:const ValueKey('supply-search'),controller:matchText,
            maxLength: 120, readOnly: widget.sourcingProduct!=null, decoration: const InputDecoration(
              labelText:'Product or service', hintText:'e.g. Brown bread 700 g',
              counterText:'', prefixIcon:Icon(Icons.search),border:OutlineInputBorder()),
            onChanged:(_)=>update((){})),
          if (widget.sourcingProduct==null&&rows('stock').isNotEmpty) ...[
            const SizedBox(height:8),
            SingleChildScrollView(scrollDirection:Axis.horizontal,child:Row(children:[
              for (final p in rows('stock').take(12)) Padding(
                padding:const EdgeInsets.only(right:6),
                child:ActionChip(label:Text(_s(p['name'])),onPressed:(){
                  update(()=>matchText.text=_s(p['name']));
                })),
            ])),
          ],
          Wrap(spacing:6,children:[
            for (final k in const [5,10,20,30,50])
              ChoiceChip(label:Text('$k km'),selected:matchKm==k,showCheckmark:false,
                onSelected:(_){if(matchKm==k)return;update(()=>matchKm=k);unawaited(loadSupply());}),
          ]),
          FilledButton.icon(key:const ValueKey('supply-request'),icon:const Icon(Icons.request_quote_outlined),
            onPressed:busy?null:()=>requestItem(wholesale:true,item:matchText.text.trim()),
            label:const Text('Request bulk prices')),
          ...supplyResults(),
        ],
      ],
    ];
  }

  List<Widget> supplyResults() {
    if (matchLoading) return [const LinearProgressIndicator()];
    if (matchFailed) return [
      _card('Couldn’t load nearby suppliers','You can still request prices or try the search again.',
        [_btn('Retry search',loadSupply)]),
    ];
    final results = nearbySuppliers(owner:widget.owner!,shops:_rows(matchData['shops']),
      products:_rows(matchData['products']),query:matchText.text,km:matchKm,
      targetCents:widget.sourcingProduct?['costCents'] as int?);
    return [
      _heading('Nearby suppliers · ${results.length}',
          'Matches use available product names and supplier profiles. Listed prices are indicative. Request a quote for a bulk price.'),
      if (results.isEmpty)
        _empty('No matching listing in these results. Try a wider radius or request prices from nearby suppliers.'),
      for (final match in results)
        _card(_s(match.shop['name']),[
          '${match.shop['km']} km · ${_s(match.shop['area'])}',
          if (match.product case final LocalRow p) '${p['name']} · ${localMoney(p['price'])}'
          else if (_s(match.shop['tagline']).isNotEmpty) _s(match.shop['tagline'])
          else 'Confirm products and availability with the supplier.',
          if(widget.sourcingProduct?['costCents'] is int && match.product?['price'] is int)
            supplyPriceLabel(widget.sourcingProduct!['costCents'] as int,match.product!['price'] as int),

        ].join('\n'),[
          if (widget.chat != null) _btn('Chat',()=>interact(match.shop,'chat')),
          _btn('Directions',()=>interact(match.shop,'directions')),
        ]),
      if (_rows(matchData['shops']).length>=80 || _rows(matchData['products']).length>=1200)
        _empty('Only part of the nearby catalogue is shown.'),
    ];
  }
}
