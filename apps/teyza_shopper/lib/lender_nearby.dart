import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import 'community_public_browse.dart';
import 'nearby_marketplace.dart';
import 'shopper_auth.dart';
import 'shopper_design.dart';
import 'teyza_mobile_api.dart';

const lenderPinColor = Color(0xFF5C4A3A);

String lenderDistanceLabel(LatLng from, LatLng to) {
  final km = nearbyDistanceKm(from, to);
  return km < 1 ? '${(km * 1000).round()} m away' : '${km.toStringAsFixed(1)} km away';
}

String lenderRatingLabel(double? rating, int count) =>
    rating == null || count <= 0 ? 'New' : '${rating.toStringAsFixed(1)} ($count)';

String lenderPreviewPhoto(String title) {
  final text = title.toLowerCase();
  if (text.contains('drill')) return 'assets/images/preview/drill.jpg';
  if (text.contains('bag') || text.contains('handbag')) return 'assets/images/preview/bag.jpg';
  if (text.contains('chair') || text.contains('sofa')) return 'assets/images/preview/chair.jpg';
  if (text.contains('camera') || text.contains('headphone')) return 'assets/images/preview/headphones.jpg';
  if (text.contains('shoe')) return 'assets/images/preview/shoes.jpg';
  if (text.contains('ladder') || text.contains('plumb')) return 'assets/images/preview/plumber.jpg';
  return 'assets/images/preview/drill.jpg';
}

/// Public lend rows become lender pins. Sale rows stay off the lender layer.
/// Distance is limited to the 20 km lending maximum.
List<NearbyMapBusiness> lenderMapItems(
  Iterable<Map<String, dynamic>> rows,
  LatLng center,
  int radiusKm, {
  required void Function(NearbyMapBusiness lender) onOpen,
}) {
  final limit = radiusKm.clamp(1, 20);
  final grouped = <String, List<Map<String, dynamic>>>{};
  for (final row in publicNearbyRows(rows, center, limit)) {
    if (row['kind'] != 'lend') continue;
    final key = (row['lenderId'] is String && (row['lenderId'] as String).isNotEmpty)
        ? row['lenderId'] as String
        : row['id'] as String;
    grouped.putIfAbsent(key, () => []).add(row);
  }
  final lenders = <NearbyMapBusiness>[];
  final now = DateTime.now().millisecondsSinceEpoch;
  for (final entry in grouped.entries) {
    final ends = entry.value.first['promotionEndsAt'];
    final sponsored = ends is num && ends > now;
    lenders.add(NearbyMapBusiness(
        id: 'lender-${entry.key}',
        name: (entry.value.first['lenderName'] as String?)?.trim().isNotEmpty == true
            ? entry.value.first['lenderName'] as String
            : 'Lender',
        category: 'lender',
        lender: true,
        description: entry.value.map((row) => row['title']).join(', '),
        price: 'R${((entry.value.first['cents'] as int) / 100).toStringAsFixed(2)} / day',
        address: entry.value.first['area'] as String,
        point: LatLng((entry.value.first['lat'] as num).toDouble(), (entry.value.first['lng'] as num).toDouble()),
        rating: entry.value.first['rating'] is num ? (entry.value.first['rating'] as num).toDouble() : null,
        ratingCount: entry.value.first['reviewCount'] is int ? entry.value.first['reviewCount'] as int : 0,
        onProfile: () {},
        onDirections: () {},
        offerLabel: sponsored ? 'Sponsored' : 'View lender',
      ));
  }
  lenders.sort((a, b) {
    final sponsored = (b.offerLabel == 'Sponsored' ? 1 : 0) - (a.offerLabel == 'Sponsored' ? 1 : 0);
    return sponsored != 0 ? sponsored : a.name.compareTo(b.name);
  });
  return lenders;
}

class LenderNearbyCard extends StatefulWidget {
  final NearbyMapBusiness lender;
  final LatLng center;
  final List<Map<String, dynamic>> items;
  final ShopperSession? session;
  const LenderNearbyCard({super.key, required this.lender, required this.center, required this.items, this.session});
  @override
  State<LenderNearbyCard> createState() => _LenderNearbyCardState();
}

class _LenderNearbyCardState extends State<LenderNearbyCard> {
  bool unlocked = false;
  String hint = 'Chat opens after booking & payment';
  String? bookingId;

  @override
  void initState() {
    super.initState();
    _checkChat();
  }

  Future<void> _checkChat() async {
    final session = widget.session;
    final listingId = widget.items.isEmpty ? null : widget.items.first['id'] as String?;
    if (session?.idToken == null || listingId == null) return;
    try {
      final access = await TeyzaMobileApi(session!).call('lender_chat_access', {'listingId': listingId});
      if (!mounted) return;
      setState(() {
        unlocked = access['unlocked'] == true;
        bookingId = access['bookingId'] as String?;
        hint = unlocked ? '' : (access['hint'] as String? ?? hint);
      });
    } catch (_) {
      if (mounted) setState(() => unlocked = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final lender = widget.lender;
    final featured = widget.items.isEmpty ? null : widget.items.first;
    return Material(
      key: ValueKey('lender-card-${lender.id}'),
      color: Colors.white,
      elevation: 8,
      shadowColor: const Color(0x3307382D),
      borderRadius: BorderRadius.circular(26),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
          Center(child: Container(width: 42, height: 4, decoration: BoxDecoration(color: const Color(0xFFD5E0DB), borderRadius: BorderRadius.circular(8)))),
          const SizedBox(height: 10),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(18),
              child: Image.asset(
                lenderPreviewPhoto(featured == null ? lender.description : '${featured['title']}'),
                width: 72, height: 72, fit: BoxFit.cover),
            ),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(lender.offerLabel == 'Sponsored' ? 'Sponsored' : 'Lender nearby',
                  style: const TextStyle(fontFamily: 'PT Sans', color: lenderPinColor, fontWeight: FontWeight.w800, fontSize: 11, letterSpacing: 0.3)),
              Text(lender.name, maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontFamily: 'PT Sans', fontWeight: FontWeight.w800, fontSize: 20)),
              const SizedBox(height: 2),
              Row(children: [
                Flexible(child: Text(lenderDistanceLabel(widget.center, lender.point),
                    style: const TextStyle(fontFamily: 'PT Sans', color: TeyzaDesign.muted, fontSize: 13))),
                const SizedBox(width: 6),
                if (lender.rating != null && lender.ratingCount > 0) ...[
                  const Icon(Icons.star_rounded, size: 15, color: Color(0xFFC48A12)),
                  const SizedBox(width: 2),
                ],
                Text(lenderRatingLabel(lender.rating, lender.ratingCount),
                    style: const TextStyle(fontFamily: 'PT Sans', color: TeyzaDesign.muted, fontSize: 13)),
              ]),
              if (featured != null) Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text('R${((featured['cents'] as int) / 100).toStringAsFixed(2)} / day',
                    style: const TextStyle(fontFamily: 'PT Sans', fontWeight: FontWeight.w800, fontSize: 18, color: TeyzaDesign.forest)),
              ),
            ])),
          ]),
          const SizedBox(height: 10),
          for (final item in widget.items.take(3))
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(10),
                  child: Image.asset(lenderPreviewPhoto('${item['title']}'), width: 36, height: 36, fit: BoxFit.cover),
                ),
                const SizedBox(width: 8),
                Expanded(child: Text(item['title'] as String, maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontFamily: 'PT Sans', fontWeight: FontWeight.w700))),
                Text('R${((item['cents'] as int) / 100).toStringAsFixed(2)} / day',
                    style: const TextStyle(fontFamily: 'PT Sans', fontWeight: FontWeight.w800, color: TeyzaDesign.forest)),
              ]),
            ),
          const SizedBox(height: 4),
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              key: ValueKey('lender-chat-${lender.id}'),
              onPressed: unlocked && bookingId != null && widget.session != null
                  ? () => Navigator.push<void>(context, MaterialPageRoute(builder: (_) => LenderChatPage(
                        session: widget.session!, bookingId: bookingId!, title: lender.name)))
                  : null,
              icon: Icon(unlocked ? Icons.chat_bubble_outline : Icons.lock_outline),
              label: Text(unlocked ? 'Chat' : 'Chat opens after booking & payment',
                  style: const TextStyle(fontFamily: 'PT Sans', fontWeight: FontWeight.w700)),
            ),
          ),
        ]),
      ),
    );
  }
}

class LenderChatPage extends StatefulWidget {
  final ShopperSession session;
  final String bookingId, title;
  const LenderChatPage({super.key, required this.session, required this.bookingId, required this.title});
  @override
  State<LenderChatPage> createState() => _LenderChatPageState();
}

class _LenderChatPageState extends State<LenderChatPage> {
  final input = TextEditingController();
  List<Map<String, dynamic>> messages = [];
  String? error;
  bool sending = false;

  @override
  void initState() {
    super.initState();
    _open();
  }

  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  Future<void> _open() async {
    try {
      final api = TeyzaMobileApi(widget.session);
      final opened = await api.call('lender_chat_open', {'bookingId': widget.bookingId});
      final read = await api.call('lender_chat_read', {'threadId': opened['threadId']});
      if (mounted) setState(() => messages = (read['messages'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    }
  }

  Future<void> _send() async {
    final text = input.text.trim();
    if (text.isEmpty || sending) return;
    setState(() => sending = true);
    try {
      final read = await TeyzaMobileApi(widget.session).call('lender_chat_send', {
        'threadId': widget.bookingId,
        'messageId': 'm${DateTime.now().microsecondsSinceEpoch}',
        'message': text,
      });
      if (mounted) {
        input.clear();
        setState(() => messages = (read['messages'] as List).cast<Map<String, dynamic>>());
      }
    } catch (e) {
      if (mounted) setState(() => error = 'Chat opens after booking & payment');
    } finally {
      if (mounted) setState(() => sending = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.title)),
        body: Column(children: [
          const Padding(
            padding: EdgeInsets.all(12),
            child: Text('This chat stays open after the booking ends, for follow-ups and returns.'),
          ),
          if (error != null) Text(error!, style: const TextStyle(color: Color(0xFF9A3412))),
          Expanded(child: ListView(padding: const EdgeInsets.all(12), children: [
            for (final message in messages)
              Align(
                alignment: message['senderUid'] == widget.session.userId ? Alignment.centerRight : Alignment.centerLeft,
                child: Container(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  decoration: BoxDecoration(color: TeyzaDesign.softMint, borderRadius: BorderRadius.circular(14)),
                  child: Text('${message['text'] ?? ''}'),
                ),
              ),
          ])),
          SafeArea(child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            child: Row(children: [
              Expanded(child: TextField(controller: input, decoration: const InputDecoration(hintText: 'Message'))),
              IconButton(onPressed: sending ? null : _send, icon: const Icon(Icons.send_rounded)),
            ]),
          )),
        ]),
      );
}
