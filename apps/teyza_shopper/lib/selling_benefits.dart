import 'package:flutter/material.dart';

class SellingBenefits extends StatelessWidget {
  const SellingBenefits({super.key});

  static const benefits = [
    (Icons.inventory_2_outlined, 'List products with photos, prices and stock levels.'),
    (Icons.storefront_outlined, 'Let nearby shoppers browse your shop and place orders.'),
    (Icons.receipt_long_outlined, 'Manage incoming orders and update their status.'),
    (Icons.chat_bubble_outline, 'Answer customer questions in Teyza chat.'),
    (Icons.local_shipping_outlined, 'Offer collection or delivery where available.'),
    (Icons.payments_outlined, 'Accept cash or enable card payments after payment setup.'),
  ];

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.symmetric(vertical: 8),
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(color: const Color(0xffeaf6f1), borderRadius: BorderRadius.circular(16)),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Text('What you can do with selling', style: TextStyle(fontWeight: FontWeight.w800, color: Color(0xff114b40))),
      for (final item in benefits)
        Padding(padding: const EdgeInsets.only(top: 10), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(item.$1, size: 19, color: const Color(0xff086650)),
          const SizedBox(width: 10),
          Expanded(child: Text(item.$2, style: const TextStyle(color: Color(0xff153a34)))),
        ])),
      const Divider(height: 24),
      const Text('R99 per month. Paid advertising is separate.', style: TextStyle(color: Color(0xff34594f))),
    ]),
  );
}
