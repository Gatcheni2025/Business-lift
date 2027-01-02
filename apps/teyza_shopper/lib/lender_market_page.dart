import 'package:flutter/material.dart';
import 'shopper_design.dart';

/// Price breakdown for an accepted rental.
/// Booking = daily rate × days, plus delivery when chosen.
/// The borrower pays the 12% transaction fee. The R15 acceptance fee is taken
/// once from the lender payout. A refundable deposit has no fee.
class LenderQuoteCard extends StatelessWidget {
  final int rentalCents, depositCents, days, dailyRateCents, deliveryCents;
  const LenderQuoteCard({
    super.key,
    required this.rentalCents,
    required this.depositCents,
    required this.days,
    this.dailyRateCents = 0,
    this.deliveryCents = 0,
  });

  String money(int cents) => 'R${(cents / 100).toStringAsFixed(2)}';

  @override
  Widget build(BuildContext context) {
    const acceptance = 1500;
    final rate = dailyRateCents > 0 ? dailyRateCents : (days > 0 ? rentalCents ~/ days : 0);
    final fee = ((rentalCents + deliveryCents) * 12 + 50) ~/ 100;
    final borrower = rentalCents + deliveryCents + fee + depositCents;
    final lender = rentalCents + deliveryCents - acceptance;
    return Card(
      key: const ValueKey('lender-quote-card'),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Booking price', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          Text('${money(rate)} / day · $days day${days == 1 ? '' : 's'}'),
          Text('Rental  ${money(rentalCents)}'),
          if (deliveryCents > 0) Text('Delivery  ${money(deliveryCents)}'),
          Text('12% transaction fee, paid by the borrower  ${money(fee)}'),
          Text('R15 acceptance fee, once, from the lender payout  ${money(acceptance)}'),
          Text('Security deposit, no fee  ${money(depositCents)}'),
          const Divider(),
          Text('Borrower pays  ${money(borrower)}', style: const TextStyle(fontWeight: FontWeight.w800)),
          Text('Lender receives  ${money(lender)}', style: const TextStyle(color: TeyzaDesign.forest, fontWeight: FontWeight.w700)),
          const SizedBox(height: 6),
          const Text('An extension adds the daily rate times the extra days, plus 12%. The R15 fee and delivery are not charged again.'),
        ]),
      ),
    );
  }
}
