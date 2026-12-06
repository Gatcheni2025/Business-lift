import 'package:flutter/material.dart';

const _forest = Color(0xFF005D4C);

/// An offering from the approved public catalogue. Never synthesise stock,
/// prices, or purchasing permissions from a directory category.
class NearbyOffer {
  final String id, name, detail, price, availability;
  final Widget? image;
  final int quantity, stock;
  final Future<int> Function()? add;
  final VoidCallback? enquire;
  const NearbyOffer({required this.id, required this.name, required this.price,
    this.detail = '', this.availability = '', this.image, this.quantity = 0,
    this.stock = 0, this.add, this.enquire});
}

class NearbyOfferData {
  final String heading, description, online, delivery, collection, payment, empty;
  final bool verified;
  final List<NearbyOffer> offers;
  final VoidCallback? basket, chat;
  const NearbyOfferData({required this.heading, required this.description,
    required this.online, required this.delivery, required this.collection,
    required this.payment, required this.empty, this.verified = false,
    this.offers = const [], this.basket, this.chat});
}

Future<void> showNearbyOffers(BuildContext context, String name,
    Future<NearbyOfferData> Function() load) async {
  await showModalBottomSheet<void>(context: context, isScrollControlled: true,
    useSafeArea: true, backgroundColor: Colors.transparent,
    builder: (_) => FractionallySizedBox(heightFactor: .88,
      child: NearbyOfferSheet(name: name, load: load)));
}

class NearbyOfferSheet extends StatefulWidget {
  final String name;
  final Future<NearbyOfferData> Function() load;
  const NearbyOfferSheet({super.key, required this.name, required this.load});
  @override
  State<NearbyOfferSheet> createState() => _NearbyOfferSheetState();
}

class _NearbyOfferSheetState extends State<NearbyOfferSheet> {
  late Future<NearbyOfferData> _data;
  final _counts = <String, int>{};
  bool _adding = false;
  @override
  void initState() {
    super.initState();
    _data = widget.load();
  }
  void _closeThen(VoidCallback action) {
    Navigator.of(context).pop();
    action();
  }
  Future<void> _add(NearbyOffer item) async {
    if (_adding || item.add == null) return;
    setState(() => _adding = true);
    try {
      final quantity = await item.add!();
      if (mounted) setState(() => _counts[item.id] = quantity);
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not add this item. Check current availability.')));
    } finally {
      if (mounted) setState(() => _adding = false);
    }
  }
  Widget _capability(IconData icon, String text) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4), child: Row(
      crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, size: 19, color: _forest), const SizedBox(width: 8),
        Expanded(child: Text(text, style: const TextStyle(fontSize: 13))),
      ]));
  Widget _offer(NearbyOffer item) {
    final count = _counts[item.id] ?? item.quantity;
    return Card(elevation: 0, margin: const EdgeInsets.only(bottom: 10),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(17),
        side: const BorderSide(color: Color(0xFFE1EAE4))),
      child: Padding(padding: const EdgeInsets.all(12), child: Row(
        crossAxisAlignment: CrossAxisAlignment.start, children: [
          ClipRRect(borderRadius: BorderRadius.circular(12),
            child: SizedBox(width: 72, height: 78, child: item.image ??
              const ColoredBox(color: Color(0xFFE8F3EB),
                child: Icon(Icons.inventory_2_outlined, color: _forest)))),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(item.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
            if (item.detail.isNotEmpty) Text(item.detail, style: const TextStyle(fontSize: 12)),
            const SizedBox(height: 5),
            Text(item.price, style: const TextStyle(color: _forest, fontWeight: FontWeight.w700)),
            if (item.availability.isNotEmpty) Text(item.availability, style: const TextStyle(fontSize: 12)),
            if (item.add != null) FilledButton.icon(
              key: ValueKey('nearby-add-' + item.id),
              onPressed: _adding || count >= item.stock ? null : () => _add(item),
              style: FilledButton.styleFrom(backgroundColor: _forest, foregroundColor: Colors.white),
              icon: const Icon(Icons.add_shopping_cart, size: 17),
              label: Text(count >= item.stock ? 'Stock limit' :
                count > 0 ? 'Add more ($count)' : 'Add')),
            if (item.enquire != null) OutlinedButton(
              key: ValueKey('nearby-enquire-' + item.id),
              onPressed: () => _closeThen(item.enquire!), child: const Text('Enquire')),
          ])),
        ])));
  }

  @override
  Widget build(BuildContext context) => Material(
    key: const ValueKey('nearby-offer-sheet'), color: const Color(0xFFF6F9F6),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
    clipBehavior: Clip.antiAlias, child: SafeArea(top: false, child: Column(children: [
      const SizedBox(height: 10),
      Container(width: 42, height: 4, decoration: BoxDecoration(
        color: const Color(0xFFBBC8C0), borderRadius: BorderRadius.circular(8))),
      Padding(padding: const EdgeInsets.fromLTRB(18, 6, 8, 4), child: Row(children: [
        Expanded(child: Text(widget.name, maxLines: 2, overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w900, color: _forest))),
        IconButton(tooltip: 'Close offerings', onPressed: () => Navigator.of(context).pop(),
          icon: const Icon(Icons.close_rounded)),
      ])),
      Expanded(child: FutureBuilder<NearbyOfferData>(future: _data, builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
            CircularProgressIndicator(), SizedBox(height: 12), Text('Checking published offerings…'),
          ]));
        }
        if (snapshot.hasError || !snapshot.hasData) {
          return Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
            const Text('The current catalogue could not be checked.'),
            TextButton(onPressed: () => setState(() { _counts.clear(); _data = widget.load(); }),
              child: const Text('Retry')),
          ]));
        }
        final data = snapshot.data!;
        return Column(children: [
          Expanded(child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 16), children: [
            if (data.verified) const Text('✓ Teyza Verified',
              style: TextStyle(color: _forest, fontWeight: FontWeight.w800)),
            if (data.description.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6),
              child: Text(data.description)),
            const SizedBox(height: 12),
            Container(padding: const EdgeInsets.all(14), decoration: BoxDecoration(
              color: const Color(0xFFE8F4EA), borderRadius: BorderRadius.circular(18)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Shopping & fulfilment', style: TextStyle(color: _forest,
                  fontSize: 16, fontWeight: FontWeight.w800)),
                _capability(Icons.shopping_bag_outlined, data.online),
                _capability(Icons.local_shipping_outlined, data.delivery),
                _capability(Icons.storefront_outlined, data.collection),
                _capability(Icons.credit_card_outlined, data.payment),
              ])),
            const SizedBox(height: 18),
            Text(data.heading, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900)),
            const SizedBox(height: 10),
            if (data.offers.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 14),
              child: Text(data.empty)),
            for (final item in data.offers) _offer(item),
          ])),
          Padding(padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
            child: Wrap(spacing: 8, runSpacing: 6, children: [
              if (data.basket != null && data.offers.any((o) => (_counts[o.id] ?? o.quantity) > 0))
                FilledButton.icon(key: const ValueKey('nearby-view-basket'),
                  onPressed: () => _closeThen(data.basket!), icon: const Icon(Icons.shopping_basket_outlined),
                  label: const Text('View basket')),
              if (data.chat != null) OutlinedButton.icon(onPressed: () => _closeThen(data.chat!),
                icon: const Icon(Icons.chat_bubble_outline), label: const Text('Chat with business')),
            ])),
        ]);
      })),
    ])));
}
