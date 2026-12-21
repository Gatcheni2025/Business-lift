import 'package:flutter/material.dart';
import 'premium_market_widgets.dart';
import 'shopper_design.dart';

/// Editorial category artwork only. No price, seller or stock data.
class MarketTiles extends StatelessWidget {
  final bool services;
  final ValueChanged<String> onSelect;
  const MarketTiles({super.key, required this.services, required this.onSelect});

  static const groups = [
    ('Electronics', 'Electronics & appliances'),
    ('Fashion', 'Clothing & fashion'),
    ('Home & living', 'Homeware & furniture'),
    ('Beauty', 'Beauty & personal care'),
    ('Tools', 'Hardware & building'),
    ('Sport', 'Sports & outdoor'),
    ('Hair & beauty', 'Beauty & hair'),
    ('Cleaning', 'Cleaning'),
    ('Plumbing', 'Plumbing'),
    ('Electrical', 'Electrical'),
    ('Auto care', 'Mechanics & vehicle repair'),
    ('Phone repairs', 'Phone & appliance repairs'),
  ];

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, box) {
    final scale = MediaQuery.textScalerOf(context).scale(16) / 16;
    final columns = box.maxWidth >= 620 && scale <= 1.3 ? 3 :
      box.maxWidth >= 280 && scale <= 1.6 ? 2 : 1;
    final width = (box.maxWidth - 12 * (columns - 1)) / columns;
    return Wrap(spacing: 12, runSpacing: 12, children: [
      for (int i = services ? 6 : 0; i < (services ? 12 : 6); i++)
        SizedBox(width: width, child: PremiumPressable(
          key: ValueKey('market-tile-'+groups[i].$2),
          onTap: () => onSelect(groups[i].$2),
          child: Container(
            decoration: BoxDecoration(color: Colors.white,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: TeyzaDesign.border),
              boxShadow: const [
                BoxShadow(color: Color(0x070A4D3C), blurRadius: 3, offset: Offset(0, 1)),
                BoxShadow(color: Color(0x0A0A4D3C), blurRadius: 14, offset: Offset(0, 6)),
              ]),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            ClipRRect(borderRadius: const BorderRadius.vertical(top: Radius.circular(17)), child: SizedBox(
              width: width, height: width * .56,
              child: FittedBox(fit: BoxFit.cover, child: SizedBox(
                width: 502, height: 246,
                child: Stack(clipBehavior: Clip.hardEdge, children: [
                  Positioned(left: -5.0 - (i%3)*512, top: -5.0 - (i~/3)*256,
                    child: Image.asset('assets/images/market-categories.webp',
                      width: 1536, height: 1024, excludeFromSemantics: true)),
                ]),
              )),
            )),
            Padding(padding: const EdgeInsets.fromLTRB(12, 11, 12, 12),
              child: Row(children: [
                Expanded(child: Text(groups[i].$1, style: const TextStyle(
                  color: TeyzaDesign.ink, fontSize: 15, fontWeight: FontWeight.w600))),
                const SizedBox(width: 6),
                const Icon(Icons.arrow_forward_rounded, size: 16, color: TeyzaDesign.forest),
              ])),
          ]),
        ))),
    ]);
  });
}

