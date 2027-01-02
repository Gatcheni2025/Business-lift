import 'package:flutter/material.dart';
import 'shopper_auth.dart';
import 'teyza_mobile_api.dart';

/// Month view of lender-blocked dates and already-booked dates.
class LenderAvailabilityCalendar extends StatefulWidget {
  final String listingId;
  final ShopperSession? session;
  final bool lenderCanEdit;
  const LenderAvailabilityCalendar({super.key, required this.listingId, this.session, this.lenderCanEdit = false});
  @override
  State<LenderAvailabilityCalendar> createState() => _LenderAvailabilityCalendarState();
}

class _LenderAvailabilityCalendarState extends State<LenderAvailabilityCalendar> {
  DateTime month = DateTime(DateTime.now().year, DateTime.now().month);
  Set<String> blocked = {};
  Set<String> booked = {};
  String? error;

  String keyFor(DateTime day) =>
      '${day.year.toString().padLeft(4, '0')}-${day.month.toString().padLeft(2, '0')}-${day.day.toString().padLeft(2, '0')}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final session = widget.session;
    if (session == null) return;
    try {
      final result = await TeyzaMobileApi(session).call('lender_availability', {'listingId': widget.listingId});
      final nextBlocked = {...((result['blockedDates'] as List?) ?? const []).whereType<String>()};
      final nextBooked = <String>{};
      for (final row in (result['booked'] as List?) ?? const []) {
        if (row is! Map) continue;
        final start = DateTime.tryParse('${row['startDate']}T00:00:00Z');
        final end = DateTime.tryParse('${row['endDate']}T00:00:00Z');
        if (start == null || end == null) continue;
        for (var day = start; !day.isAfter(end); day = day.add(const Duration(days: 1))) {
          nextBooked.add(keyFor(day));
        }
      }
      if (mounted) setState(() { blocked = nextBlocked; booked = nextBooked; error = null; });
    } catch (_) {
      if (mounted) setState(() => error = 'Availability could not be loaded.');
    }
  }

  Future<void> _toggle(DateTime day) async {
    if (!widget.lenderCanEdit || widget.session == null) return;
    final key = keyFor(day);
    if (booked.contains(key)) return;
    await TeyzaMobileApi(widget.session!).call('lender_calendar_block', {
      'listingId': widget.listingId,
      'date': key,
      'blocked': !blocked.contains(key),
    });
    await _load();
  }

  Future<void> _blockRange() async {
    final session = widget.session;
    if (!widget.lenderCanEdit || session == null) return;
    final now = DateTime.now();
    final range = await showDateRangePicker(context: context, firstDate: DateTime(now.year, now.month, now.day), lastDate: DateTime(now.year + 10));
    if (range == null) return;
    await TeyzaMobileApi(session).call('lender_calendar_block', {
      'listingId': widget.listingId,
      'startDate': keyFor(range.start),
      'endDate': keyFor(range.end),
      'blocked': true,
    });
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final first = DateTime(month.year, month.month, 1);
    final days = DateTime(month.year, month.month + 1, 0).day;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        IconButton(onPressed: () => setState(() => month = DateTime(month.year, month.month - 1)), icon: const Icon(Icons.chevron_left)),
        Expanded(child: Text('${month.year}-${month.month.toString().padLeft(2, '0')}', textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w800))),
        IconButton(onPressed: () => setState(() => month = DateTime(month.year, month.month + 1)), icon: const Icon(Icons.chevron_right)),
      ]),
      if (error != null) Text(error!),
      Wrap(spacing: 4, runSpacing: 4, children: [
        for (var day = 1; day <= days; day++)
          Builder(builder: (context) {
            final date = DateTime(month.year, month.month, day);
            final key = keyFor(date);
            final closed = blocked.contains(key) || booked.contains(key);
            return InkWell(
              onTap: widget.lenderCanEdit ? () => _toggle(date) : null,
              child: Container(
                width: 36,
                height: 32,
                alignment: Alignment.center,
                color: closed ? const Color(0xFFD9D3CB) : const Color(0xFFE7F4EE),
                child: Text('$day', style: TextStyle(color: closed ? Colors.black45 : Colors.black87)),
              ),
            );
          }),
      ]),
      const SizedBox(height: 6),
      const Text('Grey dates are unavailable or already booked.'),
      if (widget.lenderCanEdit)
        TextButton(onPressed: _blockRange, child: const Text('Mark a date range not available')),
      if (first.weekday > 0) const SizedBox.shrink(),
    ]);
  }
}
