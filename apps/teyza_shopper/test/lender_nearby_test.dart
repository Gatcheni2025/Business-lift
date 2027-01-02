import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/lender_nearby.dart';

void main() {
  test('lender pins stay within 20 km and ignore sale listings', () {
    final rows = [
      {'id': '00000000-0000-4000-8000-000000000001', 'title': 'Cordless drill', 'description': 'Used', 'category': 'Tools', 'area': 'Durban', 'kind': 'lend', 'condition': 'used', 'cents': 3000, 'lat': -29.81, 'lng': 31.01, 'approximate': true, 'bookable': false, 'orderable': false, 'lenderName': 'Amina'},
      {'id': '00000000-0000-4000-8000-000000000002', 'title': 'Ladder', 'description': 'Used', 'category': 'Tools', 'area': 'Durban', 'kind': 'sell', 'condition': 'used', 'cents': 8000, 'lat': -29.81, 'lng': 31.01, 'approximate': true, 'bookable': false, 'orderable': false},
      {'id': '00000000-0000-4000-8000-000000000003', 'title': 'Far drill', 'description': 'Used', 'category': 'Tools', 'area': 'Cape Town', 'kind': 'lend', 'condition': 'used', 'cents': 3000, 'lat': -33.92, 'lng': 18.42, 'approximate': true, 'bookable': false, 'orderable': false},
    ];
    final lenders = lenderMapItems(rows, const LatLng(-29.81, 31.01), 50, onOpen: (_) {});
    expect(lenders, hasLength(1));
    expect(lenders.single.lender, isTrue);
    expect(lenders.single.name, 'Amina');
    expect(lenderRatingLabel(null, 0), 'New');
  });

  testWidgets('lender card locks chat until a paid booking', (tester) async {
    final lender = lenderMapItems([
      {'id': '00000000-0000-4000-8000-000000000001', 'title': 'Cordless drill', 'description': 'Used', 'category': 'Tools', 'area': 'Durban', 'kind': 'lend', 'condition': 'used', 'cents': 3000, 'lat': -29.81, 'lng': 31.01, 'approximate': true, 'bookable': false, 'orderable': false},
    ], const LatLng(-29.81, 31.01), 20, onOpen: (_) {}).single;
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: LenderNearbyCard(
      lender: lender,
      center: const LatLng(-29.81, 31.01),
      items: const [{'id': '00000000-0000-4000-8000-000000000001', 'title': 'Cordless drill', 'cents': 3000}],
    ))));
    await tester.pump();
    expect(find.text('Chat opens after booking & payment'), findsWidgets);
    expect(tester.widget<FilledButton>(find.byKey(ValueKey('lender-chat-${lender.id}'))).onPressed, isNull);
    expect(find.textContaining('New'), findsOneWidget);
    expect(find.text('Cordless drill'), findsOneWidget);
  });
}
