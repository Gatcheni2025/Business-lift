import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'lender_nearby.dart';
import 'shopper_auth.dart';
import 'shopper_design.dart';
import 'teyza_mobile_api.dart';

class LenderBookingsPage extends StatefulWidget {
  final ShopperSession session;
  final bool asLender;
  final TeyzaMobileApi? api;
  const LenderBookingsPage({super.key, required this.session, this.asLender = false, this.api});
  @override
  State<LenderBookingsPage> createState() => _LenderBookingsPageState();
}

class _LenderBookingsPageState extends State<LenderBookingsPage> {
  List<Map<String, dynamic>> bookings = [];
  String? error;
  bool loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() { loading = true; error = null; });
    try {
      final result = await (widget.api ?? TeyzaMobileApi(widget.session)).call('lender_booking_list', {'asLender': widget.asLender});
      if (mounted) setState(() => bookings = (result['bookings'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (mounted) setState(() => error = 'Bookings could not be loaded.');
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          backgroundColor: Colors.white,
          foregroundColor: TeyzaDesign.ink,
          elevation: 0,
          title: Text(widget.asLender ? 'Lending bookings' : 'Your rentals'),
        ),
        body: loading
            ? const Center(child: CircularProgressIndicator())
            : ListView(padding: const EdgeInsets.all(16), children: [
                if (error != null) Text(error!),
                if (bookings.isEmpty) const Text('No rental bookings yet.'),
                for (final booking in bookings) _BookingCard(
                  session: widget.session,
                  api: widget.api,
                  booking: booking,
                  asLender: widget.asLender,
                  onChanged: _load,
                ),
              ]),
      );
}

String _invoiceLine(Map<String, dynamic> invoice) {
  String money(Object? cents) => 'R${(((cents as num?) ?? 0) / 100).toStringAsFixed(2)}';
  if (invoice['kind'] == 'extension') {
    return 'Invoice ${invoice['number']}: extension ${money(invoice['extraRentalCents'] ?? invoice['amountCents'])}'
        ' + 12% ${money(invoice['transactionFeeCents'])} · R15 not charged again';
  }
  return 'Invoice ${invoice['number']}: rental ${money(invoice['rentalCents'] ?? invoice['amountCents'])}'
      '${(invoice['deliveryCents'] as num? ?? 0) > 0 ? ' + delivery ${money(invoice['deliveryCents'])}' : ''}'
      ' + 12% ${money(invoice['transactionFeeCents'])}'
      ' · R15 from lender payout ${money(invoice['serviceFeeCents'] ?? 1500)}'
      ' · deposit ${money(invoice['depositCents'])}';
}

class _BookingCard extends StatelessWidget {
  final ShopperSession session;
  final TeyzaMobileApi? api;
  final Map<String, dynamic> booking;
  final bool asLender;
  final VoidCallback onChanged;
  const _BookingCard({required this.session, this.api, required this.booking, required this.asLender, required this.onChanged});

  List<Map<String, dynamic>> get extensions =>
      (booking['extensions'] as List?)?.whereType<Map>().map((row) => Map<String, dynamic>.from(row)).toList() ?? const [];

  @override
  Widget build(BuildContext context) {
    final active = booking['status'] != 'completed' && booking['status'] != 'cancelled';
    final pending = extensions.where((row) => row['status'] == 'pending').toList();
    final approved = extensions.where((row) => row['status'] == 'approved').toList();
    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(24), boxShadow: TeyzaDesign.cardShadows),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            ClipRRect(borderRadius: BorderRadius.circular(16), child: Image.asset('assets/images/preview/drill.jpg', width: 64, height: 64, fit: BoxFit.cover)),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${booking['listingTitle'] ?? 'Rental'}', style: const TextStyle(fontFamily: 'PT Sans', fontSize: 20, fontWeight: FontWeight.w800)),
              Text('${booking['startDate'] ?? ''} → ${booking['endDate'] ?? ''}', style: const TextStyle(fontFamily: 'PT Sans', color: TeyzaDesign.muted)),
              Text('${booking['status'] ?? ''}', style: const TextStyle(fontFamily: 'PT Sans', color: TeyzaDesign.forest, fontWeight: FontWeight.w700)),
            ])),
          ]),
          const SizedBox(height: 10),
          if (booking['dailyRateCents'] is num)
            Text('R${(((booking['dailyRateCents'] as num) / 100)).toStringAsFixed(2)} / day${booking['days'] is num ? ' · ${booking['days']} days' : ''}',
              style: const TextStyle(fontFamily: 'PT Sans', fontWeight: FontWeight.w800, fontSize: 16)),
          if (booking['invoices'] is List)
            for (final invoice in (booking['invoices'] as List).whereType<Map>())
              Padding(padding: const EdgeInsets.only(top: 4), child: Text(_invoiceLine(Map<String, dynamic>.from(invoice)), style: const TextStyle(fontFamily: 'PT Sans', height: 1.35))),
          const SizedBox(height: 8),
          const Text('Extension history', style: TextStyle(fontFamily: 'PT Sans', fontWeight: FontWeight.w800)),
          if (extensions.isEmpty) const Text('No extensions yet.', style: TextStyle(fontFamily: 'PT Sans', color: TeyzaDesign.muted)),
          for (final row in extensions)
            Text('${row['newEndDate']} · ${row['status']} · R${(((row['extraCents'] as num?) ?? 0) / 100).toStringAsFixed(2)}'),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (!asLender && active)
              FilledButton(
                key: ValueKey('extend-booking-${booking['id']}'),
                onPressed: () => _extend(context),
                child: const Text('Extend booking'),
              ),
            if (asLender && pending.isNotEmpty) ...[
              FilledButton(onPressed: () => _decide(pending.first['id'] as String, 'approve'), child: const Text('Approve extension')),
              OutlinedButton(onPressed: () => _decide(pending.first['id'] as String, 'decline'), child: const Text('Decline')),
            ],
            if (!asLender && approved.isNotEmpty)
              FilledButton(onPressed: () => _pay(approved.first['id'] as String), child: const Text('Pay extension')),
            if (booking['paymentStatus'] == 'paid' || booking['paymentStatus'] == 'test_paid')
              OutlinedButton(
                onPressed: () => Navigator.push<void>(context, MaterialPageRoute(builder: (_) => LenderChatPage(
                  session: session, bookingId: booking['id'] as String, title: '${booking['listingTitle'] ?? 'Rental'}'))),
                child: const Text('Chat'),
              ),
          ]),
        ]),
    );
  }

  Future<void> _extend(BuildContext context) async {
    final current = DateTime.tryParse('${booking['endDate']}T00:00:00') ?? DateTime.now();
    final picked = await showDatePicker(
      context: context,
      firstDate: current.add(const Duration(days: 1)),
      lastDate: DateTime(current.year + 10, current.month, current.day),
      initialDate: current.add(const Duration(days: 1)),
    );
    if (picked == null || !context.mounted) return;
    final newEnd = picked.toIso8601String().substring(0, 10);
    try {
      final quote = await (api ?? TeyzaMobileApi(session)).call('lender_extension_quote', {
        'bookingId': booking['id'],
        'newEndDate': newEnd,
      });
      if (!context.mounted) return;
      final send = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
        title: const Text('Extend booking'),
        content: Text('New end date $newEnd\n'
            'Extra ${quote['extraDays']} day(s) at R${(((quote['dailyRateCents'] as num?) ?? 0) / 100).toStringAsFixed(2)} / day.\n'
            'Extra rental R${(((quote['extraRentalCents'] as num?) ?? quote['extraCents'] ?? 0) / 100).toStringAsFixed(2)}\n'
            '12% transaction fee R${(((quote['transactionFeeCents'] as num?) ?? 0) / 100).toStringAsFixed(2)}\n'
            'Total R${(((quote['extraCents'] as num?) ?? 0) / 100).toStringAsFixed(2)}\n'
            'The R15 fee and delivery are not charged again.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Send to lender')),
        ],
      ));
      if (send == true) {
        await (api ?? TeyzaMobileApi(session)).call('lender_extension_request', {'bookingId': booking['id'], 'newEndDate': newEnd});
        onChanged();
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _decide(String extensionId, String decision) async {
    await (api ?? TeyzaMobileApi(session)).call('lender_extension_decide', {
      'bookingId': booking['id'], 'extensionId': extensionId, 'decision': decision,
    });
    onChanged();
  }

  Future<void> _pay(String extensionId) async {
    final client = api ?? TeyzaMobileApi(session);
    final checkout = await client.call('lender_extension_checkout', {'bookingId': booking['id'], 'extensionId': extensionId});
    final url = Uri.tryParse('${checkout['checkoutUrl']}');
    if (url != null) await launchUrl(url, mode: LaunchMode.externalApplication);
    await client.call('lender_extension_verify', {'bookingId': booking['id'], 'extensionId': extensionId});
    onChanged();
  }
}
