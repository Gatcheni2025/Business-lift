Map<String, dynamic> quote173(
  List<dynamic> basket, {
  int unit = 20000,
  int? regular,
  int shipping = 8000,
  String postalCode = '4001',
  bool payable = false,
}) {
  final items = [
    for (final line in basket)
      {
        'productId': line['productId'],
        'title': 'Fixture product',
        'quantity': line['quantity'],
        'regularUnitCents': regular ?? unit,
        'approvedUnitCents': unit,
        'lineTotalCents': unit * (line['quantity'] as int),
      },
  ];
  final subtotal = items.fold<int>(
    0,
    (sum, row) => sum + (row['lineTotalCents'] as int),
  );
  return {
    'quoteSchema': 173,
    'quoteId': 'abcabcab-abca-4abc-8abc-abcabcabcabc',
    'currency': 'ZAR',
    'postalCode': postalCode,
    'items': items,
    'subtotalCents': subtotal,
    'shippingCents': shipping,
    'importCents': 0,
    'totalCents': subtotal + shipping,
    'estimatedArrivalFrom': '2027-01-01',
    'estimatedArrivalTo': '2027-01-09',
    'expiresAt': DateTime.now()
        .toUtc()
        .add(const Duration(minutes: 5))
        .toIso8601String(),
    'deliveryService': 'Courier Door to Door – Economy',
    'rateBasis': payable ? 'supplier_approved_account' : 'supplier_guest_cart',
    'payable': payable,
    'paymentBlockReason': payable
        ? null
        : 'supplier_terms_and_stock_reservation_unverified',
  };
}

Map<String, dynamic> health173({bool quotes = true, bool payments = false}) => {
  'ok': true,
  'schema': 1,
  'quoteSchema': 173,
  'supplier': 'gadgetgyz',
  'fulfilmentMode': 'manual',
  'automaticSupplierDebits': false,
  'deliveryMode': 'address_and_basket',
  'quoteEnabled': quotes,
  'checkoutEnabled': payments,
};
