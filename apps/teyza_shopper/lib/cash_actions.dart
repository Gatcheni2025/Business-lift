import 'package:flutter/material.dart';
import 'shopper_design.dart';

enum _Choice { lend, sell, business }

Future<void> showCashActions(BuildContext context, {
  required VoidCallback lend,
  required VoidCallback sell,
  required VoidCallback business,
}) async {
  final choice = await showModalBottomSheet<_Choice>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    showDragHandle: true,
    backgroundColor: const Color(0xFFF7FBF8),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(32))),
    builder: (sheet) {
      Widget action(_Choice item, String label, String detail, IconData icon, String photo) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Material(
          color: Colors.white,
          elevation: 0,
          shadowColor: const Color(0x2207382D),
          borderRadius: BorderRadius.circular(22),
          child: InkWell(
            key: ValueKey('cash-${item.name}'),
            borderRadius: BorderRadius.circular(22),
            onTap: () => Navigator.pop(sheet, item),
            child: Ink(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: const Color(0xFFE0EBE4)),
                boxShadow: TeyzaDesign.cardShadows,
              ),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(16),
                    child: Image.asset(photo, width: 72, height: 72, fit: BoxFit.cover),
                  ),
                  const SizedBox(width: 12),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(label, style: const TextStyle(fontFamily: 'PT Sans', fontSize: 18, fontWeight: FontWeight.w800, color: TeyzaDesign.ink)),
                    const SizedBox(height: 2),
                    Text(detail, style: const TextStyle(fontFamily: 'PT Sans', fontSize: 13, height: 1.3, color: TeyzaDesign.muted)),
                  ])),
                  Icon(icon, color: TeyzaDesign.forest),
                ]),
              ),
            ),
          ),
        ),
      );
      return SafeArea(top: false, child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            const Expanded(child: Text('Cash for Goods', style: TextStyle(
              fontFamily: 'PT Sans', color: TeyzaDesign.forest, fontWeight: FontWeight.w800, fontSize: 28, height: 1.05))),
            IconButton(tooltip: 'Close', onPressed: () => Navigator.pop(sheet),
              icon: const Icon(Icons.close)),
          ]),
          const Text('Turn something you already own into cash, nearby.',
            style: TextStyle(fontFamily: 'PT Sans', color: TeyzaDesign.muted, fontSize: 15, height: 1.35)),
          const SizedBox(height: 18),
          action(_Choice.lend, 'Lend items', 'Set a daily rate and earn when neighbours book.', Icons.key_rounded, 'assets/images/preview/drill.jpg'),
          action(_Choice.sell, 'Sell Item', 'List one item and get paid when it sells.', Icons.sell_outlined, 'assets/images/preview/bag.jpg'),
          TextButton(onPressed: () => Navigator.pop(sheet, _Choice.business),
            child: const Text('Sell as a business', style: TextStyle(fontFamily: 'PT Sans', color: TeyzaDesign.forest, fontWeight: FontWeight.w700))),
        ])));
    });
  if (!context.mounted) return;
  switch (choice) {
    case _Choice.lend: lend(); break;
    case _Choice.sell: sell(); break;
    case _Choice.business: business(); break;
    case null: break;
  }
}

class CashNavAction extends StatelessWidget {
  final VoidCallback onTap;
  const CashNavAction({super.key, required this.onTap});
  @override
  Widget build(BuildContext context) => SizedBox(
    width: (MediaQuery.sizeOf(context).width * .23).clamp(72.0, 112.0).toDouble(),
    height: 56,
    child: Padding(padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 6),
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: TeyzaDesign.brandGradient,
          borderRadius: BorderRadius.circular(18),
          boxShadow: TeyzaDesign.cardShadows,
        ),
        child: Material(color: Colors.transparent, borderRadius: BorderRadius.circular(18),
          child: InkWell(key: const ValueKey('nav-cash'), onTap: onTap,
            borderRadius: BorderRadius.circular(18),
            child: Semantics(button: true, label: 'Cash for Goods', excludeSemantics: true,
              child: const Padding(padding: EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                child: FittedBox(fit: BoxFit.scaleDown,
                  child: Text('Cash for\nGoods', textAlign: TextAlign.center,
                    style: TextStyle(fontFamily: 'PT Sans', color: Colors.white, fontSize: 13, height: 1.12, fontWeight: FontWeight.w800))))))))));
}
