import 'live_market_policy.dart';
import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:latlong2/latlong.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:video_player/video_player.dart';
import 'shopper_auth.dart';
import 'local_benefits_api.dart';
import 'supply_matching.dart';

part 'local_benefits_forms.dart';
part 'local_benefits_shopper.dart';
part 'local_benefits_seller.dart';
part 'local_benefits_wholesale.dart';

const _forest = Color(0xff084c48),
    _lime = Color(0xffddf198),
    _muted = Color(0xff526863);
String _s(dynamic v, [String fallback = '']) =>
    v == null || v.toString().isEmpty ? fallback : v.toString();
List<LocalRow> _rows(dynamic a) =>
    a is List ? a.whereType<LocalRow>().toList() : [];
String _time(dynamic text) {
  final t = DateTime.tryParse(_s(text));
  if (t == null) return '—';
  final d = saTime(t);
  return '${d.day} ${const ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.month - 1]} ${d.year} · ${_hhmm(d.hour * 60 + d.minute)}';
}

String _hhmm(int n) =>
    '${(n ~/ 60).toString().padLeft(2, '0')}:${(n % 60).toString().padLeft(2, '0')}';
bool _future(dynamic t) =>
    DateTime.tryParse(_s(t))?.isAfter(DateTime.now()) ?? false;
Widget _heading(String title, [String? detail]) => Padding(
  padding: const EdgeInsets.fromLTRB(2, 16, 2, 10),
  child: Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        title,
        style: const TextStyle(
          fontWeight: FontWeight.w800,
          fontSize: 20,
          color: _forest,
        ),
      ),
      if (detail != null)
        Text(detail, style: const TextStyle(color: _muted, height: 1.4)),
    ],
  ),
);
Widget _card(
  String title,
  String detail,
  List<Widget> actions, {
  IconData icon = Icons.storefront_outlined,
  Widget? body,
  Color background = Colors.white,
}) => Container(
  margin: const EdgeInsets.only(bottom: 10),
  padding: const EdgeInsets.all(15),
  decoration: BoxDecoration(
    color: background,
    borderRadius: BorderRadius.circular(19),
    border: Border.all(color: const Color(0xffdfeae4)),
  ),
  child: Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          CircleAvatar(
            radius: 20,
            backgroundColor: const Color(0xffe6f3ec),
            foregroundColor: _forest,
            child: Icon(icon, size: 21),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 16,
                    height: 1.25,
                    color: _forest,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (detail.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      detail,
                      style: const TextStyle(height: 1.4, color: _muted),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
      if (body != null)
        Padding(padding: const EdgeInsets.only(top: 12), child: body),
      if (actions.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Wrap(spacing: 8, runSpacing: 4, children: actions),
        ),
    ],
  ),
);
Widget _btn(String label, VoidCallback onTap, {bool primary = false}) =>
    FilledButton(
      style: FilledButton.styleFrom(
        backgroundColor: primary ? _forest : const Color(0xffedf5ef),
        foregroundColor: primary ? Colors.white : _forest,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      ),
      onPressed: onTap,
      child: Text(label, textAlign: TextAlign.center),
    );
Widget _empty(String text) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 22, horizontal: 10),
  child: Text(
    text,
    textAlign: TextAlign.center,
    style: const TextStyle(color: _muted, height: 1.5),
  ),
);

class LocalBenefits extends StatefulWidget {
  final ShopperSession session;
  final LatLng? centre;
  final String? owner;
  final int km;
  final bool prices;
  final String? initialTab;
  final LocalRow? sourcingProduct;
  final bool initialSupplying;
  final String area;
  final LocalRequest? request;
  final void Function(String id, String name, LatLng point)? buy;
  final Future<void> Function(String id, String name)? chat;
  final VoidCallback? products;
  final ValueChanged<List<LocalRow>>? onPlaces;
  final ValueChanged<String>? onShowShop, onPickAction;
  final VoidCallback? onClearShop;
  final String? selectedShop;
  const LocalBenefits({
    super.key,
    required this.session,
    this.owner,
    this.centre,
    this.km = 3,
    this.area = '',
    this.prices = false,
    this.initialTab,
    this.sourcingProduct,
    this.initialSupplying=false,
    this.buy,
    this.chat,
    this.request,
    this.products,
    this.onPlaces,
    this.onShowShop,
    this.selectedShop,
    this.onPickAction,
    this.onClearShop,
  });
  @override
  State<LocalBenefits> createState() => _LocalState();
}

class _LocalState extends State<LocalBenefits> with WidgetsBindingObserver {
  late final String? uid = widget.session.userId;
  late final LocalRequest api = widget.request ?? LocalApi(widget.session).call;
  bool get owner => widget.owner != null;
  bool get valid =>
      uid != null &&
      uid == widget.session.userId &&
      widget.session.idToken != null &&
      !widget.session.anonymousShopper;
  String tab = '', search = '', query = '';
  bool supplying = false, matchLoading = false, matchFailed = false;
  int matchVersion = 0, matchKm = 20;
  final matchText = TextEditingController();
  LocalRow matchData = {};
  int radius = 3;
  bool busy = false, openOnly = false, loaded = false;
  Timer? tick;
  String? error;
  LocalRow data = {}, near = {};
  bool get embedded => widget.onPlaces != null;
  List<LocalRow> viewRows(List<LocalRow> list, String key) {
    final id = widget.selectedShop;
    if (id == null) return list;
    if (key == 'shops' || key == 'favs')
      return list.where((r) => r['id'] == id).toList();
    if (key == 'requests')
      return list
          .where(
            (r) => _rows(
              data['quotes'],
            ).any((q) => q['shop'] == id && q['request'] == r['id']),
          )
          .toList();
    return list.where((r) => r['shop'] == null || r['shop'] == id).toList();
  }

  List<LocalRow> rows(String key) => viewRows(_rows(data[key]), key);
  List<LocalRow> nearby(String key) => viewRows(_rows(near[key]), key);
  List<LocalRow> places() {
    final all = <String, LocalRow>{};
    for (final s in [..._rows(near['shops']), ..._rows(data['favs'])]) {
      if (s['id'] is String && s['lat'] is num && s['lon'] is num)
        all[s['id']] = s;
    }
    final ids = <String>{};
    void include(List<LocalRow> list) {
      for (final r in list) {
        if (r['shop'] is String) ids.add(r['shop']);
      }
    }

    switch (tab) {
      case 'Today':
        include(_rows(near['feed']));
        break;
      case 'Find it for me':
        for (final q in _rows(data['quotes'])) {
          if (q['shop'] is String && q['lat'] is num && q['lon'] is num) {
            all[q['shop']] = {...q, 'id': q['shop']};
            ids.add(q['shop']);
          }
        }
        break;
      case 'Bookings':
        include(_rows(near['slots']));
        include(_rows(data['bookings']));
        break;
      case 'Alerts':
        include(_rows(data['watches']));
        include(_rows(data['notices']));
        include(
          _rows(near['products']).where((p) => p['available'] != true).toList(),
        );
        for (final s in _rows(data['favs'])) {
          if (s['id'] is String) ids.add(s['id']);
        }
        break;
      case 'Rewards':
        include(_rows(data['cards']));
        include(_rows(data['vouchers']));
        include(_rows(near['cards']));
        include(
          _rows(near['feed']).where((p) => p['kind'] == 'birthday').toList(),
        );
        break;
      case 'Receipts':
        include(_rows(data['receipts']));
        break;
      default:
        for (final s in _rows(near['shops'])) {
          if (s['id'] is String) ids.add(s['id']);
        }
    }
    return [
      for (final id in ids)
        if (all.containsKey(id)) all[id]!,
    ];
  }

  List<Widget> mapButton(dynamic id) {
    if (!embedded ||
        id is! String ||
        widget.onShowShop == null ||
        id == widget.selectedShop ||
        !places().any((s) => s['id'] == id))
      return [];
    return [_btn('Show on map', () => widget.onShowShop!(id))];
  }

  List<String> get tabs => owner
      ? [
          'Overview',
          'Requests',
          'Publish',
          'Appointments',
          'Loyalty',
          'Customers',
          'Wholesale',
          'Reviews',
          'Business page',
        ]
      : [
          'Today',
          'Find it for me',
          'Prices',
          'Businesses',
          'Bookings',
          'Alerts',
          'Rewards',
          'Receipts',
        ];
  LocalRow shop(dynamic key) =>
      nearby('shops').where((x) => x['id'] == key).firstOrNull ??
      rows('favs').where((x) => x['id'] == key).firstOrNull ??
      {};
  LocalRow get location => {
    'lat': widget.centre?.latitude,
    'lon': widget.centre?.longitude,
    'km': radius,
    'search': search,
  };
  @override
  void initState() {
    super.initState();
    radius = widget.km;
    supplying=widget.initialSupplying;
    if(widget.sourcingProduct!=null)matchText.text=_s(widget.sourcingProduct!['name']);
    tab = tabs.contains(widget.initialTab)
        ? widget.initialTab!
        : widget.prices && !owner
        ? 'Prices'
        : tabs.first;
    if (!embedded && tab != tabs.first) revealTab();
    widget.session.addListener(sessionChange);
    WidgetsBinding.instance.addObserver(this);
    tick = Timer.periodic(const Duration(minutes: 1), (_) {
      if (mounted &&
          valid &&
          !busy &&
          ModalRoute.of(context)?.isCurrent == true)
        unawaited(refresh(quiet: true));
    });
    unawaited(refresh());
  }

  void sessionChange() {
    if (mounted && !valid)
      setState(() {
        data = {};
        near = {};
        loaded = false;
        matchVersion++;
        matchData = {};
        matchText.clear();
      });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted && valid && !busy)
      unawaited(refresh(quiet: true));
  }

  @override
  void dispose() {
    matchText.dispose();
    tick?.cancel();
    widget.session.removeListener(sessionChange);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<LocalRow> send(String action, [LocalRow d = const {}]) async {
    if (!valid || !mounted) throw StateError('Your account changed.');
    final r = await api(action, {...d, if (owner) 'owner': widget.owner});
    if (!valid || !mounted) throw StateError('Reopen Local.');
    return r;
  }

  Future<void> refresh({bool quiet = false}) async {
    if (busy || !valid || !mounted) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final result = await Future.wait([
        send(owner ? 'seller' : 'mine'),
        if (!owner && widget.centre != null) send('near', location),
      ]);
      if (owner && result.first['info'] != null && result.first['info']?['id'] != widget.owner) {
        throw StateError('Reopen the correct business to continue.');
      }
      if (mounted && valid)
        setState(() {
          data = result.first;
          near = result.length > 1 ? shopperNearby(result.last) : {};
          loaded = true;
        });
      if (owner && tab == 'Wholesale' && !supplying) unawaited(loadSupply());
    } catch (e) {
      if (mounted && valid)
        setState(() {
          error = message(e);
          if (owner) {
            matchVersion++;
            matchData = {};
            matchLoading = false;
          }
          if (!quiet || owner) {
            loaded = false;
            near = {};
            data = {};
          }
        });
    } finally {
      if (mounted) {
        setState(() => busy = false);
        if (valid && embedded) widget.onPlaces!(places());
      }
    }
  }

  String message(Object e) => e is StateError
      ? e.message.toString()
      : 'Local services are temporarily unavailable. Please refresh.';
  void toast(String text) {
    if (mounted)
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(text)));
  }

  Future<LocalRow?> mutate(
    String action,
    LocalRow values, [
    String? notice,
  ]) async {
    if (busy || !mounted || !valid) return null;
    setState(() => busy = true);
    LocalRow? r;
    try {
      r = await send(action, values);
      if (notice != null) toast(notice);
    } catch (e) {
      toast(message(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
    if (r != null && mounted) await refresh();
    return r;
  }

  Future<void> confirm(
    String title,
    String detail,
    String action,
    LocalRow d,
  ) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(detail),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Go back'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    if (ok == true && mounted) await mutate(action, d, 'Updated');
  }

  Future<void> copy(String value) async {
    await Clipboard.setData(ClipboardData(text: value));
    toast('Copied');
  }

  Future<void> showCode(String title, String value, String info) async {
    if (!mounted || !valid) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SizedBox(
                width: 210,
                height: 210,
                child: QrImageView(data: value, backgroundColor: Colors.white),
              ),
              SelectableText(value),
              Text(info),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => copy(value), child: const Text('Copy')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Done'),
          ),
        ],
      ),
    );
  }

  void update(VoidCallback change) {
    if (mounted) setState(change);
  }

  final activeTab = GlobalKey();
  void revealTab() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final context = activeTab.currentContext;
      if (mounted && context != null) {
        Scrollable.ensureVisible(context, alignment: .5);
      }
    });
  }

  void switchTo(String next) {
    if (embedded) {
      widget.onPickAction!(next);
      return;
    }
    setState(() {
      tab = next;
      revealTab();
      query = '';
    });
    if (owner && next == 'Wholesale' && !supplying && loaded) unawaited(loadSupply());
  }

  Future<void> requestItem({bool wholesale = false, String item = '', LocalRow? repeat}) async {
    final f = await form(
      wholesale ? 'Request a bulk quote' : 'Find it for me',
      [
        if (!wholesale)
          _F('topic', 'Looking for', options: ['Product', 'Service']),
        _F(
          'title',
          'What do you need?',
          hint: 'Include the size or service details',
          initial: _s(repeat?['title'], item),
          max: 160,
        ),
        _F('qty', 'Quantity', kind: 'number', initial: _s(repeat?['qty'], '1')),
        _F('budget', wholesale ? 'Budget visible to suppliers (R, optional)' : 'Total budget in rand', kind: 'money', optional: true),
        _F(
          'method',
          'Fulfilment',
          initial: _s(repeat?['method']),
          options: ['Collect', 'Delivery', 'At business', 'On site'],
        ),
        _F(
          'km',
          'Search radius in km',
          options: ['1', '3', '5', '10', '20', '30', '50'],
          initial: wholesale ? '$matchKm' : '$radius',
        ),
      ],
      'Send request',
      note: wholesale
          ? 'Send to up to 50 opted-in suppliers around your business for 48 hours. This includes suppliers without a catalogue match. Leave out contact details and private costs.'
          : 'Active for 48 hours. Businesses see your request and approximate distance. Leave out contact details.',
    );
    if (f == null) return;
    final r = await mutate('request', {
      ...f,
      'topic': wholesale ? 'wholesale' : _s(f['topic']).toLowerCase(),
      'km': int.parse(f['km'] as String),
    });
    if (r != null) toast(wholesale ? 'Request sent to ${r['count']} nearby suppliers' :
        'Sent to ${r['count']} nearby businesses');
  }

  List<Widget> myRequests() {
    return [
      for (final r in rows('requests')) ...[
        _card(
          _s(r['title']),
          "${r['qty']} × · ${r['method']} · ${r['live'] == true
              ? 'Until ${_time(r['expires'])}'
              : r['selected'] != null
              ? 'Quote selected'
              : 'Closed'}",
          [
            if (owner && r['live'] != true)
              _btn('Request again', () => requestItem(wholesale: true, repeat: r)),
            if (owner && rows('quotes').any((q) => q['request'] == r['id']))
              _btn('Compare costs', () => compareSupply(r)),
            if (r['live'] == true)
              _btn(
                'Close request',
                () => confirm(
                  'Close request?',
                  'No further offers will be accepted.',
                  'close',
                  {'id': r['id']},
                ),
              ),
          ],
          icon: Icons.request_quote_outlined,
          body: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (!rows('quotes').any((x) => x['request'] == r['id']))
                const Text('No offers yet.'),
              for (final x in rows(
                'quotes',
              ).where((x) => x['request'] == r['id'])) ...[
                const Divider(),
                Text(
                  "${x['name']} · ${x['km']} km · ${localMoney(x['amount'])}",
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
                if (owner && r['qty'] is int && r['qty'] > 0 && x['amount'] is int)
                  Text('Average ${localMoney(x['amount'] / r['qty'])} per unit'),
                Text(_s(x['details'])),
                if (x['invoiced'] != null)
                  SelectableText(
                    "Invoice ${x['id']}\n${_time(x['invoiced'])} · ${r['title']} × ${r['qty']}\nTotal due ${localMoney(x['amount'])}",
                  ),
                Wrap(
                  spacing: 6,
                  children: [
                    if (r['live'] == true)
                      _btn(
                        'Choose quote',
                        () => confirm(
                          'Choose this quote?',
                          'Closes the other offers. Agree payment separately with the business.',
                          'select',
                          {'id': r['id'], 'quote': x['id']},
                        ),
                        primary: true,
                      ),
                    if (x['lat'] is num && x['lon'] is num)
                      ...mapButton(x['shop']),
                    if (x['lat'] is num && x['lon'] is num)
                      _btn(
                        'Directions',
                        () => interact({...x, 'id': x['shop']}, 'directions'),
                      ),
                    if (widget.chat != null)
                      _btn(
                        'Chat',
                        () => widget.chat!(_s(x['shop']), _s(x['name'])),
                      ),
                    if (r['selected'] == x['id'] && x['invoiced'] == null)
                      const Text('Selected · awaiting invoice'),
                  ],
                ),
              ],
            ],
          ),
        ),
      ],
    ];
  }

  @override
  Widget build(BuildContext context) {
    if (!valid)
      return Scaffold(
        appBar: AppBar(),
        body: const Center(child: Text('Sign in again to open Local.')),
      );
    if (embedded) {
      final selected = widget.selectedShop;
      final place = selected == null
          ? null
          : places().where((s) => s['id'] == selected).firstOrNull;
      return Column(
        children: [
          if (busy) const LinearProgressIndicator(minHeight: 3),
          if (place != null)
            SizedBox(
              height: 42,
              child: Row(
                children: [
                  const SizedBox(width: 12),
                  const Icon(Icons.place, color: _forest),
                  Expanded(
                    child: Text(
                      _s(place['name']),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                  TextButton(
                    onPressed: widget.onClearShop,
                    child: const Text('Show all'),
                  ),
                ],
              ),
            ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: refresh,
              child: ListView(
                key: ValueKey(selected),
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(14, 0, 14, 18),
                children: [
                  if (error != null)
                    _card('Couldn’t refresh', error!, [
                      _btn('Try again', refresh),
                    ]),
                  if (loaded) ...shopper(),
                  if (busy && !loaded) _empty('Loading…'),
                ],
              ),
            ),
          ),
        ],
      );
    }
    return Scaffold(
      backgroundColor: const Color(0xfff4f7f2),
      appBar: AppBar(
        backgroundColor: _forest,
        foregroundColor: Colors.white,
        title: Text(owner ? 'Manage shop' : 'Shopping'),
        actions: [
          IconButton(
            tooltip: 'Refresh',
            onPressed: busy ? null : refresh,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            ColoredBox(
              color: _forest,
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(14, 0, 14, 13),
                child: Row(
                  children: [
                    for (final t in tabs)
                      Padding(
                        padding: const EdgeInsets.only(right: 7),
                        child: ChoiceChip(
                          key: ValueKey('local-$t'),
                          label: Text(t, key: tab == t ? activeTab : null),
                          selected: tab == t,
                          showCheckmark: false,
                          backgroundColor: const Color(0xff23615c),
                          selectedColor: _lime,
                          side: BorderSide.none,
                          labelStyle: TextStyle(
                            color: tab == t ? _forest : Colors.white,
                            fontWeight: FontWeight.bold,
                          ),
                          onSelected: (_) => switchTo(t),
                        ),
                      ),
                  ],
                ),
              ),
            ),
            if (busy) const LinearProgressIndicator(minHeight: 3),
            Expanded(
              child: RefreshIndicator(
                onRefresh: refresh,
                child: ListView(
                  key: ValueKey(tab),
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 36),
                  children: [
                    if (error != null)
                      _card('Couldn’t refresh', error!, [
                        _btn('Try again', refresh),
                      ], icon: Icons.cloud_off),
                    if (loaded) ...(owner ? seller() : shopper()),
                    if (owner && tab == 'Wholesale' && loaded && info.isEmpty)
                      _empty('Confirm your map location and active listing on the dashboard.'),
                    if (busy && !loaded)
                      _empty('Loading your local businesses…'),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
