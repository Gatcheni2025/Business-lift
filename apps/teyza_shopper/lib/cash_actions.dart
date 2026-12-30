import 'package:flutter/material.dart';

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
    backgroundColor: Colors.white,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
    builder: (sheet) {
      const green = Color(0xff00553e);
      Widget action(_Choice item, String label, IconData icon) => FilledButton.icon(
        key: ValueKey('cash-${item.name}'),
        style: FilledButton.styleFrom(
          minimumSize: const Size.fromHeight(56),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          backgroundColor: item == _Choice.lend ? green : const Color(0xffe2f6ec),
          foregroundColor: item == _Choice.lend ? Colors.white : green,
          textStyle: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
        onPressed: () => Navigator.pop(sheet, item),
        icon: Icon(icon),
        label: Text(label));
      return SafeArea(top: false, child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(22, 0, 22, 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            const Expanded(child: Text('Need some cash?', style: TextStyle(
              color: green, fontWeight: FontWeight.w800, fontSize: 24))),
            IconButton(tooltip: 'Close', onPressed: () => Navigator.pop(sheet),
              icon: const Icon(Icons.close)),
          ]),
          const Text('Rent out something you own or sell it outright.',
            style: TextStyle(color: Color(0xff465c54), fontSize: 15)),
          const SizedBox(height: 20),
          action(_Choice.lend, 'Lend items', Icons.key_rounded),
          const SizedBox(height: 12),
          action(_Choice.sell, 'Sell Item', Icons.sell_outlined),
          const SizedBox(height: 8),
          TextButton(onPressed: () => Navigator.pop(sheet, _Choice.business),
            child: const Text('Sell as a business', style: TextStyle(color: green))),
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
    width: (MediaQuery.sizeOf(context).width * .215).clamp(66.0, 104.0).toDouble(),
    height: 50,
    child: Padding(padding: const EdgeInsets.symmetric(horizontal: 2),
      child: Material(color: const Color(0xff00553e), borderRadius: BorderRadius.circular(17),
        child: InkWell(key: const ValueKey('nav-cash'), onTap: onTap,
          borderRadius: BorderRadius.circular(17),
          child: Semantics(button: true, label: 'Need some cash?', excludeSemantics: true,
            child: const Padding(padding: EdgeInsets.symmetric(horizontal: 5,vertical: 4),
              child: FittedBox(fit: BoxFit.scaleDown,
                child: Text('Need some\ncash?',textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.white,fontSize: 13,height: 1.13,fontWeight: FontWeight.w800)))))))));
}
