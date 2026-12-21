import 'package:flutter/material.dart';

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
    final width = (box.maxWidth - 12) / 2;
    return Wrap(spacing: 12, runSpacing: 12, children: [
      for (int i = services ? 6 : 0; i < (services ? 12 : 6); i++)
        SizedBox(width: width, child: Card(margin: EdgeInsets.zero, elevation: 2, shadowColor: const Color(0x180A4D3C), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20), side: const BorderSide(color: Color(0xFFE0E8E3))), clipBehavior: Clip.antiAlias, child: Semantics(button: true, child: InkWell(
          key: ValueKey('market-tile-'+groups[i].$2),
          borderRadius: BorderRadius.circular(16),
          onTap: () => onSelect(groups[i].$2),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            ClipRRect(borderRadius: BorderRadius.circular(16), child: SizedBox(
              width: width, height: width * .54,
              child: FittedBox(fit: BoxFit.cover, child: SizedBox(
                width: 502, height: 246,
                child: Stack(clipBehavior: Clip.hardEdge, children: [
                  Positioned(left: -5.0 - (i%3)*512, top: -5.0 - (i~/3)*256,
                    child: Image.asset('assets/images/market-categories.webp',
                      width: 1536, height: 1024, excludeFromSemantics: true)),
                ]),
              )),
            )),
            Padding(padding: const EdgeInsets.only(top: 8, left: 10, bottom: 10),
              child: Text(groups[i].$1, style: const TextStyle(
                color: Color(0xff142F29), fontSize: 16, fontWeight: FontWeight.w800))),
          ]),
        )))),
    ]);
  });
}
