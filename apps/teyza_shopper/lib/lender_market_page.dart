import 'package:flutter/material.dart';
import 'shopper_design.dart';

/// Price breakdown for an accepted rental. The R15 fee is the existing flat
/// Teyza fee, taken when the lender accepts. It is not a percentage.
class LenderQuoteCard extends StatelessWidget {
  final int rentalCents, depositCents, days;
  const LenderQuoteCard({super.key, required this.rentalCents, required this.depositCents, required this.days});

  String money(int cents) => 'R${(cents / 100).toStringAsFixed(2)}';

  @override
  Widget build(BuildContext context) {
    const fee = 1500;
    return Card(
      key: const ValueKey('lender-quote-card'),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Booking price', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          Text('$days day rental  ${money(rentalCents)}'),
          Text('Teyza fee, charged when the lender accepts  ${money(fee)}'),
          Text('Security deposit  ${money(depositCents)}'),
          const Divider(),
          Text('Borrower pays  ${money(rentalCents + depositCents)}', style: const TextStyle(fontWeight: FontWeight.w800)),
          Text('Lender receives  ${money(rentalCents - fee)}', style: const TextStyle(color: TeyzaDesign.forest, fontWeight: FontWeight.w700)),
          const SizedBox(height: 6),
          const Text('Payout uses the lender’s existing Paystack subaccount. Promotion stays the existing R29 / 7 day boost.'),
        ]),
      ),
    );
  }
}
